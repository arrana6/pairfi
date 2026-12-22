/**
 * Offline reliability checks for V2 log completeness, RPC transport selection,
 * pair coverage, and contract-address classification.
 * No production database and no Robinhood RPC.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PublicClient } from "viem";

import {
  GetLogsInconsistentError,
  IncompleteGetLogsError,
  PROVIDER_GETLOGS_LIMIT,
  getLogsSafe,
} from "../lib/discovery/adaptive-logs";
import { identifyContract } from "../lib/discovery/ca-chain-lookup";
import { classifyCaSearch } from "../lib/discovery/ca-search-outcomes";
import { ROBINHOOD_V2_VENUE } from "../lib/discovery/constants";
import { LiveCatalogStore } from "../lib/discovery/live-catalog";
import { fetchV2RangeLogs } from "../lib/discovery/live";
import { selectRawSwapsForPersist } from "../lib/discovery/storage-policy";
import type { DiscoveryMarketRecord } from "../lib/discovery/types";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import { V2_PAIR_CREATED_TOPIC } from "../lib/discovery/events";
import { approvedDiscoveryTransportUrls } from "../lib/discovery/venues";
import { PUBLIC_RH_RPC } from "../lib/data/config";
import { runLiveIndexer } from "../indexer/discovery/index";
import { resolveLiveWriterControls } from "../lib/discovery/writer-controls";
import { startLiveStores } from "../lib/discovery/live-catalog";

const PUBLIC = "https://rpc.mainnet.chain.robinhood.com";
const PRIVATE = "https://rpc.example.invalid/dexomo";
const PAIR = "0x1111111111111111111111111111111111111111";

function abiUint(value: number): string {
  return `0x${value.toString(16).padStart(64, "0")}`;
}

function abiString(value: string): string {
  const body = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  const length = value.length.toString(16).padStart(64, "0");
  return `0x${"0".repeat(62)}20${length}${body}`;
}

function market(address: string): DiscoveryMarketRecord {
  const now = new Date("2026-12-17T00:00:00Z");
  return {
    id: `4663:uniswap-v2:${address}`,
    chainId: 4663,
    marketKey: `4663:uniswap-v2:${address}`,
    venueRowId: "4663:uniswap-v2",
    venueId: "uniswap-v2",
    poolId: address,
    poolAddress: address,
    baseAssetId: "base",
    quoteAssetId: "quote",
    currency0: "0x0000000000000000000000000000000000000001",
    currency1: "0x0000000000000000000000000000000000000002",
    feeTier: 30,
    hooks: null,
    tickSpacing: null,
    createdBlock: 1n,
    createdAt: now,
    discoveredAt: now,
    status: "ACTIVE",
    classification: "OTHER_SUPPORTED_DEX",
    sqrtPriceX96: null,
    tick: null,
    liquidity: null,
    priceQuote: null,
    priceUsd: null,
    liquidityUsd: null,
    tradeCount: 0,
    buyCount: 0,
    sellCount: 0,
    lastSwapAt: null,
    lastSwapBlock: null,
    createdTxHash: null,
    createdLogIndex: null,
  };
}

function cappedPage(): unknown[] {
  return Array.from({ length: PROVIDER_GETLOGS_LIMIT }, () => ({ address: PAIR, data: "0x", topics: [] }));
}

async function main(): Promise<void> {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  const venueScript = readFileSync(new URL("../scripts/verify-discovery-venues.ts", import.meta.url), "utf8");
  const venueGate = venueScript.indexOf("DEXOMO_VENUE_RPC_EXECUTE");
  const venueClient = venueScript.indexOf("createPublicClient({");
  assert.ok(venueGate !== -1 && venueGate < venueClient);
  const packageScripts = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
  assert.equal(packageScripts.scripts["validate:discovery-venues"], undefined);
  const liveSource = readFileSync(new URL("../lib/discovery/live.ts", import.meta.url), "utf8");
  assert.doesNotMatch(liveSource, /urls\.length \? urls : \[PUBLIC_RH_RPC\]/);
  assert.match(liveSource, /approvedWriterTransportUrls/);
  assert.doesNotMatch(liveSource, /approvedDiscoveryTransportUrls/);

  const noFallback = approvedDiscoveryTransportUrls({
    ROBINHOOD_MAINNET_RPC_URL: PRIVATE,
    ROBINHOOD_MAINNET_RPC_FALLBACK_URL: PUBLIC,
  });
  assert.deepEqual(noFallback, [PRIVATE]);
  const explicit = approvedDiscoveryTransportUrls({
    ROBINHOOD_MAINNET_RPC_URL: PRIVATE,
    ROBINHOOD_MAINNET_RPC_FALLBACK_URL: PUBLIC,
  }, "https://rpc.example.invalid/explicit");
  assert.deepEqual(explicit, ["https://rpc.example.invalid/explicit"]);
  const approved = approvedDiscoveryTransportUrls({
    ROBINHOOD_MAINNET_RPC_URL: PRIVATE,
    ROBINHOOD_MAINNET_RPC_FALLBACK_URL: PUBLIC,
    DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED: "1",
  });
  assert.deepEqual(approved, [PRIVATE, PUBLIC]);
  const unconfigured = approvedDiscoveryTransportUrls({});
  assert.deepEqual(unconfigured, [PUBLIC_RH_RPC]);

  const seen: Array<{ address?: string | string[]; from: bigint; to: bigint }> = [];
  const splitting = {
    getLogs: async (params: { address?: string | string[]; fromBlock: bigint; toBlock: bigint }) => {
      seen.push({ address: params.address, from: params.fromBlock, to: params.toBlock });
      if (params.toBlock > params.fromBlock) return cappedPage();
      return [{
        address: PAIR,
        blockNumber: params.fromBlock,
        blockHash: `0x${"11".repeat(32)}`,
        logIndex: 0,
        transactionHash: `0x${"ab".repeat(32)}`,
        topics: [],
      }];
    },
  } as unknown as PublicClient;
  const split = await getLogsSafe(splitting, {
    address: [PAIR as `0x${string}`],
    events: [],
    fromBlock: 10n,
    toBlock: 12n,
    retry: { retries: 0, sleep: async () => undefined },
  });
  assert.equal(split.length, 3);
  assert.ok(split.length < PROVIDER_GETLOGS_LIMIT);
  assert.ok(seen.every((query) => Array.isArray(query.address) && query.address[0] === PAIR));
  assert.ok(seen.some((query) => query.to - query.from > 0n));

  await assert.rejects(
    () => getLogsSafe({
      getLogs: async () => cappedPage(),
    } as unknown as PublicClient, {
      address: [PAIR as `0x${string}`],
      events: [],
      fromBlock: 10n,
      toBlock: 10n,
      retry: { retries: 0, sleep: async () => undefined },
    }),
    (error: unknown) => error instanceof IncompleteGetLogsError && error.capped,
  );
  await assert.rejects(
    () => getLogsSafe({
      getLogs: async () => ({ result: [] }),
    } as unknown as PublicClient, {
      address: [PAIR as `0x${string}`],
      events: [],
      fromBlock: 1n,
      toBlock: 4n,
      retry: { retries: 0, sleep: async () => undefined },
    }),
    (error: unknown) => error instanceof IncompleteGetLogsError && !error.capped,
  );
  await assert.rejects(
    () => getLogsSafe({
      getLogs: async () => [null],
    } as unknown as PublicClient, {
      address: [PAIR as `0x${string}`],
      events: [],
      fromBlock: 1n,
      toBlock: 4n,
      retry: { retries: 0, sleep: async () => undefined },
    }),
    (error: unknown) => error instanceof IncompleteGetLogsError,
  );
  await assert.rejects(
    () => getLogsSafe({
      getLogs: async () => {
        throw Object.assign(new Error("429 Too Many Requests"), { status: 429 });
      },
    } as unknown as PublicClient, {
      address: [PAIR as `0x${string}`],
      events: [],
      fromBlock: 1n,
      toBlock: 2n,
      retry: { retries: 0, sleep: async () => undefined },
    }),
    /429/,
  );
  const blockHash = `0x${"11".repeat(32)}`;
  const txA = `0x${"a1".repeat(32)}`;
  const txB = `0x${"b2".repeat(32)}`;
  const logRow = (block: bigint, logIndex: number, tx: string) => ({
    address: PAIR,
    blockNumber: block,
    blockHash,
    logIndex,
    transactionHash: tx,
    topics: [] as string[],
  });
  const consistent = [logRow(10n, 0, txA), logRow(12n, 1, txB)];
  const agreed = await getLogsSafe({
    getLogs: async (params: { fromBlock: bigint; toBlock: bigint }) =>
      consistent.filter((log) => log.blockNumber >= params.fromBlock && log.blockNumber <= params.toBlock),
  } as unknown as PublicClient, {
    events: [],
    fromBlock: 10n,
    toBlock: 12n,
    retry: { retries: 0, sleep: async () => undefined },
  });
  assert.equal(agreed.length, 2);
  await assert.rejects(
    () => getLogsSafe({
      getLogs: async (params: { fromBlock: bigint; toBlock: bigint }) => {
        const rows = consistent.filter((log) => log.blockNumber >= params.fromBlock && log.blockNumber <= params.toBlock);
        if (params.fromBlock === 10n && params.toBlock === 12n) return rows.filter((log) => log.blockNumber === 10n);
        return rows;
      },
    } as unknown as PublicClient, {
      events: [],
      fromBlock: 10n,
      toBlock: 12n,
      retry: { retries: 0, sleep: async () => undefined },
    }),
    (error: unknown) => error instanceof GetLogsInconsistentError,
  );
  const one = logRow(10n, 0, txA);
  await assert.rejects(
    () => getLogsSafe({
      getLogs: async () => [one],
    } as unknown as PublicClient, {
      address: PAIR as `0x${string}`,
      events: [],
      fromBlock: 10n,
      toBlock: 10n,
      retry: { retries: 0, sleep: async () => undefined },
    }),
    (error: unknown) => error instanceof GetLogsInconsistentError && /receipt/.test(error.message),
  );
  const checked = await getLogsSafe({
    getLogs: async () => [one],
    getBlockReceipts: async () => [{
      logs: [
        one,
        { ...one, address: `0x${"99".repeat(20)}`, logIndex: 4, transactionHash: `0x${"c3".repeat(32)}` },
      ],
    }],
  } as unknown as PublicClient, {
    address: PAIR as `0x${string}`,
    events: [],
    fromBlock: 10n,
    toBlock: 10n,
    retry: { retries: 0, sleep: async () => undefined },
  });
  assert.equal(checked.length, 1);
  await assert.rejects(
    () => getLogsSafe({
      getLogs: async () => [one],
      getBlockReceipts: async () => [{ logs: [one, { ...one, logIndex: 2 }] }],
    } as unknown as PublicClient, {
      address: PAIR as `0x${string}`,
      events: [],
      fromBlock: 10n,
      toBlock: 10n,
      retry: { retries: 0, sleep: async () => undefined },
    }),
    (error: unknown) => error instanceof GetLogsInconsistentError && /receipts returned/.test(error.message),
  );

  const catalog = new LiveCatalogStore(4663, "uniswap-v2", {
    markets: async () => [],
    assets: async () => [],
    quoteReference: async () => [],
    checkpoint: async () => undefined,
    async *v2PairAddresses() {},
  });
  catalog.upsertMarket(market(PAIR));
  catalog.clearDirty();
  catalog.clearVolatile();
  const remembered: string[] = [];
  for await (const address of catalog.knownV2PairAddresses()) remembered.push(address.toLowerCase());
  assert.deepEqual(remembered, [PAIR]);

  const queries: Array<{ address?: string | string[]; names: string[] }> = [];
  const client = {
    getLogs: async (params: { address?: string | string[]; events: Array<{ name?: string }> }) => {
      queries.push({ address: params.address, names: params.events.map((event) => event.name ?? "") });
      return [];
    },
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      timestamp: 1_700_000_000n,
      hash: `0x${"11".repeat(32)}`,
      parentHash: `0x${"22".repeat(32)}`,
    }),
  } as unknown as PublicClient;
  await fetchV2RangeLogs(client, catalog, 20n, 21n, false);
  const swaps = queries.filter((query) => query.names.includes("Swap"));
  assert.equal(swaps.length, 3);
  assert.deepEqual(swaps[0]?.address, [PAIR]);
  assert.equal(queries.some((query) => query.names.includes("Swap") && query.address == null), false);
  const empty = new LiveCatalogStore(4663, "uniswap-v2", catalog.reader);
  const emptyQueries: Array<string | string[] | undefined> = [];
  await fetchV2RangeLogs({
    getLogs: async (params: { address?: string | string[] }) => {
      emptyQueries.push(params.address);
      return [];
    },
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: 1n, hash: `0x${"11".repeat(32)}`, parentHash: `0x${"22".repeat(32)}` }),
  } as unknown as PublicClient, empty, 20n, 21n, false);
  assert.equal(emptyQueries.length, 3);
  assert.equal(String(emptyQueries[0]).toLowerCase(), ROBINHOOD_V2_VENUE.factory.toLowerCase());

  const fresh = "0x2222222222222222222222222222222222222222";
  const createdQueries: Array<string | string[] | undefined> = [];
  await fetchV2RangeLogs({
    getLogs: async (params: { address?: string | string[]; events: Array<{ name?: string }>; fromBlock: bigint; toBlock: bigint }) => {
      createdQueries.push(params.address);
      if (params.events.some((event) => event.name === "PairCreated")) {
        const word = (address: string) => address.slice(2).padStart(64, "0");
        if (params.fromBlock > 20n || params.toBlock < 20n) return [];
        return [{
          address: ROBINHOOD_V2_VENUE.factory,
          topics: [V2_PAIR_CREATED_TOPIC, `0x${word(PAIR)}`, `0x${word(fresh)}`],
          data: `0x${word(fresh)}${"0".repeat(64)}`,
          blockNumber: 20n,
          blockHash: `0x${"11".repeat(32)}`,
          logIndex: 0,
          transactionHash: `0x${"cd".repeat(32)}`,
        }];
      }
      return [];
    },
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: 1n, hash: `0x${"11".repeat(32)}`, parentHash: `0x${"22".repeat(32)}` }),
  } as unknown as PublicClient, empty, 20n, 21n, false);
  const createdSwap = createdQueries.filter((address) => Array.isArray(address));
  assert.equal(createdSwap.length, 3);
  assert.ok((createdSwap[0] as string[]).map((item) => item.toLowerCase()).includes(fresh));

  const now = new Date("2026-12-17T12:00:00Z");
  const policyKept = selectRawSwapsForPersist([
    { timestamp: new Date(now.getTime() - 30 * 60_000) },
    { timestamp: new Date(now.getTime() - 3 * 3_600_000) },
  ], now);
  assert.equal(policyKept.length, 1);

  const missingMarket = classifyCaSearch({
    selectedChainSupported: true,
    contractExists: true,
    supportedToken: true,
    supportedPoolOnChain: null,
    unsupportedPoolOnChain: null,
    assetIndexed: false,
    poolIndexed: false,
    priceVerified: false,
    liquidityVerified: false,
    protocolCoverage: "none",
  });
  assert.equal(missingMarket.code, "UNVERIFIED");
  assert.match(missingMarket.reason, /empty index is not case C/i);

  const provider = {
    async chainId() { return 4663; },
    async blockNumber() { return 15; },
    async getCode() { return "0x60016001"; },
    async call(tx: { data: string }) {
      if (tx.data === "0x313ce567") return abiUint(18);
      if (tx.data === "0x95d89b41") return abiString("TOK");
      if (tx.data === "0x06fdde03") return abiString("Token");
      throw new Error("unexpected selector");
    },
  };
  const identified = await identifyContract({
    query: PAIR,
    requestedChainId: 4663,
    provider,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    indexedMarkets: [],
    now: () => "2026-12-17T00:00:00.000Z",
    clock: () => 0,
  });
  assert.equal(identified.contractExists, true);
  assert.equal(identified.supportedToken, true);
  assert.equal(identified.indexedMarketCount, 0);
  assert.notEqual(identified.outcome.code, "A");
  assert.equal(identified.outcome.code, "UNVERIFIED");
  assert.equal(identified.legitimacyProven, false);

  const failed = await identifyContract({
    query: PAIR,
    requestedChainId: 4663,
    provider: {
      ...provider,
      async getCode() { throw new Error("timeout"); },
    },
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    indexedMarkets: [],
    clock: () => 0,
  });
  assert.equal(failed.contractExists, null);
  assert.equal(failed.outcome.code, "UNVERIFIED");

  const saved = {
    chain: process.env.ROBINHOOD_CHAIN_ID,
    end: process.env.DISCOVERY_END_BLOCK,
    windows: process.env.DISCOVERY_MAX_WINDOWS,
    recovery: process.env.DISCOVERY_RECOVERY,
    venues: process.env.DISCOVERY_VENUES,
    confirmations: process.env.DISCOVERY_CONFIRMATIONS,
    once: process.env.DISCOVERY_ONCE,
  };
  process.env.ROBINHOOD_CHAIN_ID = "4663";
  process.env.DISCOVERY_END_BLOCK = "101";
  process.env.DISCOVERY_MAX_WINDOWS = "1";
  process.env.DISCOVERY_RECOVERY = "1";
  process.env.DISCOVERY_VENUES = "uniswap-v2";
  process.env.DISCOVERY_CONFIRMATIONS = "1";
  process.env.DISCOVERY_ONCE = "1";
  let persisted = 0;
  try {
    await assert.rejects(
      () => runLiveIndexer(
        {
          getChainId: async () => 4663,
          getBlockNumber: async () => 102n,
          getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
            number: blockNumber,
            timestamp: 1_700_000_000n,
            hash: `0x${"11".repeat(32)}`,
            parentHash: `0x${"22".repeat(32)}`,
          }),
          getLogs: async () => cappedPage(),
        } as unknown as PublicClient,
        async () => undefined,
        resolveLiveWriterControls(process.env),
        {
          confirmations: 1n,
          endBlock: 101n,
          startStores: (chainId) => startLiveStores(chainId, {
            markets: async () => [],
            assets: async () => [],
            quoteReference: async () => [],
            checkpoint: async () => ({
              id: "4663:uniswap-v2",
              chainId: 4663,
              venueId: "uniswap-v2",
              lastBlock: 100n,
              safeBlock: 100n,
              startBlock: 1n,
            }),
            async *v2PairAddresses() { yield PAIR; },
          }),
          assess: async () => ({
            rewound: false,
            ancestor: null,
            record: [{ number: 101n, hash: `0x${"11".repeat(32)}`, parentHash: `0x${"22".repeat(32)}`, timestamp: null }],
          }),
          sleep: async () => { throw new Error("bounded writer polled"); },
          persist: async () => { persisted += 1; },
        },
      ),
      (error: unknown) => error instanceof IncompleteGetLogsError,
    );
  } finally {
    const restore = (name: string, value: string | undefined) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    };
    restore("ROBINHOOD_CHAIN_ID", saved.chain);
    restore("DISCOVERY_END_BLOCK", saved.end);
    restore("DISCOVERY_MAX_WINDOWS", saved.windows);
    restore("DISCOVERY_RECOVERY", saved.recovery);
    restore("DISCOVERY_VENUES", saved.venues);
    restore("DISCOVERY_CONFIRMATIONS", saved.confirmations);
    restore("DISCOVERY_ONCE", saved.once);
  }
  assert.equal(persisted, 0);

  console.log("PASS discovery reliability: capped logs fail closed, public RPC fallback stays off, missing markets stay unverified");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
