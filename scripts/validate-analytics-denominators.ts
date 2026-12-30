/** Offline regression suite. Creates/discards a socket-only local PostgreSQL cluster.
 * No inherited DB URLs, provider credentials, TCP listeners, or remote requests.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import pg, { Pool } from "pg";
import { observedSum, weightedReturn } from "@/lib/analytics/coverage";
import { INDEXED_ANALYTICS_SQL } from "@/lib/analytics/indexed-query";
import type { IndexedAggregate } from "@/lib/analytics/indexed";
import type { LivePool, LiveToken, StatsResult } from "@/lib/data/types";

const require = createRequire(import.meta.url);
type FixtureBundler = {
  build(options: {
    stdin?: { contents: string; resolveDir: string; loader: string }; entryPoints?: string[];
    outfile: string; bundle: boolean; platform: string; format: string; packages: string; tsconfig: string; logLevel: string;
    plugins: { name: string; setup(b: {
      onResolve(filter: { filter: RegExp }, handler: (args: { path: string }) => { path: string; namespace?: string; external?: boolean }): void;
      onLoad(filter: { filter: RegExp; namespace: string }, handler: (args: { path: string }) => { contents: string }): void;
    }): void }[];
  }): Promise<unknown>;
};
// Resolve through the installed tsx dependency, without depending on pnpm's versioned directory layout.
const { build } = createRequire(require.resolve("tsx"))("esbuild") as FixtureBundler;
const scratch = mkdtempSync(join(tmpdir(), "pf-analytics-"));
const bundles = mkdtempSync(join(process.cwd(), ".local-analytics-tests-"));
const pgBin = process.env.PAIRFI_TEST_PG_BIN ?? execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
const savedEnv = { ...process.env };
let pool: Pool | undefined;
let database: { $disconnect(): Promise<void> } | undefined;
let started = false;
let passed = 0;
const savedFetch = globalThis.fetch;
const state = globalThis as typeof globalThis & {
  analyticsFixture: { pools: LivePool[]; outage: boolean; stats?: StatsResult; isError?: boolean; isLoading?: boolean };
};
state.analyticsFixture = { pools: [], outage: false };
const check = async (name: string, fn: () => void | Promise<void>) => { await fn(); console.log(`PASS ${name}`); passed++; };
const numericSum = (n: number) => n * (n + 1) / 2;

async function fixture(n: number) {
  await pool!.query('TRUNCATE "Asset", "Token", "Narrative" CASCADE');
  if (!n) return;
  await pool!.query(`INSERT INTO "Asset" (address, "chainId", symbol, name, type, decimals, status, "verificationLevel", "addedAt", "updatedAt", "priceUsd")
    SELECT 'q' || i, 46630, 'Q' || i, 'Quote ' || i, CASE WHEN i % 2 = 0 THEN 'STABLECOIN' ELSE 'CRYPTO' END::"AssetType", 0, 'ACTIVE', 'VERIFIED', now(), now(), 1 FROM generate_series(1, 9) i;
    INSERT INTO "Token" (address, name, symbol, "totalSupply", creator, "createdAt", "txHash", "blockNumber")
    SELECT 't' || i, 'Token ' || i, 'T' || i, 1000, 'creator', now() - interval '48 hours', 'tx' || i, i FROM generate_series(1, ${n + 1}) i;
    INSERT INTO "Pair" ("pairId", "baseToken", "quoteAsset", "bondingCurve", creator, status, "createdAt", "blockNumber", "txHash", "totalSupply", "curveSupply", "virtualQuote0", "virtualToken0", "graduationTarget", "realQuoteReserve", "priceUsd", "liquidityUsd", "volume24hUsd", "volumeTotalUsd", "tradeCount", hidden)
    SELECT 'p' || lpad(i::text, 4, '0'), 't' || i, 'q' || (1 + (i-1) % 9), 'curve' || i, 'creator',
      (ARRAY['CREATED','ACTIVE_CURVE','GRADUATING','GRADUATED','PAUSED','DEPRECATED'])[1 + (i-1) % 6]::"MarketStatus",
      now() - interval '48 hours', i, 'tx' || i, 1000, 1000, 1, 1, 10, 10, 1 + i::numeric / 1000, 10, i, i * 10, 1, i > ${n}
    FROM generate_series(1, ${n + 1}) i;
    INSERT INTO "PriceSnapshot" ("pairId", bucket, timestamp, open, high, low, close, "closeUsd", "quoteUsd")
    SELECT "pairId", '1m', now() - interval '24 hours', 1, 1, 1, 1, 1, 1 FROM "Pair";
    INSERT INTO "Trade" (id, "pairId", "txHash", "logIndex", "blockNumber", timestamp, wallet, side, venue, "amountIn", "amountOut", fee, "priceQuote", "priceUsd", "valueUsd")
    SELECT 'tr' || i, 'p' || lpad(i::text, 4, '0'), 'trade' || i, 0, i, now() - interval '1 hour', 'wallet' || (i % 7), 'BUY', 'CURVE', 1, 1, 0, 1, 1, i FROM generate_series(1, ${n + 1}) i;
    INSERT INTO "Narrative" (slug, name) VALUES ('ai', 'AI');
    INSERT INTO "PairNarrative" ("pairId", "narrativeSlug") SELECT "pairId", 'ai' FROM "Pair";`);
}

async function main() {
  // Remove every inherited service URL before importing any server code.
  for (const key of Object.keys(process.env)) if (/DATABASE_URL|REDIS_URL|API_KEY|API_TOKEN|API_URL|VERCEL|NATIVE_ORACLE/.test(key)) delete process.env[key];
  process.env.NEXT_PUBLIC_CHAIN_ID = "46630";
  process.env.PAIRFI_DATA_MODE = "demo";
  globalThis.fetch = async () => { throw new Error("Remote contact prohibited by analytics regression suite"); };
  execFileSync(join(pgBin, "initdb"), ["-D", join(scratch, "db"), "-U", "postgres", "-A", "trust", "--no-locale"], { stdio: "pipe" });
  execFileSync(join(pgBin, "pg_ctl"), ["-D", join(scratch, "db"), "-l", join(scratch, "postgres.log"), "-o", `-c listen_addresses='' -c timezone=UTC -k ${scratch}`, "-w", "start"], { stdio: "pipe" });
  started = true;
  pool = new Pool({ host: scratch, user: "postgres", database: "postgres", max: 2 });
  process.env.PAIRFI_NATIVE_DATABASE_URL = `postgresql://postgres@localhost/postgres?host=${encodeURIComponent(scratch)}`;
  for (const dir of readdirSync("prisma/migrations").sort()) {
    if (dir.startsWith("20")) await pool.query(readFileSync(join("prisma/migrations", dir, "migration.sql"), "utf8"));
  }
  const { prisma } = await import("@/lib/db"); database = prisma;
  const { loadDeployment } = await import("@/lib/chain/deployment.server");
  const factory = loadDeployment(46630).factory;
  assert.ok(factory);
  await pool.query('INSERT INTO "IndexerState" (id, "lastBlock", "chainId", factory, "updatedAt") VALUES (1, 1000, 46630, $1, now())', [factory]);
  const { getIndexedAnalytics, indexedBoards } = await import("@/lib/analytics/indexed");
  const { marketQueryPlan, sortMarkets } = await import("@/lib/api/markets");
  const { relativePerformance } = await import("@/lib/analytics/relative");
  const { GET: statsGET } = await import("@/app/api/stats/route");
  const { GET: categoriesGET } = await import("@/app/api/categories/route");
  const { GET: narrativesGET } = await import("@/app/api/narratives/route");
  const request = () => statsGET(new Request("http://local.invalid/api/stats?view=analytics"));
  for (const n of [120, 501]) await check(`${n} markets: full totals, six lifecycle states, quote/category/narrative denominators and global relative ordering`, async () => {
    await fixture(n);
    const raw = await getIndexedAnalytics();
    assert.equal(raw.totals.markets, n);
    assert.equal(raw.totals.tokens, n);
    assert.equal(raw.quoteAssets, 9, "registry count must not be the top-eight display list");
    assert.equal(raw.totals.volume24hUsd, numericSum(n));
    assert.equal(raw.totals.volumeTotalUsd, numericSum(n) * 10);
    assert.equal(raw.totals.tvlUsd, n * 10);
    assert.equal(Object.values(raw.lifecycle).reduce((a, b) => a + b, 0), n);
    assert.equal(Object.keys(raw.lifecycle).length, 6);
    assert.equal(raw.byQuote.reduce((a, b) => a + b.markets, 0), n);
    assert.equal(raw.categories.reduce((a, b) => a + b.marketCount, 0), n);
    assert.equal(raw.narratives[0].marketCount, n);
    assert.equal(raw.relative.length, 8);
    assert.equal(raw.relative[0].pairId, `p${String(n).padStart(4, "0")}`);
    assert.ok(Math.abs(raw.relative[0].relative24h - n / 10) < 1e-9);
    const response = await request(); assert.equal(response.status, 200);
    const body = await response.json() as StatsResult;
    assert.equal(body.totals.markets, n); assert.equal(body.trending.length, 0, "analytics must not enrich display pages");
    assert.equal(body.analytics!.metrics.lifecycle.classification, "GLOBAL");
    assert.equal(body.analytics!.metrics.relative.coverage.included, n);
    assert.equal(body.analytics!.metrics.discoveryLists.classification, "SAMPLED");
    for (const m of Object.values(body.analytics!.metrics)) assert.ok(m.source && m.window && m.universe && m.completeness);
    for (const handler of [categoriesGET, narrativesGET]) {
      const res = await handler(new Request("http://local.invalid/api/test")); assert.equal(res.status, 200);
      const result = await res.json();
      const groups = result.categories ?? result.narratives;
      assert.equal(groups.reduce((sum: number, g: { marketCount: number }) => sum + g.marketCount, 0), n);
    }
  });
  await check("bounded market pages advertise their sample and preserve the full matching denominator", async () => {
    const { GET } = await import("@/app/api/markets/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest("http://local.invalid/api/markets?sort=volume"));
    const result = await res.json(); assert.equal(res.status, 200);
    assert.equal(result.markets.length, 100); assert.equal(result.totalMatching, 501);
    assert.equal(result.meta.coverage.classification, "SAMPLED");
    assert.equal(marketQueryPlan({ sort: "relative", limit: 100 }).take, 500);
    assert.equal(marketQueryPlan({ sort: "volume", limit: 100 }).take, 100);
    const rows = result.markets.slice(0, 2);
    rows[0].relative24h = null; rows[1].relative24h = -2;
    assert.equal(sortMarkets(rows, "relative")[0].relative24h, -2);
  });
  await check("retention loss: no retained history stays unavailable; partial history stays explicitly limited", async () => {
    await fixture(2);
    await pool!.query('DELETE FROM "Trade" WHERE "pairId" = $1', ["p0001"]);
    let raw = await getIndexedAnalytics();
    assert.equal(raw.totals.volume24hUsd, 2); assert.equal(raw.totals.volumeCovered, 1);
    assert.equal(indexedBoards(raw).metrics.traders.classification, "RETENTION_LIMITED");
    await pool!.query('DELETE FROM "Trade"');
    raw = await getIndexedAnalytics(); assert.equal(raw.totals.volume24hUsd, null);
    const body = await (await request()).json(); assert.equal(body.totals.traders, null);
    assert.equal(body.analytics.metrics.traders.completeness, "unavailable");
  });
  await check("short/missing/stale price history is excluded; unknown members cannot dilute the narrative index", async () => {
    await fixture(2);
    await pool!.query('DELETE FROM "PriceSnapshot" WHERE "pairId" = $1', ["p0002"]);
    let raw = await getIndexedAnalytics();
    assert.equal(raw.totals.relativeCovered, 1);
    assert.ok(Math.abs(raw.narratives[0].index24h! - 0.1) < 1e-9);
    assert.equal((await relativePerformance("p0002", "24h")).relativeReturn, null);
    await pool!.query(`UPDATE "PriceSnapshot" SET timestamp = now() - interval '1 hour'`);
    raw = await getIndexedAnalytics(); assert.equal(raw.relative.length, 0); assert.equal(raw.narratives[0].index24h, null);
    assert.equal((await relativePerformance("p0001", "24h")).relativeReturn, null);
    await pool!.query(`UPDATE "PriceSnapshot" SET timestamp = now() - interval '25 hours'`);
    assert.equal((await getIndexedAnalytics()).relative.length, 0);
  });
  await check("unknown quote valuation excludes reserves and relative returns; a measured 0% return remains eligible", async () => {
    await fixture(2);
    await pool!.query('UPDATE "Asset" SET "priceUsd" = NULL WHERE address = $1', ["q2"]);
    let raw = await getIndexedAnalytics(); assert.equal(raw.totals.liquidityCovered, 1); assert.equal(raw.totals.relativeCovered, 1);
    await pool!.query('UPDATE "Pair" SET "priceUsd" = 1 WHERE "pairId" = $1', ["p0001"]);
    raw = await getIndexedAnalytics(); assert.equal(raw.relative[0].relative24h, 0);
    assert.equal((await relativePerformance("p0001", "24h")).relativeReturn, 0);
  });
  await check("confirmed empty index returns true zero; factory mismatch returns 503", async () => {
    await fixture(0);
    const body = await (await request()).json();
    for (const v of Object.values(body.totals)) assert.equal(v, 0);
    assert.deepEqual(body.analytics.lifecycle, {});
    await pool!.query('UPDATE "IndexerState" SET factory = $1', ["mismatched"]);
    assert.equal((await request()).status, 503);
    await pool!.query('UPDATE "IndexerState" SET factory = $1', [factory]);
    await pool!.query('DELETE FROM "IndexerState"');
    assert.equal((await request()).status, 503, "an uninitialized index is not a confirmed empty result");
    await pool!.query('INSERT INTO "IndexerState" (id, "lastBlock", "chainId", factory, "updatedAt") VALUES (1, 1000, 46630, $1, now())', [factory]);
  });

  await check("stale indexer checkpoint is disclosed and cannot certify complete totals", async () => {
    await fixture(3);
    let body = await (await request()).json() as StatsResult;
    assert.equal(body.analytics!.freshness!.stale, false);
    assert.equal(body.analytics!.metrics.markets.completeness, "complete");
    await pool!.query(`UPDATE "IndexerState" SET "updatedAt" = now() - interval '2 hours'`);
    const res = await request(); assert.equal(res.status, 200, "stale data is served with disclosure, not hidden");
    body = await res.json() as StatsResult;
    assert.equal(body.totals.markets, 3);
    assert.equal(body.analytics!.freshness!.stale, true);
    assert.equal(body.analytics!.freshness!.lastBlock, "1000");
    assert.ok(body.analytics!.freshness!.ageSeconds >= 7199);
    for (const m of Object.values(body.analytics!.metrics)) {
      assert.notEqual(m.completeness, "complete", "a stale index cannot claim completeness");
      assert.match(m.note ?? "", /Indexer stale/);
    }
    const { applyFreshness, indexerFreshness } = await import("@/lib/analytics/coverage");
    const at = new Date("2026-01-01T00:00:00Z");
    assert.equal(indexerFreshness(5n, at, new Date("2026-01-01T00:15:00Z")).stale, false, "boundary is inclusive");
    assert.equal(indexerFreshness(5n, at, new Date("2026-01-01T00:15:01Z")).stale, true);
    const untouched = { m: { classification: "GLOBAL" as const, source: "s", universe: "u", window: "w", coverage: { included: 1, total: 1 }, completeness: "complete" as const } };
    assert.equal(applyFreshness(untouched, undefined), untouched);
    await pool!.query('UPDATE "IndexerState" SET "updatedAt" = now()');
  });

  await check("snapshot: a concurrent indexer commit between reads yields wholly old or wholly new state, never mixed", async () => {
    await fixture(4); // 4 visible + 1 hidden market at checkpoint block 1000
    await pool!.query(`UPDATE "IndexerState" SET "lastBlock" = 1000, "updatedAt" = now() - interval '1 hour'`);
    // Barrier: after the reader's first statement that touches IndexerState returns, a concurrent
    // connection commits a new checkpoint and a newly visible market before the reader continues.
    const writer = new pg.Client({ host: scratch, user: "postgres", database: "postgres" }); await writer.connect();
    const proto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
    const original = proto.query; let armed = true; let fired = 0;
    proto.query = function (this: unknown, ...args: unknown[]) {
      const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? "";
      if (!armed || this === writer || !/IndexerState/.test(text)) return original.apply(this, args);
      armed = false;
      const commitConcurrently = async () => {
        await writer.query(`BEGIN; UPDATE "IndexerState" SET "lastBlock" = 2000, "updatedAt" = now(); UPDATE "Pair" SET hidden = false; COMMIT`);
        fired++;
      };
      const callback = args[args.length - 1];
      if (typeof callback === "function") { // pool.query path: delay delivery until the writer has committed
        args[args.length - 1] = (...cbArgs: unknown[]) => { void commitConcurrently().then(() => callback(...cbArgs), (e) => callback(e)); };
        return original.apply(this, args);
      }
      return (original.apply(this, args) as Promise<unknown>).then(async (value) => { await commitConcurrently(); return value; });
    };
    try {
      const raced = await getIndexedAnalytics();
      assert.equal(fired, 1, "barrier must fire between the checkpoint read and the reader continuing");
      const seen = `${raced.freshness!.lastBlock}/${raced.totals.markets}/${raced.freshness!.stale}`;
      assert.ok(seen === "1000/4/true" || seen === "2000/5/false", `mixed snapshot observed: checkpoint/markets/stale = ${seen}`);
      assert.equal(seen, "1000/4/true", "the single-statement snapshot predates the concurrent commit");
      const after = await getIndexedAnalytics();
      assert.equal(`${after.freshness!.lastBlock}/${after.totals.markets}/${after.freshness!.stale}`, "2000/5/false");
      // MVCC: an uncommitted indexer transaction neither blocks the reader nor leaks into it.
      await writer.query(`BEGIN; UPDATE "IndexerState" SET "lastBlock" = 3000; UPDATE "Pair" SET hidden = true WHERE "pairId" = 'p0001'`);
      const during = await getIndexedAnalytics();
      assert.equal(`${during.freshness!.lastBlock}/${during.totals.markets}`, "2000/5");
      await writer.query("ROLLBACK");
      // The read runs READ ONLY: no write can occur inside the analytics snapshot.
      const { INDEXED_SNAPSHOT_SQL, ANALYTICS_SNAPSHOT_TIMEOUT_MS } = await import("@/lib/analytics/indexed");
      assert.match(INDEXED_SNAPSHOT_SQL, /FROM "IndexerState"/); assert.ok(ANALYTICS_SNAPSHOT_TIMEOUT_MS <= 5000);
    } finally {
      proto.query = original; await writer.end();
      await pool!.query(`UPDATE "IndexerState" SET "lastBlock" = 1000, "updatedAt" = now()`);
    }
  });

  // Run the actual live services with fixture provider transports and uncached reads.
  const providerBundle = join(bundles, "providers.cjs");
  await build({ stdin: { contents: 'export { serviceStats, serviceCategories, serviceNarratives } from "@/lib/data/service";', resolveDir: process.cwd(), loader: "ts" }, outfile: providerBundle,
    bundle: true, platform: "node", format: "cjs", packages: "external", tsconfig: "tsconfig.json", logLevel: "silent",
    plugins: [{ name: "fixture-transports", setup(b) {
      b.onResolve({ filter: /^@\/lib\/generated\/prisma\/client$/ }, () => ({ path: join(process.cwd(), "lib/generated/prisma/client.ts"), external: true }));
      b.onResolve({ filter: /lib\/data\/(providers\/(coingecko|cmc|uniswap)|cache)$/ }, (args) => ({ path: args.path, namespace: "fixture" }));
      b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => {
        const prelude = 'const s = () => globalThis.analyticsFixture; const fail = () => { throw new Error("fixture provider unavailable"); };';
        if (path.endsWith("cache")) return { contents: 'export const cached = (_k, _ttl, fn) => fn(); export const cacheKey = (v) => JSON.stringify(v);' };
        if (path.endsWith("coingecko")) return { contents: prelude + 'export const geckoListPools = async () => s().outage ? fail() : s().pools; export const coingeckoTokenPrices = async () => ({}); export const coingeckoSimplePrice = async () => ({}); export const geckoOhlcv = fail, geckoPool = fail, geckoSearchPools = fail, geckoToken = fail, geckoTrades = fail;' };
        if (path.endsWith("cmc")) return { contents: prelude + 'export const cmcSpotPairs = async () => fail(); export const cmcRobinhoodSupported = async () => ({id:null,name:null});' };
        return { contents: prelude + 'export const uniswapRecentPools = async () => s().outage ? fail() : []; export const uniswapFactoryPairCount = fail;' };
      });
    } }],
  });
  const live = require(providerBundle) as typeof import("@/lib/data/service");
  process.env.PAIRFI_DATA_MODE = "live";
  const token = (address: string, symbol: string): LiveToken => ({ address, symbol, name: symbol, decimals: 18, categories: [], priceUsd: 1,
    imageUrl: null, coingeckoId: null, description: null, website: null, twitter: null, telegram: null, discord: null,
    change24h: null, totalSupply: null, fdvUsd: null, marketCapUsd: null });
  const livePool = (id: number, volume: number | null, change: number | null): LivePool => ({
    pairId: `live${id}`, address: `live${id}`, dex: "fixture", dexId: "fixture", createdAt: "2020-01-01T00:00:00Z",
    base: token(`base${id}`, "AI"), quote: token("quote", "USDC"), priceUsd: 1, quotePriceUsd: 1,
    volume24hUsd: volume, liquidityUsd: 10, change24h: change, quoteChange24h: 0, source: "geckoterminal",
    priceQuote: 1, fdvUsd: null, marketCapUsd: null, tx24h: null, buys24h: null, sells24h: null, buyers24h: null, sellers24h: null, lastTradeAt: null,
  });
  await check("partial provider coverage and true observed zero retain distinct metadata", async () => {
    state.analyticsFixture.pools = [livePool(1, 0, 0), livePool(2, null, null)];
    const result = await live.serviceStats({ analyticsOnly: true });
    assert.equal(result.totals.volume24hUsd, 0);
    assert.equal(result.analytics!.metrics.volume24hUsd.classification, "SOURCE_LIMITED");
    assert.equal(result.analytics!.metrics.volume24hUsd.coverage.included, 1);
    assert.equal(result.analytics!.metrics.volume24hUsd.coverage.total, null);
    assert.equal(result.analytics!.relative.length, 1); assert.equal(result.analytics!.relative[0].relative24h, 0);
    assert.ok(result.meta.warnings.length > 0);
    state.analyticsFixture.stats = result;
    state.analyticsFixture.pools[0].quoteChange24h = null;
    assert.equal((await live.serviceStats()).analytics!.relative.length, 0, "stable symbols must not invent zero return history");
    assert.equal(observedSum([null, null]), null); assert.equal(observedSum([0, null]), 0);
    assert.equal(weightedReturn([{ change24h: 10, liquidityUsd: 1 }, { change24h: null, liquidityUsd: 999 }]).value, 10);
  });
  await check("provider outage rejects totals/categories/narratives instead of producing empty zero catalogs", async () => {
    state.analyticsFixture.outage = true;
    for (const fn of [live.serviceStats, live.serviceCategories, live.serviceNarratives]) await assert.rejects(() => fn(), /unavailable/);
  });

  const uiBundle = join(bundles, "analytics-page.cjs");
  await build({ entryPoints: ["app/(public)/analytics/page.tsx"], outfile: uiBundle, bundle: true, platform: "node", format: "cjs", packages: "external", tsconfig: "tsconfig.json", logLevel: "silent",
    plugins: [{ name: "fixture-hooks", setup(b) {
      b.onResolve({ filter: /^@\/hooks\/use-api$/ }, () => ({ path: "hooks", namespace: "fixture" }));
      b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: 'export const useAnalytics = () => ({data:globalThis.analyticsFixture.stats,isError:globalThis.analyticsFixture.isError,isLoading:globalThis.analyticsFixture.isLoading}); export const useAssets = () => ({data:{assets:[]},isLoading:false,isError:false});' }));
    } }],
  });
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const Page = require(uiBundle).default;
  await check("Analytics renders coverage, loading, and outage states without zero fallback", () => {
    state.analyticsFixture.isError = false;
    let html = renderToStaticMarkup(createElement(Page)); assert.match(html, /SOURCE_LIMITED/);
    assert.doesNotMatch(html, /indexer-stale/);
    const fresh = state.analyticsFixture.stats!;
    state.analyticsFixture.stats = { ...fresh, analytics: { ...fresh.analytics!, freshness: { lastBlock: "1000", updatedAt: "2026-01-01T00:00:00.000Z", ageSeconds: 7200, staleAfterSeconds: 900, stale: true } } };
    html = renderToStaticMarkup(createElement(Page)); assert.match(html, /indexer-stale/); assert.match(html, /Indexer data is stale/);
    state.analyticsFixture.stats = fresh;
    state.analyticsFixture.isError = true;
    html = renderToStaticMarkup(createElement(Page)); assert.match(html, /Analytics unavailable/); assert.doesNotMatch(html, /Market lifecycle/);
    state.analyticsFixture.stats = undefined; state.analyticsFixture.isError = false; state.analyticsFixture.isLoading = true;
    html = renderToStaticMarkup(createElement(Page)); assert.doesNotMatch(html, /No markets yet|Market lifecycle/);
  });
  process.env.PAIRFI_DATA_MODE = "demo";
  await check("database outage yields 503, never a zero response", async () => {
    await pool!.query('ALTER TABLE "Pair" RENAME TO "Pair_unavailable"');
    const response = await request(); assert.equal(response.status, 503);
    assert.equal((await response.json()).totals, undefined);
    await pool!.query('ALTER TABLE "Pair_unavailable" RENAME TO "Pair"');
  });
  await check("parameterized UTC query is independent of database session timezone", async () => {
    await fixture(2);
    await pool!.query("SET TIME ZONE 'Asia/Karachi'");
    const result = await pool!.query<IndexedAggregate>(INDEXED_ANALYTICS_SQL, [new Date()]);
    assert.equal(result.rows.length, 1); assert.equal(result.rows[0].totals.volume24hUsd, 3); assert.equal(result.rows[0].relative.length, 2);
  });
  console.log(`PASS ${passed} analytics regression groups. Remote contact: NONE.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await database?.$disconnect(); await pool?.end();
  if (started) execFileSync(join(pgBin, "pg_ctl"), ["-D", join(scratch, "db"), "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
  rmSync(scratch, { recursive: true, force: true }); rmSync(bundles, { recursive: true, force: true });
  globalThis.fetch = savedFetch;
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
  Object.assign(process.env, savedEnv);
});
