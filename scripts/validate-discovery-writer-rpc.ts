/**
 * Offline Discovery writer RPC configuration checks.
 * No live RPC, no production database, and no writer process.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HttpRequestError, type PublicClient } from "viem";

import { getLogsSafe } from "../lib/discovery/adaptive-logs";
import { assertDiscoveryWriterRpcChain, createDiscoveryClient } from "../lib/discovery/live";
import { openOnDemandDiscoveryClient } from "../lib/discovery/on-demand";
import { formatRpcError, shouldSplitGetLogs } from "../lib/discovery/rpc";
import { isPublicRobinhoodRpc } from "../lib/discovery/venues";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED, resolveLiveWriterControls } from "../lib/discovery/writer-controls";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import {
  ALCHEMY_FREE_CU_PER_SECOND,
  ALCHEMY_FREE_GETLOGS_BLOCKS,
  AlchemyCuBudget,
  DiscoveryWriterRpcConfigError,
  alchemyCuCost,
  alchemyFreeCuBudgetEnabled,
  approvedWriterTransportUrls,
  discoveryGetLogsBlockLimit,
  discoveryRpcCuPerSecond,
  requireDiscoveryWriterRpcUrl,
} from "../lib/discovery/writer-rpc";
import { PUBLIC_RH_RPC } from "../lib/data/config";
import { runLiveIndexer } from "../indexer/discovery/index";
import { runBackfill } from "../indexer/discovery/backfill";
import { runShard } from "../indexer/discovery/shard";
import { runDiscoveryHistoricalReplay } from "../indexer/discovery/replay";
import { crashTransferIndexer, runTransferIndexer } from "../indexer/transfers/index";
import { runReconcile } from "./reconcile-recent-discovery";
import {
  crashDiscoveryMemoryPreflight,
  openDiscoveryMemoryDryLiveClient,
} from "./discovery-memory-preflight";
import type { SessionLockHandle } from "../lib/discovery/writer-lock";

const DEDICATED = "https://robinhood-mainnet.g.alchemy.com/v2/test-not-a-secret";
const TRADING = "https://trading-rpc.example.invalid/live";
const PAIR = "0x1111111111111111111111111111111111111111";

function source(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

function withEnv(vars: Record<string, string | undefined>, run: () => void) {
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    saved[key] = process.env[key];
    const value = vars[key];
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    run();
  } finally {
    for (const key of Object.keys(vars)) {
      const value = saved[key];
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function testWriterRpcFailClosed() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);

  assert.throws(
    () => requireDiscoveryWriterRpcUrl({
      ROBINHOOD_MAINNET_RPC_URL: TRADING,
      PAIRFI_LIVE_RPC_URL: TRADING,
    }),
    DiscoveryWriterRpcConfigError,
  );
  assert.throws(
    () => requireDiscoveryWriterRpcUrl({ DISCOVERY_RPC_URL: "not-a-url" }),
    /DISCOVERY_RPC_URL is invalid/,
  );
  assert.throws(
    () => requireDiscoveryWriterRpcUrl({ DISCOVERY_RPC_URL: "ws://rpc.example.invalid" }),
    /https/,
  );
  assert.throws(
    () => requireDiscoveryWriterRpcUrl({ DISCOVERY_RPC_URL: "http://rpc.example.invalid" }),
    /https/,
  );
  assert.throws(
    () => requireDiscoveryWriterRpcUrl({ DISCOVERY_RPC_URL: PUBLIC_RH_RPC }),
    /public Robinhood RPC/,
  );
  const publicFqdn = "https://rpc.mainnet.chain.robinhood.com.";
  const publicFqdnSlash = "https://rpc.mainnet.chain.robinhood.com./";
  assert.equal(isPublicRobinhoodRpc(publicFqdn), true);
  assert.equal(isPublicRobinhoodRpc(publicFqdnSlash), true);
  assert.throws(
    () => requireDiscoveryWriterRpcUrl({ DISCOVERY_RPC_URL: publicFqdn }),
    /public Robinhood RPC/,
  );
  assert.throws(
    () => requireDiscoveryWriterRpcUrl({ DISCOVERY_RPC_URL: publicFqdnSlash }),
    /public Robinhood RPC/,
  );
  assert.throws(
    () => approvedWriterTransportUrls({}, publicFqdn),
    /public Robinhood RPC/,
  );
  assert.throws(
    () => approvedWriterTransportUrls({}, publicFqdnSlash),
    /public Robinhood RPC/,
  );
  assert.throws(
    () => approvedWriterTransportUrls({}, PUBLIC_RH_RPC),
    /public Robinhood RPC/,
  );
  assert.throws(
    () => approvedWriterTransportUrls({ DISCOVERY_RPC_URL: DEDICATED }, PUBLIC_RH_RPC),
    /public Robinhood RPC/,
  );
  assert.throws(
    () => approvedWriterTransportUrls({}, "http://rpc.example.invalid"),
    /https/,
  );
  assert.equal(
    requireDiscoveryWriterRpcUrl({
      DISCOVERY_RPC_URL: DEDICATED,
      ROBINHOOD_MAINNET_RPC_URL: TRADING,
      PAIRFI_LIVE_RPC_URL: TRADING,
    }),
    DEDICATED,
  );
  assert.deepEqual(
    approvedWriterTransportUrls({
      DISCOVERY_RPC_URL: DEDICATED,
      ROBINHOOD_MAINNET_RPC_URL: TRADING,
      PAIRFI_LIVE_RPC_URL: TRADING,
      ROBINHOOD_MAINNET_RPC_FALLBACK_URL: PUBLIC_RH_RPC,
    }),
    [DEDICATED],
  );

  withEnv({
    DISCOVERY_RPC_URL: undefined,
    ROBINHOOD_MAINNET_RPC_URL: TRADING,
    PAIRFI_LIVE_RPC_URL: TRADING,
  }, () => {
    assert.throws(() => createDiscoveryClient(), DiscoveryWriterRpcConfigError);
  });
  withEnv({ DISCOVERY_RPC_URL: DEDICATED }, () => {
    const client = createDiscoveryClient();
    assert.equal(typeof client.getChainId, "function");
    assert.throws(() => createDiscoveryClient(PUBLIC_RH_RPC), /public Robinhood RPC/);
    assert.throws(() => createDiscoveryClient(publicFqdn), /public Robinhood RPC/);
    assert.throws(() => createDiscoveryClient(publicFqdnSlash), /public Robinhood RPC/);
  });
  withEnv({ DISCOVERY_RPC_URL: undefined }, () => {
    assert.throws(() => createDiscoveryClient(PUBLIC_RH_RPC), DiscoveryWriterRpcConfigError);
    assert.throws(() => createDiscoveryClient(publicFqdn), DiscoveryWriterRpcConfigError);
    assert.throws(() => createDiscoveryClient(publicFqdnSlash), DiscoveryWriterRpcConfigError);
    const client = createDiscoveryClient(DEDICATED);
    assert.equal(typeof client.getChainId, "function");
  });
  withEnv({ DISCOVERY_RPC_URL: publicFqdn }, () => {
    assert.throws(() => createDiscoveryClient(), /public Robinhood RPC/);
  });
  withEnv({ DISCOVERY_RPC_URL: publicFqdnSlash }, () => {
    assert.throws(() => createDiscoveryClient(), /public Robinhood RPC/);
  });

  const live = source("lib/discovery/live.ts");
  const clientFn = live.slice(live.indexOf("export function createDiscoveryClient"), live.indexOf("export function resolvedMetaFromAsset"));
  assert.match(clientFn, /approvedWriterTransportUrls/);
  assert.doesNotMatch(clientFn, /approvedDiscoveryTransportUrls/);
  assert.doesNotMatch(clientFn, /ROBINHOOD_MAINNET_RPC_URL/);
  assert.doesNotMatch(clientFn, /PAIRFI_LIVE_RPC_URL/);
  assert.doesNotMatch(clientFn, /PUBLIC_RH_RPC/);

  for (const path of [
    "indexer/discovery/index.ts",
    "indexer/discovery/backfill.ts",
    "indexer/discovery/shard.ts",
    "indexer/discovery/replay.ts",
    "lib/discovery/writer-rpc.ts",
  ]) {
    const text = source(path);
    assert.doesNotMatch(text, /process\.env\.ROBINHOOD_MAINNET_RPC_URL/);
    assert.doesNotMatch(text, /process\.env\.PAIRFI_LIVE_RPC_URL/);
    assert.doesNotMatch(text, /robinhoodMainnetRpcUrl/);
    assert.doesNotMatch(text, /robinhoodBackfillRpcUrl/);
  }
  assert.match(source("indexer/discovery/index.ts"), /DISCOVERY_RPC_URL returned chain/);
  assert.match(source("indexer/discovery/backfill.ts"), /DISCOVERY_RPC_URL returned chain/);
  assert.match(source("indexer/discovery/replay.ts"), /DISCOVERY_RPC_URL returned chain/);
  assert.match(source("indexer/discovery/shard.ts"), /DISCOVERY_RPC_URL returned chain/);
  assert.match(source("indexer/discovery/shard.ts"), /createDiscoveryClient\)\(\)/);
  assert.match(source("scripts/reconcile-recent-discovery.ts"), /assertDiscoveryWriterRpcChain/);
  assert.match(source("lib/discovery/on-demand.ts"), /assertDiscoveryWriterRpcChain/);
  assert.match(source("scripts/discovery-memory-preflight.ts"), /openDiscoveryMemoryDryLiveClient/);
  assert.match(source("scripts/discovery-memory-preflight.ts"), /assertDiscoveryWriterRpcChain/);
  assert.doesNotMatch(source("scripts/discovery-memory-preflight.ts"), /createDiscoveryClient\(["']https:\/\/rpc\.mainnet\.chain\.robinhood\.com/);
}

async function testAlchemyBatchingAndBudget() {
  withEnv({ DISCOVERY_RPC_URL: DEDICATED, DISCOVERY_GETLOGS_MAX_BLOCKS: undefined }, () => {
    assert.equal(discoveryGetLogsBlockLimit(), ALCHEMY_FREE_GETLOGS_BLOCKS);
  });
  assert.equal(discoveryRpcCuPerSecond({}), ALCHEMY_FREE_CU_PER_SECOND);
  assert.equal(discoveryRpcCuPerSecond({ DISCOVERY_RPC_URL: DEDICATED }), ALCHEMY_FREE_CU_PER_SECOND);
  assert.equal(discoveryRpcCuPerSecond({ DISCOVERY_RPC_URL: TRADING }), ALCHEMY_FREE_CU_PER_SECOND);
  assert.equal(discoveryRpcCuPerSecond({ DISCOVERY_RPC_CU_PER_SECOND: "450" }), 450);
  withEnv({ DISCOVERY_RPC_URL: TRADING, DISCOVERY_GETLOGS_MAX_BLOCKS: undefined }, () => {
    assert.equal(discoveryGetLogsBlockLimit(), null);
  });
  withEnv({ DISCOVERY_GETLOGS_MAX_BLOCKS: "10" }, () => {
    assert.equal(discoveryGetLogsBlockLimit(), 10n);
  });
  withEnv({ DISCOVERY_RPC_URL: DEDICATED, DISCOVERY_GETLOGS_MAX_BLOCKS: "2000" }, () => {
    assert.equal(discoveryGetLogsBlockLimit(), 2000n);
    assert.equal(alchemyFreeCuBudgetEnabled(DEDICATED), true);
  });
  assert.equal(alchemyFreeCuBudgetEnabled(DEDICATED, { DISCOVERY_GETLOGS_MAX_BLOCKS: "2000" }), true);
  assert.equal(alchemyFreeCuBudgetEnabled(TRADING, { DISCOVERY_GETLOGS_MAX_BLOCKS: "2000" }), false);

  assert.equal(shouldSplitGetLogs({ message: "Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range." }, 9n), true);
  assert.equal(shouldSplitGetLogs({ message: "timeout" }, 9n), false);
  assert.equal(alchemyCuCost("eth_getLogs"), 60);
  assert.equal(alchemyCuCost("eth_getBlockByNumber"), 20);
  assert.equal(alchemyCuCost("eth_chainId"), 5);

  const seen: Array<{ from: bigint; to: bigint }> = [];
  const client = {
    getLogs: async (params: { fromBlock: bigint; toBlock: bigint }) => {
      const span = params.toBlock - params.fromBlock + 1n;
      if (span > 10n) throw new Error("Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range.");
      seen.push({ from: params.fromBlock, to: params.toBlock });
      return [];
    },
  } as unknown as PublicClient;

  const savedUrl = process.env.DISCOVERY_RPC_URL;
  const savedMax = process.env.DISCOVERY_GETLOGS_MAX_BLOCKS;
  process.env.DISCOVERY_RPC_URL = DEDICATED;
  delete process.env.DISCOVERY_GETLOGS_MAX_BLOCKS;
  try {
    const logs = await getLogsSafe(client, {
      address: PAIR as `0x${string}`,
      events: [],
      fromBlock: 1n,
      toBlock: 25n,
      retry: { retries: 0, sleep: async () => undefined },
    });
    assert.deepEqual(logs, []);
    assert.ok(seen.length > 0);
    assert.ok(seen.every((query) => query.to - query.from + 1n <= 10n));
    assert.equal(seen[0]?.from, 1n);
    assert.equal(seen.at(-1)?.to, 25n);
  } finally {
    if (savedUrl == null) delete process.env.DISCOVERY_RPC_URL;
    else process.env.DISCOVERY_RPC_URL = savedUrl;
    if (savedMax == null) delete process.env.DISCOVERY_GETLOGS_MAX_BLOCKS;
    else process.env.DISCOVERY_GETLOGS_MAX_BLOCKS = savedMax;
  }

  let now = 0;
  const waits: number[] = [];
  const budget = new AlchemyCuBudget(
    ALCHEMY_FREE_CU_PER_SECOND,
    () => now,
    async (ms) => {
      waits.push(ms);
      now += ms;
    },
  );
  await budget.take(300);
  await budget.take(60);
  assert.ok(waits.length >= 1);
  assert.ok(waits[0]! >= 10);
}

async function testWriterRpcRuntimeGuards() {
  const secretUrl = "https://robinhood-mainnet.g.alchemy.com/v2/super-secret-writer-key";
  const httpError = new HttpRequestError({
    url: secretUrl,
    status: 429,
    details: `upstream failed for ${secretUrl}`,
  });
  const formatted = formatRpcError(httpError);
  assert.match(formatted, /HTTP request failed/);
  assert.doesNotMatch(formatted, /super-secret-writer-key/);
  assert.doesNotMatch(formatted, /robinhood-mainnet\.g\.alchemy\.com/);
  assert.doesNotMatch(formatted, /https:\/\//);
  assert.match(formatted, /redacted-rpc-url/);

  const savedUrl = process.env.DISCOVERY_RPC_URL;
  process.env.DISCOVERY_RPC_URL = secretUrl;
  try {
    const leaked = formatRpcError({
      message: `HTTP request failed. URL: ${secretUrl}`,
      url: secretUrl,
    });
    assert.doesNotMatch(leaked, /super-secret-writer-key/);
    assert.doesNotMatch(leaked, /https:\/\//);
    const pathOnly = formatRpcError({
      message: "HTTP request failed. path=/v2/super-secret-writer-key",
    });
    assert.doesNotMatch(pathOnly, /super-secret-writer-key/);
    assert.doesNotMatch(pathOnly, /\/v2\/super-secret-writer-key/);
    const hostOnly = formatRpcError({
      message: "getaddrinfo ENOTFOUND robinhood-mainnet.g.alchemy.com",
    });
    assert.doesNotMatch(hostOnly, /robinhood-mainnet\.g\.alchemy\.com/);
    assert.doesNotMatch(hostOnly, /alchemy\.com/);
  } finally {
    if (savedUrl == null) delete process.env.DISCOVERY_RPC_URL;
    else process.env.DISCOVERY_RPC_URL = savedUrl;
  }

  const pathOnlyWithoutEnv = formatRpcError({
    message: "HTTP request failed. path=/v2/super-secret-writer-key",
  });
  assert.doesNotMatch(pathOnlyWithoutEnv, /super-secret-writer-key/);
  const hostOnlyWithoutEnv = formatRpcError({
    message: "getaddrinfo ENOTFOUND robinhood-mainnet.g.alchemy.com",
  });
  assert.doesNotMatch(hostOnlyWithoutEnv, /robinhood-mainnet\.g\.alchemy\.com/);

  await assert.rejects(
    () => runLiveIndexer(
      { getChainId: async () => 1 } as PublicClient,
      async () => undefined,
      resolveLiveWriterControls({
        ROBINHOOD_CHAIN_ID: "4663",
        DISCOVERY_VENUES: "uniswap-v2",
        DISCOVERY_MAX_WINDOWS: "1",
        DISCOVERY_END_BLOCK: "10",
      }),
    ),
    /DISCOVERY_RPC_URL returned chain 1, expected 4663/,
  );

  await assert.rejects(
    () => runDiscoveryHistoricalReplay({
      client: { getChainId: async () => 1 } as PublicClient,
      controls: { from: 122_000_000n, to: 122_000_010n, maxWindows: 1 },
      assertHeld: () => undefined,
    }),
    /DISCOVERY_RPC_URL returned chain 1, expected 4663/,
  );

  const leakError = new HttpRequestError({
    url: secretUrl,
    status: 400,
    details: `upstream failed for ${secretUrl} path=/v2/super-secret-writer-key host=robinhood-mainnet.g.alchemy.com`,
  });

  async function captureCrash(run: () => void): Promise<string> {
    const crashLines: string[] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      crashLines.push(args.map((value) => String(value)).join(" "));
    };
    try {
      run();
    } finally {
      console.error = originalError;
    }
    return crashLines.join("\n");
  }

  function assertRedactedCrashLog(crashLog: string) {
    assert.doesNotMatch(crashLog, /super-secret-writer-key/);
    assert.doesNotMatch(crashLog, /robinhood-mainnet\.g\.alchemy\.com/);
    assert.doesNotMatch(crashLog, /https:\/\//);
    assert.match(crashLog, /redacted-rpc-url/);
  }

  assertRedactedCrashLog(await captureCrash(() => crashTransferIndexer(leakError)));
  assertRedactedCrashLog(await captureCrash(() => crashDiscoveryMemoryPreflight(leakError)));
  assertRedactedCrashLog(await captureCrash(() => crashTransferIndexer({
    message: "HTTP request failed. path=/v2/super-secret-writer-key",
  })));
  assertRedactedCrashLog(await captureCrash(() => crashDiscoveryMemoryPreflight({
    message: "getaddrinfo ENOTFOUND robinhood-mainnet.g.alchemy.com",
  })));

  const transferLeak = Object.assign(new Error("writer RPC rejected the request"), {
    url: secretUrl,
    details: `path=/v2/super-secret-writer-key host=robinhood-mainnet.g.alchemy.com`,
  });
  let transferCrash: unknown;
  try {
    await runTransferIndexer({
      createClient: () => ({
        getChainId: async () => {
          throw transferLeak;
        },
      }) as unknown as PublicClient,
    });
  } catch (error) {
    transferCrash = error;
  }
  assert.equal(transferCrash, transferLeak);
  assertRedactedCrashLog(await captureCrash(() => crashTransferIndexer(transferCrash)));

  await assert.rejects(
    () => runTransferIndexer({
      createClient: () => ({ getChainId: async () => 1 }) as PublicClient,
    }),
    /RPC returned chain 1, expected 4663/,
  );
  await assert.rejects(
    () => openDiscoveryMemoryDryLiveClient({
      createClient: () => ({ getChainId: async () => 1 }) as PublicClient,
    }),
    /DISCOVERY_RPC_URL returned chain 1, expected 4663/,
  );

  for (const path of [
    "indexer/discovery/index.ts",
    "indexer/discovery/backfill.ts",
    "indexer/discovery/shard.ts",
    "indexer/transfers/index.ts",
    "scripts/reconcile-recent-discovery.ts",
    "scripts/discovery-memory-preflight.ts",
  ]) {
    const text = source(path);
    assert.match(text, /formatRpcError\(/);
    assert.doesNotMatch(text, /console\.error\(err\)/);
    assert.doesNotMatch(text, /console\.error\(error instanceof Error \? error\.message/);
  }

  const wrongChainClient = { getChainId: async () => 1 } as PublicClient;
  await assert.rejects(
    () => assertDiscoveryWriterRpcChain(wrongChainClient),
    /DISCOVERY_RPC_URL returned chain 1, expected 4663/,
  );
  await assert.rejects(
    () => openOnDemandDiscoveryClient(() => wrongChainClient),
    /DISCOVERY_RPC_URL returned chain 1, expected 4663/,
  );
  await assert.rejects(
    () => runReconcile(
      { assertHeld: async () => undefined } as SessionLockHandle,
      { createClient: () => wrongChainClient },
    ),
    /DISCOVERY_RPC_URL returned chain 1, expected 4663/,
  );
  await assert.rejects(
    () => runBackfill(4663, wrongChainClient, async () => undefined),
    /DISCOVERY_RPC_URL returned chain 1, expected 4663/,
  );
  await assert.rejects(
    () => runShard(
      4663,
      {
        venueId: "uniswap-v2",
        shardId: 0,
        start: 1n,
        end: 10n,
        checkpointVenueId: "uniswap-v2-history-s0",
      },
      wrongChainClient,
      async () => undefined,
      null,
    ),
    /DISCOVERY_RPC_URL returned chain 1, expected 4663/,
  );
}

async function main() {
  await testWriterRpcFailClosed();
  await testAlchemyBatchingAndBudget();
  await testWriterRpcRuntimeGuards();
  console.log("PASS discovery writer RPC fail-closed DISCOVERY_RPC_URL, Alchemy 10-block batching, and CU budget");
}

main().catch((error) => {
  console.error(formatRpcError(error));
  process.exit(1);
});
