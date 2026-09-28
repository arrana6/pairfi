import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { homeCatalogQuery, nextCatalogOffset, type CatalogPage } from "@/lib/home/catalog-query";
import { readHomeSources } from "@/lib/home/feed-errors";
import { homeTrendingScore, type HomeBoard, type HomeVenue } from "@/lib/home/ranking";
import { discoveryTradeCount } from "@/lib/discovery/view";

const url = new URL(process.env.PAIRFI_TEST_DATABASE_URL ?? "http://invalid");
assert.equal(url.hostname, "127.0.0.1", "Tests must use the disposable loopback cluster");
assert.equal(url.pathname, "/pairfi_launch_round1");
const db = new Pool({ connectionString: url.toString(), max: 3 });
const now = new Date("2026-09-22T12:00:00Z");
const usdQuote = "0x1111111111111111111111111111111111111111";
const read = async (board: HomeBoard, venue: HomeVenue, offset = 0, limit = 25, native = true, discovery = true) => {
  const sql = homeCatalogQuery({ board, venue, offset, limit, now, chainId: 4663, usdQuote,
    native: native && venue !== "uniswap-v4" && venue !== "uniswap-v2",
    discovery: discovery && board !== "pairfi" && venue !== "pairfi" });
  const result = await db.query<CatalogPage>(sql.text, sql.values);
  return result.rows[0];
};

async function fixtures() {
  await db.query(`
    CREATE TABLE "Asset" (address text PRIMARY KEY, decimals int, "priceUsd" numeric);
    CREATE TABLE "Pair" ("pairId" text PRIMARY KEY, "quoteAsset" text, hidden boolean,
      status text, "realQuoteReserve" numeric, "liquidityUsd" numeric, "volume24hUsd" numeric,
      "createdAt" timestamp, "lastTradeAt" timestamp, "tradeCount" int);
    CREATE TABLE "DiscoveredAsset" (id text PRIMARY KEY, "normalizedAddress" text, decimals int);
    CREATE TABLE "DiscoveredMarket" (id text PRIMARY KEY, "chainId" int, "venueId" text,
      "baseAssetId" text NOT NULL, "quoteAssetId" text, "liquidityUsd" numeric, "createdAt" timestamp, "lastSwapAt" timestamp, "tradeCount" int);
    CREATE TABLE "DiscoveredSwap" ("marketId" text, "quoteAmount" numeric, timestamp timestamp);
    CREATE TABLE "DiscoveryMetricBucket" ("marketId" text,"openTime" timestamp,"quoteAmount" numeric,trades int,buys int,sells int);
    CREATE TABLE "DiscoveryMetricCursor" (id text,since timestamp,through timestamp);
    INSERT INTO "DiscoveryMetricCursor" VALUES ('4663:uniswap-v4','2026-09-20','2026-09-22 12:00'),('4663:uniswap-v2','2026-09-20','2026-09-22 12:00');
    INSERT INTO "Asset" VALUES ('quote', 18, 1);
    INSERT INTO "Pair"
      SELECT 'native-' || lpad(i::text, 4, '0'), 'quote', false, 'ACTIVE_CURVE', i * 1e18,
        0, i, '2026-09-21'::timestamp, NULL, 0 FROM generate_series(1, 230) i;
    INSERT INTO "Pair" VALUES ('hidden', 'quote', true, 'ACTIVE_CURVE', 0, 0, 999999, '2026-09-21', NULL, 0);
    INSERT INTO "DiscoveredMarket"
      SELECT 'market-' || lpad(i::text, 4, '0'), 4663,
        CASE WHEN i % 2 = 0 THEN 'uniswap-v2' ELSE 'uniswap-v4' END,
        'base-' || lpad(i::text, 4, '0'), 'usd',
        i, '2026-09-21'::timestamp, '2026-09-22 11:59'::timestamp, 0 FROM generate_series(1, 620) i;
    INSERT INTO "DiscoveredMarket" VALUES
      ('far-volume',4663,'uniswap-v4','base-far-volume','usd',5,'2026-09-01','2026-09-21 13:00',1),
      ('far-trending',4663,'uniswap-v2','base-far-trending','usd',6,'2026-09-01','2026-09-21 13:00',2001),
      ('unknown-usd',4663,'uniswap-v4','base-unknown-usd','unknown',NULL,'2026-09-21',NULL,1),
      ('zero-volume',4663,'uniswap-v4','base-zero-volume','usd',0,'2026-09-21',NULL,1),
      ('other-chain',1,'uniswap-v4','base-other-chain','usd',999999,'2026-09-21',NULL,1);
    INSERT INTO "DiscoveredSwap" VALUES ('far-volume',10000000000,'2026-09-22'),
      ('unknown-usd',999999999999999999,'2026-09-22'),
      ('zero-volume',0,'2026-09-22'),
      ('market-0001',99999999999999,'2026-09-01');
    INSERT INTO "DiscoveredSwap" SELECT 'far-trending', 0, '2026-09-22'::timestamp FROM generate_series(1,2001);
  `);
  await db.query(`ALTER TABLE "DiscoveredMarket" ADD COLUMN "metricsSince" timestamp DEFAULT '2026-09-01';
    INSERT INTO "DiscoveryMetricBucket" SELECT "marketId",timestamp,sum("quoteAmount"),count(*)::int,count(*)::int,0 FROM "DiscoveredSwap" GROUP BY 1,2;`);
  await db.query(`
    CREATE INDEX "DiscoveredMarket_baseAssetId_idx" ON "DiscoveredMarket"("baseAssetId");
    CREATE INDEX "DiscoveredMarket_quoteAssetId_idx" ON "DiscoveredMarket"("quoteAssetId");
    CREATE INDEX "DiscoveredMarket_chainId_venueId_idx" ON "DiscoveredMarket"("chainId", "venueId");
    CREATE INDEX "DiscoveredMarket_chainId_createdAt_idx" ON "DiscoveredMarket"("chainId", "createdAt" DESC);
    CREATE INDEX "DiscoveredMarket_chainId_lastSwapAt_idx" ON "DiscoveredMarket"("chainId", "lastSwapAt" DESC);
    CREATE INDEX "DiscoveredMarket_chainId_liquidityUsd_idx" ON "DiscoveredMarket"("chainId", "liquidityUsd" DESC);
    CREATE INDEX "DiscoveredMarket_chainId_tradeCount_idx" ON "DiscoveredMarket"("chainId", "tradeCount" DESC);
  `);
  await db.query(`INSERT INTO "DiscoveredAsset" VALUES ('usd',$1,6), ('unknown','0xunknown',18)`, [usdQuote]);
}

async function pagination() {
  for (const [board, venue] of [
    ['all','all'], ['pairfi','all'], ['all','pairfi'], ['all','uniswap-v4'], ['all','uniswap-v2'],
    ['trending','all'], ['new','all'], ['volume','all'], ['liquidity','all'],
    ['volume','uniswap-v2'], ['trending','uniswap-v4'],
  ] as [HomeBoard, HomeVenue][]) {
    const first = await read(board, venue);
    const count = first.pairFiCount + first.discoveryCount;
    const ids = new Set<string>();
    for (let offset = 0; offset < count; offset += 25) {
      const page = await read(board, venue, offset);
      assert.equal(nextCatalogOffset(offset, page), offset + 25 < count ? offset + 25 : null);
      assert.equal(page.entries.length, Math.min(25, count - offset), `${board}/${venue} offset ${offset}`);
      for (const entry of page.entries) {
        const id = `${entry.source}:${entry.id}`;
        assert.ok(!ids.has(id), `duplicate ${id} at offset ${offset}`);
        ids.add(id);
      }
      if (offset === 25 || offset === 175) {
        assert.deepEqual((await read(board, venue, offset)).entries, page.entries, 'stable repeat request');
      }
    }
    assert.equal(ids.size, count);
    assert.equal((await read(board, venue, count)).entries.length, 0);
    assert.equal((await read(board, venue, count + 100)).entries.length, 0);
    assert.equal(nextCatalogOffset(count, await read(board, venue, count)), null);
    assert.ok(![...ids].some(id => id.endsWith(':other-chain') || id.endsWith(':hidden')));
    console.log(`PASS pagination ${board}/${venue}: ${count} unique rows, including page 2 and later pages`);
  }
  const first = await read('all','all');
  assert.equal(first.pairFiCount, 230, 'native catalog must not be capped at 200');
  assert.ok(first.entries.every(e => e.source === 'pairfi'));
  const boundary = await read('all','all',225);
  assert.deepEqual(boundary.entries.map(e=>e.source), [...Array(5).fill('pairfi'), ...Array(20).fill('discovery')]);
  assert.ok((await read('all','uniswap-v2')).entries.every(e => Number(e.id.slice(-4)) % 2 === 0));
}

async function rankings() {
  const volume = await read('volume','all');
  assert.equal(volume.entries[0].id,'far-volume', 'global winner outside old recent candidate subset');
  assert.equal(volume.entries[0].volume,'10000.0000000000000000');
  const trending = await read('trending','all');
  assert.equal(trending.entries[0].id,'far-trending');
  assert.equal(trending.entries[0].trades24h,2001);
  assert.equal(homeTrendingScore({volume24hUsd:'0',trades24h:2001,lastTradeAt:'2026-09-21T13:00:00Z',now:now.getTime()}),50035);
  // Zero USD volume stays known zero; an unknown quote is never assigned USD value.
  const all = (await read('volume','all',0,1000)).entries;
  assert.equal(Number(all.find(e=>e.id==='zero-volume')?.volume),0);
  assert.equal(all.find(e=>e.id==='unknown-usd')?.volume,null);
  assert.equal(Number(all.find(e=>e.id==='market-0001')?.volume),0,'complete coverage with no trades is zero');
  assert.ok(all.findIndex(e=>e.id==='zero-volume') < all.findIndex(e=>e.id==='unknown-usd'));
  console.log('PASS global numeric volume/trending, existing score semantics, null/zero, old-swap exclusion');
}

async function catalogScale() {
  await db.query(`INSERT INTO "DiscoveredMarket" (id,"chainId","venueId","baseAssetId","quoteAssetId","liquidityUsd","createdAt","lastSwapAt","tradeCount")
    SELECT 'scale-' || lpad(i::text, 6, '0'), 4663,
      CASE WHEN i % 2 = 0 THEN 'uniswap-v2' ELSE 'uniswap-v4' END,
      'base-scale-' || lpad(i::text, 6, '0'),
      'usd', 0, '2026-09-21'::timestamp, NULL, 0 FROM generate_series(1, 150000) i`);
  const start=performance.now();
  const page=await read('all','uniswap-v4',75000);
  assert.equal(page.entries.length,25);
  assert.equal(page.discoveryCount,75313);
  assert.equal(nextCatalogOffset(75000,page),75025);
  assert.ok(JSON.stringify(page).length<10000,'only the requested page leaves PostgreSQL');
  assert.equal((await read('volume','all')).entries[0].id,'far-volume');
  assert.equal((await read('trending','all')).entries[0].id,'far-trending');
  console.log(`PASS 150k additional markets: deep venue page + global rankings in ${Math.round(performance.now()-start)}ms locally`);
}

async function failures() {
  const get = (native: boolean, discovery: boolean) => read('all','all',0,25,native,discovery);
  const healthy = await readHomeSources(true,true,get);
  assert.equal(healthy.nativeError,null);
  await db.query('ALTER TABLE "Pair" RENAME TO "UnavailablePair"');
  const nativeFailed = await readHomeSources(true,true,get);
  assert.ok(nativeFailed.nativeError);
  assert.equal(nativeFailed.discoveryError,null);
  assert.ok(nativeFailed.data.entries.every(e=>e.source==='discovery'));
  await db.query('ALTER TABLE "UnavailablePair" RENAME TO "Pair"');
  await db.query('UPDATE "Pair" SET hidden = true');
  const empty = await readHomeSources(true,true,get);
  assert.equal(empty.nativeError,null);
  assert.equal(empty.data.pairFiCount,0);
  await db.query('ALTER TABLE "DiscoveredMarket" RENAME TO "UnavailableDiscovery"');
  const discoveryFailed = await readHomeSources(true,true,get);
  assert.ok(discoveryFailed.discoveryError);
  assert.equal(discoveryFailed.nativeError,null);
  const onlyFailed = await readHomeSources(false,true,get);
  assert.equal(onlyFailed.data.entries.length,0);
  assert.ok(onlyFailed.discoveryError);
  await db.query('ALTER TABLE "Pair" RENAME TO "UnavailablePair"');
  const bothFailed = await readHomeSources(true,true,get);
  assert.ok(bothFailed.nativeError && bothFailed.discoveryError);
  assert.deepEqual(bothFailed.data.entries,[]);
  console.log('PASS failed feeds distinct from empty feeds; unaffected source survives');
}

function readOnlyAndDisplay() {
  assert.equal(discoveryTradeCount(0,999),'0');
  assert.equal(discoveryTradeCount(null,999),'999');
  assert.equal(discoveryTradeCount(undefined,0),'0');
  assert.equal(discoveryTradeCount(null,null),'—');
  const queries = readFileSync('lib/discovery/queries.ts','utf8');
  assert.doesNotMatch(queries,/fillRecentSwapsIfEmpty|from ["']\.\/on-demand/);
  assert.doesNotMatch(queries,/persistEngine/);
  console.log('PASS zero trades and no automatic ingestion dependency in read queries');
}

async function main() {
  await db.query("SELECT 1");
  try { await fixtures(); await pagination(); await rankings(); await catalogScale(); readOnlyAndDisplay(); await failures(); }
  finally { await db.end(); }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
