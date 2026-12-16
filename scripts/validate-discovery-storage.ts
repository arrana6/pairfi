/** Destructive fixtures are confined to the throwaway loopback database. No .env loading. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";
import type { Log, PublicClient } from "viem";
import type { DiscoveryCheckpoint, DiscoveryMarketRecord, DiscoverySwapRecord } from "@/lib/discovery/types";
import { setDiscoveryDatabaseForTests } from "@/lib/discovery/db";
import { allowDisposableDiscoveryWritesForTests, DISPOSABLE_DISCOVERY_WRITE_AUTHORIZATION, resetDiscoveryFenceForTests } from "@/lib/discovery/writer-fence";

async function main() {
  const url = new URL(process.env.PAIRFI_TEST_DATABASE_URL ?? "http://invalid");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/pairfi_discovery_storage");
  const sql = new Client({ connectionString: url.toString() });
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
  (globalThis as typeof globalThis & { prisma?: PrismaClient }).prisma = db;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("No outbound network in storage tests"); };
  try {
    await sql.connect();
    for (const name of readdirSync("prisma/migrations", { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()) {
      await sql.query(readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8"));
    }
    setDiscoveryDatabaseForTests(db);
    const hiddenUrls = ["DISCOVERY_DATABASE_URL", "DATABASE_URL", "AGENTS_DATABASE_URL", "PAIRFI_NATIVE_DATABASE_URL"] as const;
    const savedUrls = Object.fromEntries(hiddenUrls.map((name) => [name, process.env[name]]));
    for (const name of hiddenUrls) delete process.env[name];
    try {
      await allowDisposableDiscoveryWritesForTests(DISPOSABLE_DISCOVERY_WRITE_AUTHORIZATION);
    } finally {
      for (const name of hiddenUrls) {
        if (savedUrls[name] === undefined) delete process.env[name];
        else process.env[name] = savedUrls[name];
      }
    }
    const { MemoryDiscoveryStore } = await import("@/lib/discovery/engine");
    const { commitLiveWindow } = await import("@/lib/discovery/live-storage");
    const { readRollingMetrics } = await import("@/lib/discovery/rolling-metrics");
    const { pruneDiscovery, DiscoveryStorageGuard } = await import("@/lib/discovery/storage");
    const { discoveryStoragePolicy, derivedWrites, modeForBytes } = await import("@/lib/discovery/storage-policy");
    const { withDbRetry, isStorageFullError } = await import("@/lib/discovery/db-retry");
    const { hydrateStore } = await import("@/lib/discovery/persist");
    const { USDG_ADDRESS } = await import("@/lib/discovery/constants");
    const now = new Date("2026-09-22T12:00:00Z");
    const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
    const id = "4663:uniswap-v4:test";
    await db.marketVenue.create({ data: { id: "v4", venueId: "uniswap-v4", name: "v4", protocol: "v4", chainId: 4663, factory: "factory", version: "4" } });
    await db.discoveredAsset.createMany({ data: ["base", "quote"].map((id, i) => ({ id, chainId: 4663,
      address: i ? USDG_ADDRESS : "base", normalizedAddress: i ? USDG_ADDRESS.toLowerCase() : "base",
      decimals: i ? 6 : 18, firstSeenAt: now, firstSeenBlock: 1n, source: "test", metadataStatus: "RESOLVED" })) });
    await db.discoveredMarket.create({ data: { id, marketKey: id, chainId: 4663, venueId: "uniswap-v4", venueRowId: "v4", poolId: "test",
      baseAssetId: "base", quoteAssetId: "quote", currency0: "base", currency1: USDG_ADDRESS, createdAt: hoursAgo(30), createdBlock: 1n,
      discoveredAt: now, status: "ACTIVE", classification: "OTHER_SUPPORTED_DEX", liquidity: "123", liquidityUsd: "456" } });
    const historical: DiscoveryCheckpoint = { id: "4663:uniswap-v4:shard:0", chainId: 4663, venueId: "uniswap-v4:shard:0", lastBlock: 12059069n, safeBlock: 12059061n, startBlock: 6934070n };
    await db.discoveryIndexerState.create({ data: historical });
    const store = new MemoryDiscoveryStore();
    await hydrateStore(store, 4663);
    const market = store.getMarket(id)!;
    store.dirtyMarkets.add(id);
    const cp = (block: number): DiscoveryCheckpoint => ({ id: "4663:uniswap-v4", chainId: 4663, venueId: "uniswap-v4", startBlock: 1n, lastBlock: BigInt(block), safeBlock: BigInt(Math.max(0, block - 8)) });
    const swap = (block: number, hours: number, side: "BUY" | "SELL" = "BUY"): DiscoverySwapRecord => ({
      id: `swap-${block}`, marketId: id, txHash: `tx-${block}`, logIndex: 0, blockNumber: BigInt(block), timestamp: hoursAgo(hours),
      trader: null, sender: null, amount0: "1000000000000000000", amount1: "2000000", baseAmount: "1000000000000000000",
      quoteAmount: "2000000", priceQuote: "2", priceUsd: "2", side, sqrtPriceX96: null, liquidity: "123",
    });
    const write = (to: number, from: number, fromHours: number, toHours: number, mode: "normal" | "pressure" | "critical" = "normal", complete = true) =>
      commitLiveWindow(store, cp(to), { from: BigInt(from), fromTime: hoursAgo(fromHours), toTime: hoursAgo(toHours), complete }, mode, db, now);
    store.insertSwap(swap(10, 25));
    await write(10, 1, 26, 25);
    let metrics = (await readRollingMetrics(db, [id], now)).get(id)!;
    assert.equal(metrics.complete, false); assert.equal(metrics.trades, null); assert.equal(metrics.quote, null);
    store.insertSwap(swap(20, 12)); store.insertSwap(swap(30, 0.1, "SELL"));
    await write(30, 3, 25.1, 0);
    metrics = (await readRollingMetrics(db, [id], now)).get(id)!;
    assert.equal(metrics.complete, true); assert.equal(metrics.trades, 2); assert.equal(metrics.buys, 1); assert.equal(metrics.sells, 1);
    assert.equal(Number(metrics.quote), 4);
    assert.equal(await db.discoveredSwap.count(), 1, "old raw swaps are not inserted");
    const beforeReplay = await db.discoveryMetricBucket.findMany({ orderBy: { openTime: "asc" } });
    await write(30, 3, 25.1, 0);
    assert.deepEqual(await db.discoveryMetricBucket.findMany({ orderBy: { openTime: "asc" } }), beforeReplay);
    await db.discoveredSwap.deleteMany();
    await write(30, 3, 25.1, 0);
    assert.equal(await db.discoveredSwap.count(), 0, "replay cannot resurrect pruned rows");
    assert.equal((await readRollingMetrics(db, [id], now)).get(id)?.trades, 2);
    const candle = await db.discoveredCandle.findFirst({ where: { marketId: id, interval: "1d" }, orderBy: { openTime: "desc" } });
    assert.equal(candle?.txCount, 2, "replay cannot double-count candles");
    assert.deepEqual([...new Set((await db.discoveredCandle.findMany()).map(c => c.interval))].sort(), ["1d", "1h", "5m"]);
    console.log("PASS exact 24h rolling metrics, incomplete state, overlap replay, raw pruning independence, candle idempotence");

    // PostgreSQL-generated 53100 exercises Prisma's real error wrapper and transaction rollback.
    await sql.query(`CREATE FUNCTION fail_storage() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test storage full' USING ERRCODE='53100'; END $$;
      CREATE TRIGGER storage_full BEFORE INSERT ON "DiscoveryMetricBucket" FOR EACH ROW EXECUTE FUNCTION fail_storage();`);
    store.insertSwap(swap(40, 0.05));
    let attempts = 0;
    await assert.rejects(() => withDbRetry(async () => { attempts++; return write(40, 23, 0.1, 0); }, { sleep: async () => { throw new Error("53100 must not tight-retry"); } }), isStorageFullError);
    assert.equal(attempts, 1);
    assert.equal((await db.discoveryIndexerState.findUniqueOrThrow({ where: { id: cp(1).id } })).lastBlock, 30n);
    assert.deepEqual(await db.discoveryMetricBucket.findMany({ orderBy: { openTime: "asc" } }), beforeReplay);
    await sql.query('DROP TRIGGER storage_full ON "DiscoveryMetricBucket"');
    // A failure at the final checkpoint must roll back earlier successful aggregate/candle/raw writes.
    await sql.query(`CREATE TRIGGER checkpoint_full BEFORE INSERT OR UPDATE ON "DiscoveryIndexerState" FOR EACH ROW EXECUTE FUNCTION fail_storage();`);
    await assert.rejects(() => write(40, 23, 0.1, 0), isStorageFullError);
    assert.equal((await db.discoveryMetricCursor.findUniqueOrThrow({ where: { id: cp(1).id } })).lastBlock, 30n);
    assert.equal(await db.discoveredSwap.count(), 0);
    await sql.query('DROP TRIGGER checkpoint_full ON "DiscoveryIndexerState"');
    await write(40, 23, 0.1, 0);
    assert.equal((await db.discoveryMetricBucket.aggregate({ _sum: { trades: true } }))._sum.trades, 4);
    assert.equal((await db.discoveryIndexerState.findUniqueOrThrow({ where: { id: cp(1).id } })).lastBlock, 40n);
    console.log("PASS actual PostgreSQL 53100: no tight retry, metric/checkpoint rollback, safe retry without double counting");

    const policy = discoveryStoragePolicy();
    assert.equal(modeForBytes(policy.softBytes, policy), "pressure");
    assert.equal(modeForBytes(policy.criticalBytes, policy), "critical");
    assert.deepEqual(derivedWrites("pressure"), { metrics: true, swaps: false, candles: false, snapshots: false });
    const guard = new DiscoveryStorageGuard(db, { ...policy, softBytes: 1, criticalBytes: 2, enabled: false });
    assert.equal(await guard.tick(now), "critical");
    guard.storageFull(now.getTime()); assert.equal(guard.mode, "critical"); assert.ok(policy.fullBackoffMs >= 60000);
    const rawBefore = await db.discoveredSwap.count(), candlesBefore = await db.discoveredCandle.count();
    store.insertSwap(swap(50, 0.02));
    await write(50, 33, 0.05, 0, "pressure");
    assert.equal(await db.discoveredSwap.count(), rawBefore); assert.equal(await db.discoveredCandle.count(), candlesBefore);
    assert.equal((await db.discoveryMetricBucket.aggregate({ _sum: { trades: true } }))._sum.trades, 5);
    store.insertSwap(swap(60, 0.01));
    await write(60, 43, 0.02, 0, "critical");
    assert.equal((await db.discoveryMetricBucket.aggregate({ _sum: { trades: true } }))._sum.trades, 5);
    assert.equal((await readRollingMetrics(db, [id], now)).get(id)?.trades, null);
    assert.equal((await db.discoveryIndexerState.findUniqueOrThrow({ where: { id: cp(1).id } })).lastBlock, 60n);
    await write(70, 61, 0.01, 0);
    assert.equal((await readRollingMetrics(db, [id], now)).get(id)?.complete, false, "recovery requires a fresh complete window");
    await write(80, 71, 0, 0, "normal", false);
    assert.equal((await db.discoveryMetricCursor.findUniqueOrThrow({ where: { id: cp(1).id } })).since, null, "catch-up/unknown logs invalidate coverage");
    console.log("PASS storage pressure skips optional writes before catalog/checkpoint; critical/gapped coverage never fabricates totals");

    await db.discoveredSwap.createMany({ data: Array.from({ length: 5 }, (_, i) => swap(100 + i, 10)) });
    const candleData = { marketId: id, open: "1", high: "1", low: "1", close: "1", volumeBase: "1", volumeQuote: "1", txCount: 1, buyCount: 1, sellCount: 0 };
    await db.discoveredCandle.createMany({ data: [
      { ...candleData, interval: "5m", openTime: hoursAgo(49) },
      { ...candleData, interval: "1h", openTime: hoursAgo(169) },
      { ...candleData, interval: "1d", openTime: hoursAgo(721) },
      { ...candleData, interval: "1m", openTime: hoursAgo(49) },
      { ...candleData, interval: "1h", openTime: hoursAgo(160) },
      { ...candleData, interval: "1d", openTime: hoursAgo(700) },
    ] });
    await db.discoveryMetricBucket.create({ data: { marketId: id, openTime: hoursAgo(27), quoteAmount: "1", trades: 1, buys: 1, sells: 0 } });
    await db.liquiditySnapshot.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ marketId: id, blockNumber: BigInt(i), timestamp: now, liquidity: "123", source: "test" })) });
    await db.asset.create({ data: { address: 'native-quote', chainId: 46630, symbol: 'USDG', name: 'Native quote', type: 'STABLECOIN', decimals: 6, status: 'ACTIVE', verificationLevel: 'VERIFIED', addedAt: now } });
    await db.token.create({ data: { address: 'native-token', name: 'Native token', symbol: 'TEST', totalSupply: '1000', creator: 'creator', createdAt: now, txHash: 'native', blockNumber: 1n } });
    await db.pair.create({ data: { pairId: 'native-pair', baseToken: 'native-token', quoteAsset: 'native-quote', bondingCurve: 'native-curve', creator: 'creator', status: 'ACTIVE_CURVE', createdAt: now, blockNumber: 1n, txHash: 'native', totalSupply: '1000', curveSupply: '1000', virtualQuote0: '1', virtualToken0: '1', graduationTarget: '1000' } });
    const nativeBefore = { assets: await db.asset.findMany(), tokens: await db.token.findMany(), pairs: await db.pair.findMany() };
    const preservedBefore = { market: await db.discoveredMarket.findMany(), assets: await db.discoveredAsset.findMany(), venues: await db.marketVenue.findMany(), checkpoints: await db.discoveryIndexerState.findMany(), cursor: await db.discoveryMetricCursor.findMany() };
    const batchPolicy = { ...policy, batch: 2 };
    await pruneDiscovery(db, now, batchPolicy);
    assert.equal(await db.discoveredSwap.count({ where: { timestamp: { lt: hoursAgo(2) } } }), 3, "one small batch only");
    assert.equal(await db.liquiditySnapshot.count(), 3);
    for (let i = 0; i < 5; i++) await pruneDiscovery(db, now, batchPolicy);
    assert.equal(await db.discoveredSwap.count({ where: { timestamp: { lt: hoursAgo(2) } } }), 0);
    assert.equal(await db.liquiditySnapshot.count(), 0);
    assert.equal(await db.discoveredCandle.count({ where: { interval: "1m" } }), 0);
    assert.ok(await db.discoveredCandle.findUnique({ where: { marketId_interval_openTime: { marketId: id, interval: "1h", openTime: hoursAgo(160) } } }));
    assert.ok(await db.discoveredCandle.findUnique({ where: { marketId_interval_openTime: { marketId: id, interval: "1d", openTime: hoursAgo(700) } } }));
    for (const interval of ["5m", "1h", "1d"] as const) assert.equal(await db.discoveredCandle.count({ where: { interval, openTime: { lt: hoursAgo(policy.candleHours[interval]) } } }), 0);
    assert.equal(await db.discoveryMetricBucket.count({ where: { openTime: { lt: hoursAgo(26) } } }), 0);
    assert.deepEqual({ market: await db.discoveredMarket.findMany(), assets: await db.discoveredAsset.findMany(), venues: await db.marketVenue.findMany(), checkpoints: await db.discoveryIndexerState.findMany(), cursor: await db.discoveryMetricCursor.findMany() }, preservedBefore);
    assert.equal(await pruneDiscovery(db, now, batchPolicy), 0, "idempotent when caught up");
    assert.equal(market.liquidity, "123");
    assert.deepEqual({ assets: await db.asset.findMany(), tokens: await db.token.findMany(), pairs: await db.pair.findMany() }, nativeBefore);
    const indexes = (await sql.query("SELECT indexname FROM pg_indexes WHERE schemaname='public'")).rows.map(r => r.indexname);
    for (const removed of ["DiscoveredAsset_normalizedAddress_idx", "DiscoveredMarket_chainId_venueId_idx", "DiscoveredCandle_marketId_interval_openTime_idx", "LiquiditySnapshot_marketId_timestamp_idx"]) assert.ok(!indexes.includes(removed));
    assert.ok(indexes.includes("DiscoveredMarket_chainId_venueId_poolId_key"));
    assert.ok(indexes.includes("DiscoveredSwap_txHash_logIndex_key"));
    console.log("PASS bounded swap/candle/metric/liquidity cleanup, idempotence, all catalog/current liquidity/checkpoints preserved, unique indexes retained");
    // Required catalog write failure is checked through the real top-level persistence entry point.
    const { DiscoveryEngine } = await import("@/lib/discovery/engine");
    const { persistEngineThenCheckpoint } = await import("@/lib/discovery/persist");
    const engine = new DiscoveryEngine(store, async () => { throw new Error("No metadata RPC in tests"); });
    store.upsertMarket({ ...market, liquidity: "999" } as DiscoveryMarketRecord);
    await sql.query(`CREATE TRIGGER market_full BEFORE INSERT OR UPDATE ON "DiscoveredMarket" FOR EACH ROW EXECUTE FUNCTION fail_storage();`);
    await assert.rejects(() => persistEngineThenCheckpoint(engine, store, cp(90), cp(80), { liveWindow: { from: 81n, fromTime: now, toTime: now, complete: true } }), isStorageFullError);
    assert.equal((await db.discoveryIndexerState.findUniqueOrThrow({ where: { id: cp(1).id } })).lastBlock, 80n);
    console.log("PASS failed required market write never advances checkpoint");
    await sql.query('DROP TRIGGER market_full ON "DiscoveredMarket"');
    store.clearVolatile();
    const manyMarkets = Array.from({ length: 600 }, (_, i) => ({ ...market, id: `4663:uniswap-v4:batch-${i}`, marketKey: `4663:uniswap-v4:batch-${i}`, poolId: `batch-${i}` }));
    await db.discoveredMarket.createMany({ data: manyMarkets });
    for (let i = 0; i < manyMarkets.length; i++) {
      store.upsertMarket(manyMarkets[i]);
      store.insertSwap({ ...swap(81 + i, 0.01), marketId: manyMarkets[i].id, id: `batch-swap-${i}` });
    }
    await write(680, 81, 0.01, 0);
    assert.equal(await db.discoveredSwap.count({ where: { id: { startsWith: 'batch-swap-' } } }), 600);
    assert.equal(await db.discoveredCandle.count({ where: { marketId: { startsWith: '4663:uniswap-v4:batch-' } } }), 1800);
    await write(680, 81, 0.01, 0);
    assert.equal((await db.discoveryMetricBucket.aggregate({ where: { marketId: { startsWith: '4663:uniswap-v4:batch-' } }, _sum: { trades: true } }))._sum.trades, 600);
    console.log("PASS 600-market window: chunked raw writes, batched 1,800 candles, replay safety");
    const { ingestV4Range, ingestV2Range } = await import("@/lib/discovery/live");
    const malformed = { address: '0x0000000000000000000000000000000000000000', blockNumber: 1n, transactionHash: '0x01', logIndex: 0, data: '0x', topics: [] } as unknown as Log;
    const incomplete = { ...malformed, blockNumber: null } as Log;
    const prefetched = { from: 1n, to: 1n, logs: [malformed, incomplete], timestamps: new Map([[1n, now]]), getLogsMs: 0, timestampsMs: 0 };
    const skipped = engine.stats.skippedMalformedLogs;
    await ingestV4Range(engine, {} as PublicClient, 1n, 1n, { prefetched });
    assert.equal(engine.stats.skippedMalformedLogs - skipped, 2, 'V4 malformed logs invalidate coverage');
    await ingestV2Range(engine, {} as PublicClient, 1n, 1n, { prefetched: { ...prefetched, logs: [], pairLogs: [malformed, incomplete] } });
    assert.equal(engine.stats.skippedMalformedLogs - skipped, 4, 'V2 malformed logs invalidate coverage');
    console.log("PASS malformed V4/V2 range logs invalidate live coverage rather than reporting zero");
  } finally {
    resetDiscoveryFenceForTests();
    setDiscoveryDatabaseForTests(null);
    globalThis.fetch = originalFetch;
    await db.$disconnect(); await sql.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
