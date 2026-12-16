/**
 * Offline liquidity evidence checks. These are in-process mocks.
 * They do not open PostgreSQL, RPC, or the discovery indexer.
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { CLASSIFICATION, MARKET_STATUS, METADATA_STATUS, USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import { setDiscoveryDatabaseForTests } from "@/lib/discovery/db";
import { DiscoveryEngine, MemoryDiscoveryStore } from "@/lib/discovery/engine";
import { assetId, marketKey } from "@/lib/discovery/identity";
import { applyLiveWindow, commitLiveWindow } from "@/lib/discovery/live-storage";
import {
  V4_ABSOLUTE_LIQUIDITY_NEXT,
  persistV2LiquiditySnapshots,
  v2LiquidityRows,
  v2SyncSnapshotSource,
} from "@/lib/discovery/liquidity-evidence";
import { persistEngine, persistEngineThenCheckpoint } from "@/lib/discovery/persist";
import type { DiscoveryAssetRecord, DiscoveryCheckpoint, DiscoveryMarketRecord } from "@/lib/discovery/types";
import {
  WriterFenceRequired,
  WriterFenceStale,
  bindWriterFence,
  guardBoundWriterFence,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
  type WriterFence,
} from "@/lib/discovery/writer-fence";

const CHAIN = 4663;
const POOL = "0x1111111111111111111111111111111111111111";
const BASE = "0x2222222222222222222222222222222222222222";
const WHEN = new Date("2026-12-11T00:00:00.000Z");

function asset(address: string, decimals: number | null): DiscoveryAssetRecord {
  const normalized = address.toLowerCase();
  return {
    id: assetId(CHAIN, normalized),
    chainId: CHAIN,
    address: normalized,
    normalizedAddress: normalized,
    name: null,
    symbol: null,
    decimals,
    totalSupply: null,
    firstSeenBlock: 1n,
    firstSeenAt: WHEN,
    source: "fixture",
    metadataStatus: METADATA_STATUS.RESOLVED,
    metadataError: null,
  };
}

function market(pool: string, base: string, quote: string, venueId = "uniswap-v2"): DiscoveryMarketRecord {
  const id = marketKey(CHAIN, venueId, pool);
  return {
    id,
    chainId: CHAIN,
    marketKey: id,
    venueRowId: `${CHAIN}:${venueId}`,
    venueId,
    poolId: pool.toLowerCase(),
    poolAddress: pool.toLowerCase(),
    baseAssetId: assetId(CHAIN, base),
    quoteAssetId: assetId(CHAIN, quote),
    currency0: base.toLowerCase(),
    currency1: quote.toLowerCase(),
    feeTier: 3000,
    hooks: null,
    tickSpacing: null,
    createdBlock: 1n,
    createdAt: WHEN,
    discoveredAt: WHEN,
    status: MARKET_STATUS.ACTIVE,
    classification: venueId === "uniswap-v4" ? CLASSIFICATION.UNISWAP_V4 : CLASSIFICATION.OTHER_SUPPORTED_DEX,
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

function engine() {
  const store = new MemoryDiscoveryStore();
  return { store, engine: new DiscoveryEngine(store, async () => { throw new Error("metadata unused"); }) };
}

function seedV2(decimals: number | null, quote = USDG_ADDRESS) {
  const loaded = engine();
  const row = market(POOL, BASE, quote);
  loaded.store.upsertAsset(asset(BASE, 18));
  loaded.store.upsertAsset(asset(quote, decimals));
  loaded.store.upsertMarket(row);
  loaded.store.dirtyAssets.clear();
  loaded.store.dirtyMarkets.clear();
  return loaded;
}

function sync(loaded: ReturnType<typeof seedV2>, logIndex: number, reserve0: bigint, reserve1: bigint, block = 50n) {
  loaded.engine.ingestV2Sync(CHAIN, POOL, { reserve0, reserve1 }, { timestamp: WHEN, blockNumber: block, logIndex });
}

const fence: WriterFence = { chainId: 4663, role: "discovery-4663", epoch: 7n, ownerPid: 1 };

function checkpoint(lastBlock = 50n): DiscoveryCheckpoint {
  return { id: `${CHAIN}:uniswap-v2`, chainId: CHAIN, venueId: "uniswap-v2", lastBlock, safeBlock: 42n, startBlock: 1n };
}

async function main() {
  assert.match(V4_ABSOLUTE_LIQUIDITY_NEXT, /StateView/);
  assert.equal(v2SyncSnapshotSource(4), "v2-sync:4");
  assert.throws(() => v2SyncSnapshotSource(-1), /log index/);

  const priced = seedV2(6);
  sync(priced, 4, 1_000_000_000_000_000_000n, 500_000_000n);
  const first = priced.store.listSnapshots(marketKey(CHAIN, "uniswap-v2", POOL));
  assert.equal(first.length, 1);
  assert.equal(first[0]?.source, "v2-sync:4");
  assert.equal(first[0]?.token0Amount, "1000000000000000000");
  assert.equal(first[0]?.token1Amount, "500000000");
  assert.equal(first[0]?.reserveQuote, "500000000");
  assert.equal(first[0]?.liquidityUsd, "1000");
  assert.equal(first[0]?.blockNumber, 50n);

  sync(priced, 9, 1_000_000_000_000_000_000n, 250_000_000n);
  const both = v2LiquidityRows(priced.store.snapshots);
  assert.deepEqual(both.map((row) => row.source), ["v2-sync:4", "v2-sync:9"]);
  assert.deepEqual(both.map((row) => row.liquidityUsd), ["1000", "500"]);
  assert.equal(priced.store.snapshots.length, 2);

  const missingDecimals = seedV2(null);
  sync(missingDecimals, 1, 10n, 20n);
  assert.equal(missingDecimals.store.snapshots[0]?.reserveQuote, "20");
  assert.equal(missingDecimals.store.snapshots[0]?.liquidityUsd, null);

  const unknownQuote = seedV2(18, "0x3333333333333333333333333333333333333333");
  sync(unknownQuote, 2, 10n, 20n);
  assert.equal(unknownQuote.store.snapshots[0]?.liquidityUsd, null);

  const wethOnly = seedV2(18, WETH_ADDRESS);
  sync(wethOnly, 3, 10n, 1_000_000_000_000_000_000n);
  assert.equal(wethOnly.store.snapshots[0]?.liquidityUsd, null);

  const wethPriced = seedV2(18, WETH_ADDRESS);
  const ethMarket = market(POOL, WETH_ADDRESS, USDG_ADDRESS);
  ethMarket.priceQuote = "3000";
  ethMarket.id = marketKey(CHAIN, "uniswap-v2", "0x4444444444444444444444444444444444444444");
  wethPriced.store.upsertAsset(asset(USDG_ADDRESS, 6));
  wethPriced.store.upsertMarket(ethMarket);
  sync(wethPriced, 5, 10n, 1_000_000_000_000_000_000n);
  const wethRow = wethPriced.store.snapshots.find((row) => row.source === "v2-sync:5");
  assert.equal(wethRow?.liquidityUsd, "6000");

  const v4 = engine();
  const poolId = `0x${"ab".repeat(32)}`;
  v4.store.upsertMarket(market(poolId, BASE, USDG_ADDRESS, "uniswap-v4"));
  v4.engine.ingestV4Liquidity(CHAIN, {
    poolId: poolId as `0x${string}`,
    sender: BASE as `0x${string}`,
    tickLower: -10,
    tickUpper: 10,
    liquidityDelta: 123456789n,
    salt: `0x${"00".repeat(32)}`,
  }, { timestamp: WHEN, blockNumber: 50n });
  assert.equal(v4.store.snapshots[0]?.source, "v4-modify-liquidity");
  assert.equal(v4.store.snapshots[0]?.liquidity, "123456789");
  assert.equal(v4.store.snapshots[0]?.liquidityUsd, null);
  assert.equal(v4.store.snapshots[0]?.reserveBase, null);
  assert.equal(v2LiquidityRows(v4.store.snapshots).length, 0);

  const stored = new Map<string, { usd: string | null; reserveQuote: string }>();
  const seen: string[] = [];
  const fenceQuery = async (strings: TemplateStringsArray) =>
    strings.join(" ").includes("discovery_writer_fence") ? [{ epoch: fence.epoch }] : [];
  await bindWriterFence(fence, async () => {
    const tx = {
      $queryRaw: fenceQuery,
      liquiditySnapshot: {
        upsert: async (args: { where: { marketId_blockNumber_source: { marketId: string; blockNumber: bigint; source: string } }; create: { liquidityUsd: string | null; reserveQuote: string; liquidity: string | null; sqrtPriceX96: string | null } }) => {
          const key = args.where.marketId_blockNumber_source;
          const id = `${key.marketId}:${key.blockNumber}:${key.source}`;
          seen.push(id);
          stored.set(id, { usd: args.create.liquidityUsd, reserveQuote: args.create.reserveQuote });
          assert.equal(args.create.liquidity, null);
          assert.equal(args.create.sqrtPriceX96, null);
        },
      },
    };
    await guardBoundWriterFence(tx as never);
    await persistV2LiquiditySnapshots(tx, [...priced.store.snapshots, ...v4.store.snapshots]);
  });
  await bindWriterFence(fence, async () => {
    const tx = {
      $queryRaw: fenceQuery,
      liquiditySnapshot: {
        upsert: async (args: { where: { marketId_blockNumber_source: { marketId: string; blockNumber: bigint; source: string } }; create: { liquidityUsd: string | null; reserveQuote: string } }) => {
          const key = args.where.marketId_blockNumber_source;
          stored.set(`${key.marketId}:${key.blockNumber}:${key.source}`, {
            usd: args.create.liquidityUsd,
            reserveQuote: args.create.reserveQuote,
          });
        },
      },
    };
    await guardBoundWriterFence(tx as never);
    await persistV2LiquiditySnapshots(tx, priced.store.snapshots);
  });
  assert.equal(stored.size, 2);
  assert.equal(seen.length, 2);
  assert.equal([...stored.values()].some((row) => row.usd === "123456789"), false);

  process.env.DISCOVERY_RETENTION_ENABLED = "0";
  requireDiscoveryFence();
  let committed = false;
  let failSnapshots = false;
  let epoch: bigint | null = 7n;
  const metric: { cursor: { lastBlock: bigint; since: Date | null; through: Date } | null } = { cursor: null };
  const calls: string[] = [];
  const tx = {
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(" ");
      if (sql.includes("DiscoveryMetricCursor")) {
        metric.cursor = { lastBlock: values[1] as bigint, since: values[2] as Date | null, through: values[3] as Date };
        calls.push("cursor");
      }
      return 0;
    },
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join(" ");
      if (sql.includes("discovery_writer_fence")) {
        return epoch == null ? [] : [{ epoch }];
      }
      if (sql.includes("DiscoveryMetricCursor")) return metric.cursor ? [metric.cursor] : [];
      if (sql.includes("pg_database_size")) return [{ bytes: 1n }];
      if (sql.includes("pg_try_advisory_xact_lock")) return [{ locked: false }];
      return [];
    },
    discoveredMarket: { upsert: async () => { calls.push("market"); } },
    discoveredAsset: { findUnique: async () => null, upsert: async () => { calls.push("asset"); } },
    marketVenue: { upsert: async () => { calls.push("venue"); } },
    discoveredSwap: { createMany: async () => ({ count: 0 }) },
    liquiditySnapshot: {
      upsert: async () => {
        calls.push("snapshot");
        if (failSnapshots) throw new Error("snapshot failed");
      },
    },
    discoveryIndexerState: { upsert: async () => { calls.push("checkpoint"); } },
  };
  const db = {
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => {
      const before = calls.length;
      const result = await fn(tx);
      if (calls.slice(before).includes("checkpoint")) committed = true;
      return result;
    },
    $queryRaw: tx.$queryRaw,
    $executeRaw: tx.$executeRaw,
  };
  setDiscoveryDatabaseForTests(db as unknown as PrismaClient);

  const window = { from: 40n, fromTime: WHEN, toTime: WHEN, complete: false };
  await assert.rejects(
    () => persistEngineThenCheckpoint(priced.engine, priced.store, checkpoint(), undefined, { liveWindow: window }),
    (err: unknown) => err instanceof WriterFenceRequired,
  );
  assert.equal(committed, false);
  assert.equal(calls.includes("snapshot"), false);

  failSnapshots = false;
  epoch = 1n;
  await assert.rejects(
    () => bindWriterFence(fence, () => commitLiveWindow(
      priced.store, checkpoint(), window, "critical", db as never,
    )),
    (err: unknown) => err instanceof WriterFenceStale,
  );
  assert.equal(committed, false);
  assert.equal(calls.includes("snapshot"), false);
  assert.equal(calls.includes("checkpoint"), false);

  epoch = 7n;
  failSnapshots = true;
  calls.length = 0;
  priced.store.dirtyMarkets.add(marketKey(CHAIN, "uniswap-v2", POOL));
  await assert.rejects(
    () => bindWriterFence(fence, () => persistEngineThenCheckpoint(
      priced.engine, priced.store, checkpoint(), checkpoint(40n), { liveWindow: window },
    )),
    /snapshot failed/,
  );
  assert.equal(committed, false);
  assert.equal(calls.includes("market"), true);
  assert.equal(calls.includes("snapshot"), true);
  assert.equal(calls.includes("checkpoint"), false);
  assert.ok(calls.indexOf("market") < calls.indexOf("snapshot"));
  assert.equal(priced.store.getCheckpoint(checkpoint().id)?.lastBlock, 40n);

  failSnapshots = false;
  calls.length = 0;
  metric.cursor = null;
  const history = seedV2(6);
  sync(history, 4, 5n, 6n);
  history.store.upsertCheckpoint(checkpoint());
  history.store.dirtyAssets.clear();
  history.store.dirtyMarkets.clear();
  await bindWriterFence(fence, () => persistEngine(history.engine));
  assert.equal(committed, true);
  assert.deepEqual(calls, ["snapshot", "checkpoint"]);

  committed = false;
  calls.length = 0;
  metric.cursor = null;
  failSnapshots = true;
  await assert.rejects(
    () => bindWriterFence(fence, () => persistEngine(history.engine)),
    /snapshot failed/,
  );
  assert.equal(committed, false);
  assert.deepEqual(calls, ["snapshot"]);

  committed = false;
  failSnapshots = false;
  calls.length = 0;
  metric.cursor = null;
  const live = seedV2(6);
  sync(live, 4, 1n, 500_000_000n);
  sync(live, 9, 1n, 250_000_000n);
  await bindWriterFence(fence, () => persistEngineThenCheckpoint(
    live.engine, live.store, checkpoint(), undefined, { liveWindow: window },
  ));
  assert.equal(committed, true);
  const snapshotCalls = calls.filter((name) => name === "snapshot").length;
  assert.equal(snapshotCalls, 2);
  assert.ok(calls.indexOf("snapshot") < calls.lastIndexOf("checkpoint"));
  const after = calls.length;
  await bindWriterFence(fence, () => applyLiveWindow(
    tx as never, live.store, checkpoint(), window, "critical",
  ));
  assert.equal(calls.length, after);
  const watermark = metric.cursor as { lastBlock: bigint } | null;
  assert.equal(watermark?.lastBlock, 50n);

  console.log("validate-discovery-liquidity: ok (in-process mock, no PostgreSQL)");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
}).finally(() => {
  setDiscoveryDatabaseForTests(null);
  resetDiscoveryFenceForTests();
});
