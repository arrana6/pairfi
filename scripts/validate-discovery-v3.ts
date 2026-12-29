/**
 * Offline Uniswap V3 fixtures. No RPC, no production database, no live poller.
 */
import assert from "node:assert/strict";
import { encodeAbiParameters, toEventSelector, type Address, type Hex } from "viem";
import { METADATA_STATUS, ROBINHOOD_V3_FACTORY_DOCUMENTED, USDG_ADDRESS } from "@/lib/discovery/constants";
import { DiscoveryEngine, MemoryDiscoveryStore } from "@/lib/discovery/engine";
import {
  V3_BURN_EVENT,
  V3_MINT_EVENT,
  V3_POOL_CREATED_EVENT,
  V3_SWAP_EVENT,
} from "@/lib/discovery/events";
import { applyLiveWindow, commitLiveWindow } from "@/lib/discovery/live-storage";
import { rewindDiscoveryEvidence } from "@/lib/discovery/canonical-rewind";
import { quotePerBaseFromSqrt } from "@/lib/discovery/pricing";
import {
  applyStagedV3Window,
  applyV3Logs,
  MemoryV3LiquidityStore,
  projectStagedV3Liquidity,
  rewindOfflineV3Writer,
  verifiedV3PoolSet,
  type V3IndexedLog,
} from "@/lib/discovery/v3";
import { v3LiquidityRows } from "@/lib/discovery/liquidity-evidence";
import type { NormalizedBlockRecord } from "@/lib/discovery/ingest/types";
import {
  discoveryMarketStatus,
  discoveryVenueRegistry,
  livePollerEnabled,
  offlineWriterEnabled,
  resolveDiscoveryMarketRoute,
} from "@/lib/discovery/venue-registry";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED, LIVE_VENUE_IDS, WriterConfigError, resolveLiveWriterControls } from "@/lib/discovery/writer-controls";
import {
  bindWriterFence,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
  WriterFenceRequired,
  WRITER_FENCING_MIGRATION_APPLIED,
  type WriterFence,
} from "@/lib/discovery/writer-fence";

const token0 = "0x00000000000000000000000000000000000000a1" as Address;
const token1 = USDG_ADDRESS;
const pool = "0x00000000000000000000000000000000000000b1" as Address;
const sender = "0x00000000000000000000000000000000000000c1" as Address;
const sqrtPriceX96 = 2n ** 96n;
const Q96_PRICE = quotePerBaseFromSqrt({
  sqrtPriceX96,
  decimals0: 18,
  decimals1: 18,
  baseIsCurrency0: true,
});

function word(value: bigint): Hex {
  return `0x${value.toString(16).padStart(64, "0")}` as Hex;
}
function topicAddress(value: Address): Hex {
  return `0x${value.toLowerCase().slice(2).padStart(64, "0")}` as Hex;
}
function encoded(selector: string, topics: Hex[], data: Hex) {
  return { topics: [selector as Hex, ...topics], data };
}
const HASH_10 = `0x${"0a".repeat(32)}`;
const HASH_11 = `0x${"0b".repeat(32)}`;
const PARENT = `0x${"09".repeat(32)}`;

function log(event: { topics: Hex[]; data: Hex }, blockNumber: bigint, logIndex: number, address: Address): V3IndexedLog {
  return {
    address,
    data: event.data,
    topics: event.topics,
    blockNumber,
    blockHash: blockNumber === 10n ? HASH_10 : HASH_11,
    parentHash: blockNumber === 10n ? PARENT : HASH_10,
    logIndex,
    transactionHash: `0x${(1000 + logIndex).toString(16).padStart(64, "0")}` as Hex,
    timestamp: new Date(Date.UTC(2026, 5, 1, 0, blockNumber === 10n ? 0 : 5, logIndex)),
  };
}

function harness() {
  const store = new MemoryDiscoveryStore();
  const discovered = new DiscoveryEngine(store, async (address) => ({
    name: null,
    symbol: null,
    decimals: address.toLowerCase() === token0.toLowerCase() || address.toLowerCase() === token1.toLowerCase() ? 18 : null,
    totalSupply: null,
    status: METADATA_STATUS.RESOLVED,
    error: null,
  }));
  return { discovered, store };
}

async function main() {
  const created = encoded(toEventSelector(V3_POOL_CREATED_EVENT), [topicAddress(token0), topicAddress(token1), word(3000n)], encodeAbiParameters([{ type: "int24" }, { type: "address" }], [60, pool]));
  const otherPool = "0x00000000000000000000000000000000000000b2" as Address;
  const otherFee = encoded(toEventSelector(V3_POOL_CREATED_EVENT), [topicAddress(token0), topicAddress(token1), word(500n)], encodeAbiParameters([{ type: "int24" }, { type: "address" }], [10, otherPool]));
  const swapData = (amount0: bigint, amount1: bigint, liquidity: bigint, tick: number) => encodeAbiParameters(
    [{ type: "int256" }, { type: "int256" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }],
    [amount0, amount1, sqrtPriceX96, liquidity, tick],
  );
  const swapLate = encoded(toEventSelector(V3_SWAP_EVENT), [topicAddress(sender), topicAddress(sender)], swapData(2_000n, -2_000n, 50n, 0));
  const swapEarly = encoded(toEventSelector(V3_SWAP_EVENT), [topicAddress(sender), topicAddress(sender)], swapData(1_000n, -1_000n, 40n, 1));
  const mint = encoded(
    toEventSelector(V3_MINT_EVENT),
    [topicAddress(sender), word(BigInt(-60) & ((1n << 256n) - 1n)), word(60n)],
    encodeAbiParameters([{ type: "address" }, { type: "uint128" }, { type: "uint256" }, { type: "uint256" }], [sender, 25n, 4n, 7n]),
  );
  const burn = encoded(
    toEventSelector(V3_BURN_EVENT),
    [topicAddress(sender), word(BigInt(-60) & ((1n << 256n) - 1n)), word(60n)],
    encodeAbiParameters([{ type: "uint128" }, { type: "uint256" }, { type: "uint256" }], [5n, 1n, 2n]),
  );

  const { discovered, store } = harness();
  const first = await applyV3Logs(discovered, 4663, [
    log(swapLate, 10n, 4, pool),
    log(created, 10n, 1, ROBINHOOD_V3_FACTORY_DOCUMENTED),
    log(otherFee, 10n, 2, ROBINHOOD_V3_FACTORY_DOCUMENTED),
    log(swapEarly, 10n, 3, pool),
    log(mint, 10n, 5, pool),
    log(burn, 10n, 6, pool),
    log(created, 11n, 1, token0),
  ]);
  assert.equal(first.applied, 6);
  const market = discovered.store.getMarketByPool(4663, "uniswap-v3", pool);
  assert.ok(market);
  assert.equal(market.feeTier, 3000);
  assert.equal(market.tickSpacing, 60);
  assert.equal(market.currency0, token0.toLowerCase());
  assert.equal(market.currency1, token1.toLowerCase());
  assert.equal(market.poolAddress?.toLowerCase(), pool.toLowerCase());
  assert.equal(market.liquidityUsd, null);
  const other = discovered.store.getMarketByPool(4663, "uniswap-v3", "0x00000000000000000000000000000000000000b2");
  assert.equal(other?.feeTier, 500);
  assert.equal(other?.tickSpacing, 10);
  const swaps = [...store.swaps.values()].filter((row) => row.marketId === market.id);
  assert.deepEqual(swaps.map((row) => row.logIndex), [3, 4]);
  assert.equal(market.priceQuote, Q96_PRICE);
  assert.ok(discovered.store.listCandles(market.id, "5m").length >= 1);
  const liquidity = discovered.store.listSnapshots(market.id);
  assert.deepEqual(liquidity.map((row) => row.source).sort(), ["swap", "v3-burn:6", "v3-mint:5"]);
  for (const row of liquidity) {
    assert.equal(row.liquidityUsd, null);
    if (row.source.startsWith("v3-")) {
      assert.equal(row.reserveBase, null);
      assert.equal(row.reserveQuote, null);
    }
  }
  const replay = await applyV3Logs(discovered, 4663, [
    log(created, 10n, 1, ROBINHOOD_V3_FACTORY_DOCUMENTED),
    log(swapEarly, 10n, 3, pool),
  ]);
  assert.equal(discovered.stats.marketsCreated, 2);
  assert.equal(discovered.stats.swapsInserted, 2);
  assert.ok(replay.duplicates >= 1);

  const steps: string[] = [];
  const tx = {
    $executeRaw: async (strings: TemplateStringsArray) => {
      steps.push(strings.join(" "));
      return 0;
    },
    $queryRaw: async (strings?: TemplateStringsArray) => {
      const sql = Array.isArray(strings) ? strings.join(" ") : "";
      if (sql.includes("discovery_writer_fence")) return [{ epoch: 1n }];
      return [];
    },
    discoveredSwap: { createMany: async () => { steps.push("swaps"); return { count: 1 }; } },
    liquiditySnapshot: { upsert: async () => { steps.push("snapshot"); } },
    discoveryIndexerState: {
      upsert: async () => {
        steps.push("checkpoint");
        throw new Error("checkpoint failed");
      },
    },
  };
  const next = {
    id: "4663:uniswap-v3",
    chainId: 4663,
    venueId: "uniswap-v3",
    lastBlock: 10n,
    safeBlock: 2n,
    startBlock: 10n,
  };
  const fence: WriterFence = { chainId: 4663, role: "discovery-4663", epoch: 1n, ownerPid: 1 };
  await assert.rejects(
    () => bindWriterFence(fence, () => applyLiveWindow(tx as never, store, next, {
      from: 10n,
      fromTime: new Date(0),
      toTime: new Date(60_000),
      complete: false,
    }, "normal", new Date(Date.UTC(2026, 5, 1, 0, 0, 4)), [{
      number: 10n,
      hash: `0x${"ab".repeat(32)}`,
      parentHash: `0x${"cd".repeat(32)}`,
      timestamp: new Date(0),
    }])),
    /checkpoint failed/,
  );
  assert.ok(steps.some((step) => step.includes("CanonicalBlock")));
  assert.equal(steps.at(-1), "checkpoint");
  assert.equal(steps.includes("swaps"), true);

  requireDiscoveryFence();
  await assert.rejects(
    () => commitLiveWindow(store, next, { from: 10n, fromTime: new Date(0), toTime: new Date(1), complete: false }, "normal"),
    (err: unknown) => err instanceof WriterFenceRequired,
  );
  resetDiscoveryFenceForTests();

  const kept = { id: "v3-keep", marketId: market.id, side: "BUY", blockNumber: 10n, logIndex: 3, timestamp: new Date(0), priceQuote: "1", priceUsd: null };
  const orphan = { ...kept, id: "v3-orphan", blockNumber: 12n, logIndex: 1, side: "SELL" };
  const rows = [kept, orphan];
  let checkpoint = { id: "4663:uniswap-v3", lastBlock: 12n, safeBlock: 12n };
  await bindWriterFence(fence, () => rewindDiscoveryEvidence({
    $queryRaw: async (strings?: TemplateStringsArray) => {
      const sql = Array.isArray(strings) ? strings.join(" ") : "";
      if (sql.includes("discovery_writer_fence")) return [{ epoch: 1n }];
      return [];
    },
    $executeRaw: async () => 1,
    discoveredSwap: {
      findMany: async (args: { where: { blockNumber?: { gt?: bigint; lte?: bigint }; marketId?: { startsWith?: string; in?: string[] } } }) =>
        rows.filter((row) => {
          if (args.where.marketId?.startsWith && !row.marketId.startsWith(args.where.marketId.startsWith)) return false;
          if (args.where.marketId?.in && !args.where.marketId.in.includes(row.marketId)) return false;
          if (args.where.blockNumber?.gt != null && !(row.blockNumber > args.where.blockNumber.gt)) return false;
          if (args.where.blockNumber?.lte != null && !(row.blockNumber <= args.where.blockNumber.lte)) return false;
          return true;
        }),
      deleteMany: async (args: { where: { id: { in: string[] } } }) => {
        const ids = new Set(args.where.id.in);
        for (let i = rows.length - 1; i >= 0; i -= 1) if (ids.has(rows[i]!.id)) rows.splice(i, 1);
        return { count: 1 };
      },
    },
    liquiditySnapshot: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
    discoveredCandle: { deleteMany: async () => ({ count: 0 }) },
    discoveryMetricBucket: { deleteMany: async () => ({ count: 0 }) },
    discoveryMetricCursor: { findUnique: async () => null, update: async () => undefined },
    discoveryIndexerState: {
      findUnique: async () => checkpoint,
      update: async (args: { data: { lastBlock: bigint; safeBlock: bigint } }) => { checkpoint = { ...checkpoint, ...args.data }; },
    },
    discoveredMarket: {
      findMany: async () => [{ id: market.id, tradeCount: 2, buyCount: 1, sellCount: 1 }],
      update: async (args: { data: { liquidityUsd: null } }) => { assert.equal(args.data.liquidityUsd, null); },
    },
  } as never, {
    chainId: 4663,
    venueId: "uniswap-v3",
    ancestor: { number: 10n, hash: `0x${"11".repeat(32)}`, parentHash: `0x${"22".repeat(32)}` },
    orphanNotBefore: new Date(1),
  }));
  assert.deepEqual(rows.map((row) => row.id), ["v3-keep"]);
  assert.equal(checkpoint.lastBlock, 10n);

  const registry = discoveryVenueRegistry();
  assert.deepEqual(registry.map((entry) => entry.venueId), ["uniswap-v2", "uniswap-v3", "uniswap-v4"]);
  const v3 = registry.find((entry) => entry.venueId === "uniswap-v3");
  assert.equal(v3?.factory, ROBINHOOD_V3_FACTORY_DOCUMENTED);
  assert.equal(v3?.startBlock, null);
  assert.equal(livePollerEnabled(v3!), false);
  assert.deepEqual(LIVE_VENUE_IDS, ["uniswap-v4", "uniswap-v2"]);
  assert.throws(
    () => resolveLiveWriterControls({ DISCOVERY_VENUES: "uniswap-v3" }),
    (err: unknown) => err instanceof WriterConfigError,
  );
  const controls = resolveLiveWriterControls({});
  assert.deepEqual(controls.venues, ["uniswap-v4", "uniswap-v2"]);

  const v3Route = resolveDiscoveryMarketRoute({ chainId: 4663, venueId: "uniswap-v3", poolId: pool });
  assert.equal(v3Route.ok, true);
  assert.equal(discoveryMarketStatus(v3Route, false), 404);
  assert.equal(discoveryMarketStatus(v3Route, true), 200);
  assert.equal(resolveDiscoveryMarketRoute({ chainId: 4663, venueId: "uniswap-v2", poolId: pool }).ok, true);
  assert.equal(resolveDiscoveryMarketRoute({ chainId: 4663, venueId: "uniswap-v4", poolId: `0x${"ab".repeat(32)}` }).ok, true);
  assert.equal(resolveDiscoveryMarketRoute({ chainId: 4663, venueId: "sushiswap", poolId: pool }).ok, false);
  assert.equal(resolveDiscoveryMarketRoute({ chainId: 1, venueId: "uniswap-v3", poolId: pool }).ok, false);
  assert.equal(resolveDiscoveryMarketRoute({ chainId: 4663, venueId: "uniswap-v3", poolId: "pool" }).ok, false);

  assert.equal(Q96_PRICE, "1");

  const unknown = "0x00000000000000000000000000000000000000b9" as Address;
  const gated = harness();
  const liquidityStore = new MemoryV3LiquidityStore();
  const unknownMint = await applyV3Logs(gated.discovered, 4663, [log(mint, 10n, 5, unknown)], liquidityStore);
  assert.equal(unknownMint.unknownPool, 1);
  assert.equal(unknownMint.applied, 0);
  const wrongFactory = await applyV3Logs(gated.discovered, 4663, [log(created, 10n, 1, token0)], liquidityStore);
  assert.equal(wrongFactory.ignoredFactory, 1);
  const malformed = await applyV3Logs(gated.discovered, 4663, [{
    ...log(created, 10n, 1, ROBINHOOD_V3_FACTORY_DOCUMENTED),
    topics: [toEventSelector(V3_SWAP_EVENT) as Hex],
    data: "0x",
  }], liquidityStore);
  assert.equal(malformed.malformed, 1);
  await applyV3Logs(gated.discovered, 4663, [
    log(created, 10n, 1, ROBINHOOD_V3_FACTORY_DOCUMENTED),
    log(mint, 10n, 5, pool),
    log(burn, 11n, 6, pool),
  ], liquidityStore);
  assert.equal(liquidityStore.size(), 2);
  const staged: NormalizedBlockRecord = {
    chainId: 4663,
    number: 10n,
    hash: HASH_10,
    parentHash: PARENT,
    timestamp: 1_780_272_000n,
    receiptsPresent: true,
    source: "alchemy-rpc",
    deliveryId: "v3-offline",
    observedAt: "2026-06-01T00:00:00.000Z",
    logs: [
      { address: ROBINHOOD_V3_FACTORY_DOCUMENTED, topics: created.topics, data: created.data, logIndex: 1, transactionHash: `0x${(1001).toString(16).padStart(64, "0")}`, blockNumber: 10n, blockHash: HASH_10 },
      { address: pool, topics: mint.topics, data: mint.data, logIndex: 5, transactionHash: `0x${(1005).toString(16).padStart(64, "0")}`, blockNumber: 10n, blockHash: HASH_10 },
    ],
    transactions: [],
  };
  const stagedEngine = harness();
  const stagedStore = new MemoryV3LiquidityStore();
  const stagedApplied = await applyStagedV3Window(stagedEngine.discovered, [staged], stagedStore);
  assert.equal(stagedApplied.applied, 2);
  assert.equal(projectStagedV3Liquidity([staged], verifiedV3PoolSet([pool])).length, 1);
  assert.equal(projectStagedV3Liquidity([staged], verifiedV3PoolSet([])).length, 0);
  assert.equal(v3LiquidityRows(gated.store.snapshots).length, 2);
  const rewound = rewindOfflineV3Writer(gated.store, liquidityStore, {
    chainId: 4663,
    ancestorNumber: 10n,
    ancestorHash: HASH_10,
    orphanNotBefore: new Date(Date.UTC(2026, 5, 1, 0, 5, 0)),
  });
  assert.equal(rewound.liquidity, 1);
  assert.equal(liquidityStore.size(), 1);
  assert.equal(gated.store.listSnapshots(gated.discovered.store.getMarketByPool(4663, "uniswap-v3", pool)!.id).some((row) => row.blockNumber === 11n), false);

  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(offlineWriterEnabled(v3!), true);
  console.log("validate-discovery-v3: ok (fixtures only, poller disabled, no PostgreSQL)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
