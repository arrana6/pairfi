/** Failure-isolation and reload regression fixtures. No network or DB access. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/terminal/markets/route";
import { prisma } from "@/lib/db";
import type { HomeMarketRow, HomeMarketsResult } from "@/lib/home/markets";

const host = "pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app";
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const pool = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const token = "fixture-service-bearer-never-public-123456789";
const timestamp = "2026-10-13T00:00:00.000Z";
function native(n: number): HomeMarketRow {
  return { id: `pairfi:${pool(n)}`, source: "pairfi", href: `/pairs/${pool(n)}`, pair: `N${n}/USDG`,
    base: { address: address(n), symbol: `N${n}`, name: null }, quote: { address: address(999), symbol: "USDG", name: null },
    chainId: 46630, chainLabel: "Robinhood Chain Testnet · 46630", native: true, tradingEnabled: true,
    venueId: "pairfi-native", venueLabel: "DEXOMO", classification: "PAIRFI_NATIVE", priceUsd: "1", priceQuote: "1",
    volume24hUsd: "0", liquidityUsd: null, trades: 0, trades24h: null, change24hPct: null,
    metricsCoverage: "incomplete", metricsAsOf: null, createdAt: timestamp, lastTradeAt: null };
}
function discovery(n: number, venue = "uniswap-v2"): HomeMarketRow {
  const id = venue === "uniswap-v2" ? address(n) : pool(n);
  return { ...native(n), id: `discovery:4663:${venue}:${id}`, source: "discovery", href: `/discovery/markets/4663/${venue}/${id}`,
    chainId: 4663, chainLabel: "Robinhood Chain Mainnet · 4663", native: false, tradingEnabled: false,
    venueId: venue, venueLabel: venue, classification: venue === "uniswap-v2" ? "UNISWAP_V2" : "UNISWAP_V4" };
}
const savedEnv = { ...process.env }, originalFetch = globalThis.fetch;
type Call = { source: string; start: number; end?: number; signal: AbortSignal; body?: Record<string, unknown>; path: string };
let calls: Call[] = [];
let natives: HomeMarketRow[] = [], externals: HomeMarketRow[] = [];
let mode = "healthy", passed = 0;
let responseOverride: Partial<HomeMarketsResult> | undefined;
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const done = () => { signal.removeEventListener("abort", abort); resolve(); };
    const timer = setTimeout(done, ms);
    const abort = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
  });
}
async function request(query = "") {
  const response = await GET(new NextRequest(`https://${host}/api/terminal/markets${query}`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json() as HomeMarketsResult;
  assert.ok(!JSON.stringify(result).includes(token));
  return result;
}
async function test(name: string, run: () => Promise<void>) {
  calls = []; mode = "healthy"; responseOverride = undefined;
  natives = [native(1), native(2), native(3), native(4), native(5)];
  externals = Array.from({ length: 80 }, (_, i) => discovery(i + 1));
  await run(); passed++; console.log(`PASS ${name}`);
}
async function main() {
  Object.assign(process.env, { VERCEL: "1", PAIRFI_NATIVE_API_URL: "https://native.fixture.invalid",
    PAIRFI_NATIVE_API_TOKEN: token, PAIRFI_DISCOVERY_API_URL: "https://discovery.fixture.invalid", PAIRFI_DISCOVERY_API_TOKEN: token });
  for (const key of Object.keys(process.env)) if (key.includes("DATABASE_URL")) delete process.env[key];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const source = url.host.startsWith("native") ? "native" : "discovery";
    assert.equal(init?.cache, "no-store"); assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${token}`);
    const signal = init?.signal; assert.ok(signal);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const call: Call = { source, signal, body, path: url.pathname + url.search, start: performance.now() };
    calls.push(call);
    try {
      if (mode === `slow-${source}` || mode === "both-slow") await wait(10000, signal);
      if (mode === "delayed") await wait(30, signal);
      if (mode === "pages-slow" && source === "native") await wait(2600, signal);
      if (mode === `${source}-failure` || mode === "both-failure") return Response.json({ error: "unavailable" }, { status: 503 });
      if (source === "native") {
        assert.equal(url.pathname, "/api/home/markets", "No N+1 summaries");
        const offset = Number(url.searchParams.get("offset")), limit = Number(url.searchParams.get("limit"));
        const response = Response.json({ markets: natives.slice(offset, offset + limit), pairFiCount: natives.length,
          nativeError: null, nextOffset: offset + limit < natives.length ? offset + limit : null });
        if (mode === "body-slow-native") response.json = async () => { await wait(10000, signal); return {}; };
        return response;
      }
      assert.equal(url.pathname, "/home");
      const rankedNative = (body.nativeRows as { id: string }[]).map(row => ({ id: `pairfi:${row.id}`, source: "pairfi" }));
      const available = externals.filter(row => body.venue === "all" || row.venueId === body.venue);
      const rows = [...rankedNative, ...available];
      const offset = Number(body.offset), limit = Number(body.limit);
      const response = Response.json({ markets: rows.slice(offset, offset + limit), count: null,
        pairFiCount: rankedNative.length, discoveryCount: null, nextOffset: offset + limit < rows.length ? offset + limit : null,
        nativeError: null, discoveryError: null, board: body.board, venue: body.venue, ...responseOverride });
      if (mode === "body-slow-discovery") response.json = async () => { await wait(10000, signal); return {}; };
      return response;
    } finally { call.end = performance.now(); }
  };
  try {
    await test("first All page reads sources in parallel and preserves native-prefix rank", async () => {
      mode = "delayed";
      const result = await request();
      assert.equal(calls.length, 2); assert.ok(calls[1].start < calls[0].end!);
      assert.deepEqual(result.markets, [...natives, ...externals.slice(0, 20)]);
      assert.equal(result.nextOffset, 25); assert.equal(result.nativeError, null); assert.equal(result.discoveryError, null);
    });
    await test("all pagination crosses Native boundary without skipped or duplicate markets", async () => {
      for (const nativeCount of [0, 5, 25, 51, 200]) {
        natives = Array.from({ length: nativeCount }, (_, i) => native(i + 1));
        const seen: string[] = []; let offset: number | null = 0;
        while (offset !== null) {
          const page = await request(`?offset=${offset}`);
          assert.ok(page.markets.length <= 25);
          seen.push(...page.markets.map(row => row.id)); offset = page.nextOffset;
        }
        assert.deepEqual(seen, [...natives, ...externals].map(row => row.id));
        assert.equal(new Set(seen).size, seen.length);
      }
    });
    await test("source-only, V2/V4, empty and end pages", async () => {
      externals.push(...Array.from({ length: 3 }, (_, i) => discovery(i + 1, "uniswap-v4")));
      assert.deepEqual((await request("?venue=pairfi")).markets, natives);
      for (const venue of ["uniswap-v2", "uniswap-v4"]) {
        calls = [];
        const result = await request(`?venue=${venue}&limit=3`);
        assert.equal(result.markets.length, 3); assert.ok(result.markets.every(row => row.venueId === venue && row.chainId === 4663));
        assert.equal(calls.length, 1);
      }
      assert.equal((await request("?offset=1000")).markets.length, 0);
      natives = []; externals = [];
      const empty = await request(); assert.equal(empty.nativeError, null); assert.equal(empty.discoveryError, null);
      assert.equal(empty.nextOffset, null);
    });
    await test("independent failures preserve healthy rows, both unavailable stays explicit", async () => {
      mode = "native-failure";
      const d = await request(); assert.ok(d.nativeError); assert.equal(d.discoveryError, null); assert.equal(d.markets.length, 25);
      mode = "discovery-failure";
      const n = await request(); assert.ok(n.discoveryError); assert.equal(n.nativeError, null); assert.deepEqual(n.markets, natives);
      mode = "both-failure";
      const none = await request(); assert.ok(none.nativeError); assert.ok(none.discoveryError); assert.equal(none.count, null); assert.deepEqual(none.markets, []);
    });
    await test("slow Native is aborted at the shared 4.5s deadline; Discovery survives", async () => {
      mode = "slow-native"; const start = performance.now(); const result = await request(); const ms = performance.now() - start;
      assert.ok(ms >= 4400 && ms < 5500); assert.ok(result.nativeError); assert.equal(result.discoveryError, null);
      assert.deepEqual(result.markets, externals.slice(0, 25)); assert.equal(calls.length, 2);
      assert.ok(calls.find(c => c.source === "native")!.signal.aborted);
    });
    await test("slow Discovery is aborted at 4.8s; Native survives without retries or summaries", async () => {
      mode = "slow-discovery"; const start = performance.now(); const result = await request(); const ms = performance.now() - start;
      assert.ok(ms >= 4700 && ms < 5800); assert.ok(result.discoveryError); assert.equal(result.nativeError, null);
      assert.deepEqual(result.markets, natives); assert.equal(calls.length, 2);
      assert.ok(calls.find(c => c.source === "discovery")!.signal.aborted);
    });
    await test("Native pagination cannot reset its source deadline", async () => {
      mode = "pages-slow"; natives = Array.from({ length: 51 }, (_, i) => native(i + 1));
      const start = performance.now(); const result = await request();
      assert.ok(performance.now() - start < 5500); assert.ok(result.nativeError);
      assert.equal(calls.filter(c => c.source === "native").length, 2);
      assert.deepEqual(result.markets, externals.slice(0, 25));
    });
    await test("response headers do not end the body timeout or discard the other source", async () => {
      for (const source of ["native", "discovery"]) {
        mode = `body-slow-${source}`; calls = [];
        const start = performance.now(); const result = await request();
        assert.ok(performance.now() - start < 5800);
        assert.ok(source === "native" ? result.nativeError : result.discoveryError);
        assert.deepEqual(result.markets, source === "native" ? externals.slice(0, 25) : natives);
        assert.equal(calls.length, 2);
      }
    });
    await test("concurrent reloads share in-flight reads, settled errors are not cached", async () => {
      mode = "delayed";
      const results = await Promise.all(Array.from({ length: 8 }, () => request()));
      assert.equal(calls.length, 2); for (const r of results) assert.deepEqual(r, results[0]);
      mode = "both-failure"; const failed = await request(); assert.ok(failed.nativeError && failed.discoveryError);
      mode = "healthy"; const restored = await request(); assert.equal(restored.nativeError, null); assert.equal(restored.discoveryError, null);
      assert.equal(calls.length, 6);
    });
    await test("20 repeated snapshots remain deterministic, with no Native summary calls", async () => {
      const first = await request();
      for (let i = 1; i < 20; i++) assert.deepEqual(await request(), first);
      assert.equal(calls.length, 40); assert.deepEqual(first.markets[0], natives[0]);
      assert.equal(first.markets[0].metricsAsOf, null); assert.equal(first.markets[0].change24hPct, null);
    });
    await test("ranked boards preserve authoritative order, offsets, exact metrics and native hydration", async () => {
      responseOverride = { markets: [externals[12], { id: natives[3].id, source: "pairfi" } as HomeMarketRow], nextOffset: 39 };
      for (const board of ["trending", "volume", "liquidity", "new"]) {
        calls = [];
        const result = await request(`?board=${board}&offset=37&limit=2`);
        assert.deepEqual(result.markets, [externals[12], natives[3]]); assert.equal(result.nextOffset, 39);
        assert.equal(calls.length, 2); assert.equal(calls[1].body?.offset, 37);
        assert.equal((calls[1].body?.nativeRows as unknown[]).length, 5);
      }
    });
    await test("unknown Native ranks never suppress healthy Discovery or become zero", async () => {
      natives[0].volume24hUsd = null; natives[0].trades = null;
      const all = await request(); assert.equal(all.discoveryError, null); assert.equal(all.markets.find(row => row.id === natives[0].id)!.volume24hUsd, null);
      const ranked = await request("?board=volume"); assert.equal(ranked.discoveryError, null); assert.ok(ranked.rankingError);
      assert.ok(ranked.markets.some(row => row.source === "discovery")); assert.ok(ranked.markets.some(row => row.volume24hUsd === null));
      assert.equal(ranked.count, null); assert.equal(ranked.nextOffset, null);
    });
    await test("invalid Discovery identities, duplicate rows and continuation fail closed per source", async () => {
      for (const override of [
        { markets: [{ ...externals[0], chainId: 46630 }] },
        { markets: [{ ...externals[0], href: "/pairs/wrong" }] },
        { markets: [externals[0], externals[0]] },
        { nextOffset: 999 },
      ]) {
        responseOverride = override;
        const result = await request(); assert.ok(result.discoveryError); assert.equal(result.nativeError, null); assert.deepEqual(result.markets, natives);
      }
    });
    assert.throws(() => prisma.pair.count(), /Hosted Preview cannot open/);
    assert.doesNotMatch(readFileSync("lib/home/remote-markets.ts", "utf8"), /fillFromMarketSummaries|from ["']@\/lib\/db/);
    console.log(JSON.stringify({ result: "PASS", fixtureGroups: passed, staticChecks: 2, networkCalls: 0, databaseUrls: "ABSENT" }));
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
