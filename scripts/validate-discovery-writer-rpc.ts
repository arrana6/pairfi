/**
 * Offline Discovery writer RPC configuration checks.
 * No live RPC, no production database, and no writer process.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PublicClient } from "viem";

import { getLogsSafe } from "../lib/discovery/adaptive-logs";
import { createDiscoveryClient } from "../lib/discovery/live";
import { shouldSplitGetLogs } from "../lib/discovery/rpc";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import {
  ALCHEMY_FREE_CU_PER_SECOND,
  ALCHEMY_FREE_GETLOGS_BLOCKS,
  AlchemyCuBudget,
  DiscoveryWriterRpcConfigError,
  alchemyCuCost,
  approvedWriterTransportUrls,
  discoveryGetLogsBlockLimit,
  requireDiscoveryWriterRpcUrl,
} from "../lib/discovery/writer-rpc";
import { PUBLIC_RH_RPC } from "../lib/data/config";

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
    /http\(s\)/,
  );
  assert.throws(
    () => requireDiscoveryWriterRpcUrl({ DISCOVERY_RPC_URL: PUBLIC_RH_RPC }),
    /public Robinhood RPC/,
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
  assert.match(source("indexer/discovery/shard.ts"), /createDiscoveryClient\)\(\)/);
}

async function testAlchemyBatchingAndBudget() {
  withEnv({ DISCOVERY_RPC_URL: DEDICATED, DISCOVERY_GETLOGS_MAX_BLOCKS: undefined }, () => {
    assert.equal(discoveryGetLogsBlockLimit(), ALCHEMY_FREE_GETLOGS_BLOCKS);
  });
  withEnv({ DISCOVERY_RPC_URL: TRADING, DISCOVERY_GETLOGS_MAX_BLOCKS: undefined }, () => {
    assert.equal(discoveryGetLogsBlockLimit(), null);
  });
  withEnv({ DISCOVERY_GETLOGS_MAX_BLOCKS: "10" }, () => {
    assert.equal(discoveryGetLogsBlockLimit(), 10n);
  });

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

async function main() {
  await testWriterRpcFailClosed();
  await testAlchemyBatchingAndBudget();
  console.log("PASS discovery writer RPC fail-closed DISCOVERY_RPC_URL, Alchemy 10-block batching, and CU budget");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
