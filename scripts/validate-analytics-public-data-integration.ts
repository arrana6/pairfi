/**
 * Offline regression for the combined Analytics V2 + Public Data UX integration.
 * No database, RPC or network: the data service is replaced with node:test module mocks.
 */
import assert from "node:assert/strict";
import { mock } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const calls: unknown[] = [];
let mode: "ok" | "fail" | "partial" | "nototal" = "ok";
const analytics = { metrics: { volume: { classification: "RETENTION_LIMITED", source: "s", universe: "u", window: "24h", coverage: { included: 3, total: 5 }, completeness: "partial" } }, freshness: { lastBlock: "1000", updatedAt: "2026-01-01T00:00:00Z", ageSeconds: 7200, staleAfterSeconds: 900, stale: true }, history: { change24h: null } };
const fetchFn = globalThis.fetch;
globalThis.fetch = (() => { throw new Error("network forbidden in offline regression"); }) as typeof fetch;

mock.module(pathToFileURL(join(root, "lib/data/service.ts")).href, { namedExports: {
  serviceStats: async (opts: unknown) => { calls.push(opts); if (mode === "fail") throw new Error("Indexed analytics unavailable");
    return { totals: { markets: 5 }, analytics, meta: { sources: ["indexer"], warnings: mode === "partial" ? ["partial"] : [] } }; },
  serviceListMarkets: async () => { if (mode === "fail") throw new Error("Market index unavailable for the current factory");
    const markets = Array.from({ length: 100 }, (_, i) => ({ pairId: String(i) }));
    return mode === "nototal" ? { markets, count: 100, meta: { sources: ["indexer"], warnings: [] } } : { markets, count: 100, totalMatching: 501, meta: { sources: ["indexer"], warnings: [] } }; },
  serviceNarratives: async () => { if (mode === "fail") throw new Error("Narrative source data is unavailable");
    return { narratives: [{ slug: "ai", marketCount: 7, index24h: null, metrics: {} }], meta: { sources: ["indexer"], warnings: [] } }; },
} });

let n = 0;
async function check(name: string, fn: () => Promise<void> | void) { await fn(); n++; console.log(`PASS ${name}`); }
const req = (p: string) => new Request(`http://localhost${p}`);

async function main() {
const { GET: stats } = await import("@/app/api/stats/route");
const { GET: markets } = await import("@/app/api/markets/route");
const { GET: narratives } = await import("@/app/api/narratives/route");
const { NextRequest } = await import("next/server");
const { withPublicData } = await import("@/lib/public-data/response");
const { indexerFreshness, DEFAULT_INDEXER_STALE_SECONDS } = await import("@/lib/analytics/coverage");

await check("?view=analytics: analyticsOnly service call, 'Protocol analytics' envelope, totals/analytics top-level", async () => {
  mode = "ok"; calls.length = 0;
  const r = await (stats as (r: Request) => Promise<Response>)(req("/api/stats?view=analytics")); assert.equal(r.status, 200);
  const b = await r.json(); assert.deepEqual(calls, [{ analyticsOnly: true }]);
  assert.ok(b.totals && b.analytics, "Analytics V2 body shape preserved"); assert.equal(b.publicData.scope, "Protocol analytics"); assert.equal(b.publicData.available, true);
});
await check("plain /api/stats stays non-analytics ('Protocol aggregates')", async () => {
  calls.length = 0; const b = await (await (stats as (r: Request) => Promise<Response>)(req("/api/stats"))).json();
  assert.deepEqual(calls, [{ analyticsOnly: false }]); assert.equal(b.publicData.scope, "Protocol aggregates");
});
await check("stale / partial / retention metadata pass through unmodified; missing history stays null", async () => {
  mode = "partial"; const b = await (await (stats as (r: Request) => Promise<Response>)(req("/api/stats?view=analytics"))).json();
  assert.equal(b.publicData.coverage, "partial"); assert.equal(b.analytics.freshness.stale, true);
  assert.equal(b.analytics.metrics.volume.classification, "RETENTION_LIMITED"); assert.equal(b.analytics.history.change24h, null);
});
await check("900 s stale policy, inclusive boundary", () => {
  assert.equal(DEFAULT_INDEXER_STALE_SECONDS, 900); const at = new Date("2026-01-01T00:00:00Z");
  assert.equal(indexerFreshness(1n, at, new Date("2026-01-01T00:15:00Z")).stale, false);
  assert.equal(indexerFreshness(1n, at, new Date("2026-01-01T00:15:01Z")).stale, true);
});
await check("outage: stats, markets and narratives return truthful 503 with no zero body", async () => {
  mode = "fail";
  for (const r of [await (stats as (r: Request) => Promise<Response>)(req("/api/stats?view=analytics")), await (stats as (r: Request) => Promise<Response>)(req("/api/stats")),
    await (markets as (r: unknown) => Promise<Response>)(new NextRequest("http://localhost/api/markets")), await (narratives as (r: Request) => Promise<Response>)(req("/api/narratives"))]) {
    assert.equal(r.status, 503); const t = await r.text(); assert.doesNotMatch(t, /"totals"|"markets":\[|"narratives":\[/);
  }
});
await check("markets denominators: 'N of totalMatching' when known; bounded-sample disclosure otherwise", async () => {
  mode = "ok"; let b = await (await (markets as (r: unknown) => Promise<Response>)(new NextRequest("http://localhost/api/markets?limit=100"))).json();
  assert.equal(b.totalMatching, 501); assert.equal(b.count, 100); assert.equal(b.publicData.scope, "100 of 501 matching markets"); assert.doesNotMatch(JSON.stringify(b.publicData), /universe unknown/);
  mode = "nototal"; b = await (await (markets as (r: unknown) => Promise<Response>)(new NextRequest("http://localhost/api/markets"))).json();
  assert.match(b.publicData.scope, /total universe unknown/); assert.match(b.publicData.issues[0], /maximum 500/);
});
await check("narratives envelope does not claim the removed 500-candidate cap", async () => {
  mode = "ok"; const b = await (await (narratives as (r: Request) => Promise<Response>)(req("/api/narratives"))).json();
  assert.equal(b.narratives[0].marketCount, 7); assert.equal(b.narratives[0].index24h, null); assert.doesNotMatch(JSON.stringify(b.publicData), /500 candidate/);
});
await check("withPublicData is additive and reports unavailable sources honestly", () => {
  const out = withPublicData({ a: 1, meta: { sources: ["none"], warnings: [] } } as object, "x") as unknown as { a: number; publicData: { available: boolean } };
  assert.equal(out.a, 1); assert.equal(out.publicData.available, false);
});
await check("useAnalytics is a managed 'stats' read with its own cache key and ?view=analytics URL", () => {
  const src = readFileSync(join(root, "hooks/use-api.ts"), "utf8");
  assert.match(src, /useAnalytics = \(\) => useApi<Stats>\(\["stats", "analytics"\], "\/api\/stats\?view=analytics"/);
  assert.match(src, /\["stats"\], "\/api\/stats"[,)]/, "plain stats key/URL unchanged");
});
globalThis.fetch = fetchFn;
console.log(`PASS ${n} analytics/public-data integration groups. Remote contact: NONE.`);
}
main().catch(e => { console.error(e); process.exit(1); });
