/** Real disk-backed large fixture; measured child processes have a 256 MiB heap. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { toEventSelector, type Log, type PublicClient } from "viem";
import { DiscoveryEngine, MemoryDiscoveryStore } from "@/lib/discovery/engine";
import { BoundedLru, CacheCapacityError } from "@/lib/discovery/lru";
import { LIVE_CACHE_LIMITS, startLiveStores, type LiveCatalogReader } from "@/lib/discovery/live-catalog";
import { createCachedMetadataResolver, prefetchBlockTimestamps, fetchV2RangeLogs, nextCheckpoint, resumeFromCheckpoint } from "@/lib/discovery/live";
import { getLogsSafe } from "@/lib/discovery/adaptive-logs";
import { assetId, marketKey } from "@/lib/discovery/identity";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord } from "@/lib/discovery/types";

type Statement = {
  run(...values: (string | number)[]): unknown;
  get(...values: (string | number)[]): Record<string, string | number> | undefined;
  iterate(...values: (string | number)[]): Iterable<Record<string, string | number>>;
};
type FixtureDb = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new(path: string) => FixtureDb };
const address = (i: number) => `0x${i.toString(16).padStart(40, "0")}` as const;
const pool = (i: number, v4 = true) => `0x${i.toString(16).padStart(v4 ? 64 : 40, "0")}` as const;
function asset(i: number): DiscoveryAssetRecord {
  return { id: assetId(4663, address(i)), chainId: 4663, address: address(i), normalizedAddress: address(i),
    name: "Fixture token " + i, symbol: "T" + i, decimals: 18, totalSupply: "1000000000000000000000000",
    firstSeenBlock: BigInt(i), firstSeenAt: new Date(0), source: "fixture", metadataStatus: "RESOLVED", metadataError: null };
}
function market(i: number, assets: number): DiscoveryMarketRecord {
  const venue = i % 2 ? "uniswap-v4" : "uniswap-v2", p = pool(i, i % 2 === 1), id = marketKey(4663, venue, p);
  const a = (i * 2 % assets) + 1, b = ((i * 2 + 1) % assets) + 1;
  return { id, chainId: 4663, marketKey: id, venueRowId: "4663:" + venue, venueId: venue, poolId: p, poolAddress: i % 2 ? null : p,
    baseAssetId: assetId(4663, address(a)), quoteAssetId: assetId(4663, address(b)), currency0: address(a), currency1: address(b),
    feeTier: 3000, hooks: address(0), tickSpacing: 60, createdBlock: BigInt(i), createdAt: new Date(0), discoveredAt: new Date(0),
    status: "ACTIVE", classification: i % 2 ? "UNISWAP_V4" : "OTHER_SUPPORTED_DEX", sqrtPriceX96: (2n ** 96n).toString(),
    tick: 0, liquidity: "1000000", priceQuote: "1", priceUsd: null, liquidityUsd: null, tradeCount: 41, buyCount: 20, sellCount: 21,
    lastSwapAt: null, lastSwapBlock: null, createdTxHash: null, createdLogIndex: null };
}
const encode = (row: unknown) => JSON.stringify(row, (_, value) => typeof value === "bigint" ? String(value) : value);
function decode<T>(json: string): T {
  return JSON.parse(json, (key, value) => {
    if (["createdBlock", "firstSeenBlock", "lastSwapBlock"].includes(key) && value != null) return BigInt(value);
    if (["createdAt", "discoveredAt", "firstSeenAt", "lastSwapAt"].includes(key) && value != null) return new Date(value);
    return value;
  }) as T;
}
function createFixture(file: string, markets: number, assets: number) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=OFF; CREATE TABLE markets(id TEXT PRIMARY KEY, data TEXT); CREATE TABLE assets(id TEXT PRIMARY KEY, data TEXT); BEGIN");
  const m = db.prepare("INSERT INTO markets VALUES (?, ?)"), a = db.prepare("INSERT INTO assets VALUES (?, ?)");
  for (let i = 1; i <= assets; i++) { const row = asset(i); a.run(row.id, encode(row)); }
  for (let i = 1; i <= markets; i++) { const row = market(i, assets); m.run(row.id, encode(row)); }
  db.exec("COMMIT"); db.close();
}
const logV4 = (i: number) => ({ address: address(0), topics: [pool(0), pool(i)], data: "0x", blockNumber: 100n } as unknown as Log);
const logV2 = (i: number) => ({
  address: address(i),
  topics: [toEventSelector("event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)")],
  data: "0x",
  blockNumber: 100n,
  blockHash: `0x${"11".repeat(32)}`,
  transactionHash: `0x${i.toString(16).padStart(64, "0")}`,
  logIndex: i,
} as unknown as Log);

async function measure(file: string) {
  const db = new DatabaseSync(file), counts = { market: 0, asset: 0, checkpoint: 0 }, widths: number[] = [];
  const reader: LiveCatalogReader = {
    async markets(ids) {
      counts.market++; widths.push(ids.length); assert.ok(ids.length <= LIVE_CACHE_LIMITS.query);
      return ids.flatMap(id => { const r = db.prepare("SELECT data FROM markets WHERE id=?").get(id); return r ? [decode<DiscoveryMarketRecord>(String(r.data))] : []; });
    },
    async assets(ids) {
      counts.asset++; widths.push(ids.length); assert.ok(ids.length <= LIVE_CACHE_LIMITS.query);
      return ids.flatMap(id => { const r = db.prepare("SELECT data FROM assets WHERE id=?").get(id); return r ? [decode<DiscoveryAssetRecord>(String(r.data))] : []; });
    },
    async quoteReference() { return []; },
    async checkpoint(venue) { counts.checkpoint++; return { id: "4663:" + venue, chainId: 4663, venueId: venue, lastBlock: 100n, safeBlock: 92n, startBlock: 1n }; },
    async *v2PairAddresses() {
      for (const row of db.prepare("SELECT data FROM markets").iterate()) {
        const market = decode<DiscoveryMarketRecord>(String(row.data));
        if (market.venueId === "uniswap-v2" && market.poolAddress) yield market.poolAddress;
      }
    },
  };
  global.gc?.(); const before = process.memoryUsage();
  const stores = await startLiveStores(4663, reader);
  assert.deepEqual(counts, { market: 0, asset: 0, checkpoint: 2 });
  global.gc?.(); const startup = process.memoryUsage();
  const marketCount = Number(db.prepare("SELECT count(*) AS n FROM markets").get()!.n);
  const assetCount = Number(db.prepare("SELECT count(*) AS n FROM assets").get()!.n);
  const v4 = stores["uniswap-v4"], v2 = stores["uniswap-v2"];
  const checkpoint = v4.getCheckpoint("4663:uniswap-v4")!;
  assert.equal(resumeFromCheckpoint(checkpoint, null, 0n), 93n);
  const oldConfirmations = process.env.DISCOVERY_CONFIRMATIONS;
  process.env.DISCOVERY_CONFIRMATIONS = "8";
  assert.equal(nextCheckpoint({ chainId: 4663, venueId: "uniswap-v4", startBlock: 1n, toBlock: 200n }).safeBlock, 192n);
  if (oldConfirmations == null) delete process.env.DISCOVERY_CONFIRMATIONS; else process.env.DISCOVERY_CONFIRMATIONS = oldConfirmations;
  let peakHeap = startup.heapUsed, peakRss = startup.rss;
  for (let batch = 0; batch < 32; batch++) {
    const ids = Array.from({ length: 256 }, (_, j) => 2 * ((batch * 256 + j) % Math.floor(marketCount / 2)) + 1);
    await v4.prepare(ids.map(logV4));
    for (const i of ids) {
      const row = v4.getMarket(marketKey(4663, "uniswap-v4", pool(i)))!;
      assert.ok(row); assert.ok(v4.getAsset(row.baseAssetId)); assert.ok(v4.getAsset(row.quoteAssetId));
      assert.equal(row.tradeCount, 41);
    }
    assert.ok(v4.markets.size <= LIVE_CACHE_LIMITS.markets); assert.ok(v4.assets.size <= LIVE_CACHE_LIMITS.assets);
    v4.clearDirty(); v4.clearVolatile();
    const memory = process.memoryUsage(); peakHeap = Math.max(peakHeap, memory.heapUsed); peakRss = Math.max(peakRss, memory.rss);
  }
  if (marketCount > 10_000) {
    assert.equal(v4.markets.has(marketKey(4663, "uniswap-v4", pool(1))), false, "cold market evicted");
    assert.equal(v4.assets.has(assetId(4663, address(3))), false, "cold asset evicted");
  }
  await v4.prepare([logV4(1)]);
  assert.equal(v4.getMarket(marketKey(4663, "uniswap-v4", pool(1)))!.tradeCount, 41, "evicted identity reloaded without resetting state");
  const row = v4.getMarket(marketKey(4663, "uniswap-v4", pool(1)))!;
  v4.upsertMarket({ ...row, tradeCount: 42 });
  await v4.prepare([logV4(3)]); assert.equal(v4.getMarket(row.id)!.tradeCount, 42, "dirty row pinned");
  assert.throws(() => v4.clearVolatile(), /uncommitted/);
  assert.equal(v4.getCheckpoint(checkpoint.id)!.lastBlock, 100n, "no checkpoint advance without persistence");
  v4.clearDirty(); v4.clearVolatile();
  await assert.rejects(v4.prepare(Array.from({ length: 2049 }, (_, i) => logV4(i * 2 + 1))), CacheCapacityError);
  assert.equal(v4.getCheckpoint(checkpoint.id)!.lastBlock, 100n);
  // A pair absent from RAM must still be included; unrelated factories are filtered.
  const pairLogs = [logV2(2), logV2(marketCount + 10)];
  assert.equal((await v2.filterV2Logs([], pairLogs)).length, 1);
  assert.equal(v2.markets.size, 0, "prefetch cannot mutate the ingest store");
  await v2.prepare([], [logV2(2)]);
  const existing = v2.getMarket(marketKey(4663, "uniswap-v2", address(2)))!;
  const engine = new DiscoveryEngine(v2, async () => { throw Error("persisted metadata must be reused"); });
  await engine.ingestV2PairCreated(4663, { pair: address(2), token0: existing.currency0 as `0x${string}`, token1: existing.currency1 as `0x${string}` },
    { blockNumber: 100n, timestamp: new Date(0), txHash: pool(1), logIndex: 0 });
  assert.equal(v2.markets.size, 1); assert.equal(engine.stats.marketsCreated, 0); assert.equal(v2.getMarket(existing.id)!.tradeCount, 41);
  // A pair absent from RAM is still address-filtered. An unfiltered Swap/Sync query is refused.
  let requests = 0;
  let unfiltered = 0;
  const client = {
    getLogs: async (params: { address?: unknown }) => {
      requests += 1;
      if (!params.address) {
        unfiltered += 1;
        return [];
      }
      const addresses = (Array.isArray(params.address) ? params.address : [params.address]).map((item) => String(item).toLowerCase());
      return addresses.includes(address(4)) ? [logV2(4)] : [];
    },
    getBlock: async () => ({ timestamp: 100n }),
    getBlockReceipts: async () => [{ logs: [logV2(4)] }],
  } as unknown as PublicClient;
  const fetched = await fetchV2RangeLogs(client, v2, 100n, 100n, false);
  assert.equal(unfiltered, 0);
  assert.equal(fetched.pairLogs!.length, 1);
  assert.ok(requests > 1);
  const largeClient = { getLogs: async () => Array(5001).fill(logV4(1)) } as unknown as PublicClient;
  await assert.rejects(getLogsSafe(largeClient, { events: [], fromBlock: 1n, toBlock: 2n, maxLogs: 5000 }), CacheCapacityError);
  global.gc?.();
  const result = { markets: marketCount, assets: assetCount, before, startup, end: process.memoryUsage(), peakHeap, peakRss,
    retainedMarkets: v4.markets.size + v2.markets.size, retainedAssets: v4.assets.size + v2.assets.size, maxQuery: Math.max(...widths), counts };
  db.close(); console.log(JSON.stringify(result));
}

async function main() {
  const file = process.argv[2]; if (file) return measure(file);
  const lru = new BoundedLru<string, number>(2); lru.set("a", 1); lru.set("b", 2); lru.get("a"); lru.set("c", 3);
  assert.equal(lru.has("b"), false); lru.reserve(["a", "c"]); assert.throws(() => lru.set("d", 4), CacheCapacityError);
  lru.release(); lru.set("d", 4); assert.equal(lru.size, 2);
  let metadataFetches = 0;
  const resolver = createCachedMetadataResolver(new MemoryDiscoveryStore(), async () => {
    metadataFetches++; return { name: "T", symbol: "T", decimals: 18, totalSupply: null, status: "RESOLVED", error: null };
  });
  for (let i = 1; i <= LIVE_CACHE_LIMITS.metadata + 1; i++) await resolver(address(i));
  await resolver(address(1)); assert.equal(metadataFetches, LIVE_CACHE_LIMITS.metadata + 2, "metadata LRU evicts cold entries");
  let timestampFetches = 0;
  const timestampClient = { getBlock: async () => { timestampFetches++; return { timestamp: 100n }; } } as unknown as PublicClient;
  await prefetchBlockTimestamps(timestampClient, new Map(), Array.from({ length: LIVE_CACHE_LIMITS.timestamps + 1 }, (_, i) => BigInt(i)), 4);
  await prefetchBlockTimestamps(timestampClient, new Map(), [0n]);
  assert.equal(timestampFetches, LIVE_CACHE_LIMITS.timestamps + 2, "timestamp LRU evicts cold entries");
  const index = readFileSync("indexer/discovery/index.ts", "utf8");
  assert.doesNotMatch(index, /hydrateStore|cloneHydratedStore|refreshMissingCatalog/);
  assert.match(readFileSync("indexer/discovery/shard.ts", "utf8"), /MemoryDiscoveryStore/);
  const dir = mkdtempSync(join(tmpdir(), "pairfi-memory-fixture-"));
  try {
    const results = [];
    for (const [markets, assets] of [[1600, 1280], [160000, 128000]]) {
      const path = join(dir, `${markets}.sqlite`); createFixture(path, markets, assets);
      const child = spawnSync(process.execPath, ["--expose-gc", "--max-old-space-size=256", "--import", "tsx", "scripts/validate-live-memory.ts", path],
        { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "", DISCOVERY_CHAIN_ID: "4663" }, timeout: 180_000 });
      assert.equal(child.status, 0, child.stderr + child.stdout);
      results.push(JSON.parse(child.stdout.trim().split("\n").at(-1)!));
    }
    const [small, large] = results;
    assert.ok(large.startup.heapUsed - small.startup.heapUsed < 5 * 1024 ** 2, "startup must be independent of catalog size");
    assert.ok(large.end.heapUsed - small.end.heapUsed < 32 * 1024 ** 2, "retained memory limited by caches, not entire catalog");
    assert.ok(large.peakHeap < 200 * 1024 ** 2);
    console.log(JSON.stringify({ result: "PASS", fixtureGrowth: "100x", results }, null, 2));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
