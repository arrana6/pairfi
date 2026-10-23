/** Deterministic route/transport regression tests. No network or database is used. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/terminal/markets/route";
import { GET as homeGET } from "@/app/api/home/markets/route";
import { prisma, Prisma } from "@/lib/db";
import { loadDeployment } from "@/lib/chain/deployment.server";
import { activeChain } from "@/lib/chain/config";
import type { HomeMarketRow, HomeMarketsResult } from "@/lib/home/markets";

const host = "pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app";
const token = "fixture-native-bearer-never-in-browser";
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const now = Date.now();
function native(n: number, overrides: Partial<HomeMarketRow> = {}): HomeMarketRow {
  return { id: `pairfi:${id(n)}`, source: "pairfi", href: `/pairs/${id(n)}`, pair: `BASE${n}/QUOTE`,
    base: { address: address(n), symbol: `BASE${n}`, name: `Base ${n}` }, quote: { address: address(999), symbol: "QUOTE", name: "Quote" },
    priceUsd: "0.12345678901234567890123456789", priceQuote: "0.25", change24hPct: null,
    liquidityUsd: "100", volume24hUsd: "0", trades: 10, trades24h: null,
    metricsCoverage: "incomplete", metricsAsOf: null, createdAt: new Date(now - n * 1000).toISOString(), lastTradeAt: null,
    venueId: "pairfi-native", venueLabel: "PairFi", classification: "PAIRFI_NATIVE", chainId: 46630,
    chainLabel: "Robinhood Chain Testnet · 46630", native: true, tradingEnabled: true, ...overrides };
}
const external = { ...native(99), id: `discovery:4663:uniswap-v2:${address(99)}`, source: "discovery" as const,
  href: `/discovery/markets/4663/uniswap-v2/${address(99)}`, venueId: "uniswap-v2", venueLabel: "Uniswap V2",
  classification: "OTHER_SUPPORTED_DEX", chainId: 4663, chainLabel: "Robinhood Chain · 4663", native: false, tradingEnabled: false };
let rows = [native(1), native(2, { status: "GRADUATED", statusLabel: "Graduated", metricsAsOf: new Date(now - 3600_000).toISOString() })];
let mode = "ok";
let calls: { url: URL; body?: Record<string, unknown> }[] = [];
let discoveryResult: HomeMarketsResult | undefined;
let summaryStatus = 200;
let summaryChange: unknown = null;
const env = { ...process.env };
const originalFetch = globalThis.fetch;
const globalDb = globalThis as unknown as { prisma?: typeof prisma };
const originalDb = globalDb.prisma;
let passed = 0;
async function test(name: string, fn: () => unknown | Promise<unknown>) {
  calls = []; mode = "ok"; discoveryResult = undefined; summaryStatus = 200; summaryChange = null;
  rows = [native(1), native(2, { status: "GRADUATED", statusLabel: "Graduated", metricsAsOf: new Date(now - 3600_000).toISOString() })];
  await fn(); passed++; console.log(`PASS ${name}`);
}
async function request(query = "", requestHost = host) {
  const response = await GET(new NextRequest(`https://${requestHost}/api/terminal/markets${query}`, { headers: { "x-forwarded-host": "attacker.invalid" } }));
  assert.equal(response.status, 200);
  const body = await response.json() as HomeMarketsResult;
  assert.ok(!JSON.stringify(body).includes(token));
  return body;
}
async function main() {
  process.env.VERCEL = "1";
  process.env.PAIRFI_NATIVE_API_URL = "https://native.fixture.invalid";
  process.env.PAIRFI_NATIVE_API_TOKEN = token;
  process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.fixture.invalid";
  process.env.PAIRFI_DISCOVERY_API_TOKEN = "fixture-discovery-bearer";
  for (const key of Object.keys(process.env)) if (key.includes("DATABASE_URL")) delete process.env[key];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    assert.equal(init?.redirect, "error"); assert.equal(init?.cache, "no-store"); assert.equal(headers.get("origin"), null);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (url.host === "native.fixture.invalid") {
      assert.equal(headers.get("authorization"), `Bearer ${token}`);
      assert.equal(headers.get("x-pairfi-preview-host"), host);
      if (url.pathname.startsWith("/api/markets/")) return Response.json({ market: { status: "ACTIVE_CURVE", change24h: summaryChange } }, { status: summaryStatus });
      assert.equal(url.pathname, "/api/home/markets");
      if (mode === "throw") throw new Error("Fixture network failure");
      if (mode === "http") return Response.json({ error: "unavailable" }, { status: 503 });
      if (mode === "bad-json") return new Response("not json");
      const offset = Number(url.searchParams.get("offset") ?? 0), limit = Number(url.searchParams.get("limit") ?? 25);
      return Response.json({ markets: rows.slice(offset, offset + limit), pairFiCount: rows.length,
        count: rows.length, nextOffset: mode === "bad-offset" ? offset : offset + limit < rows.length ? offset + limit : null,
        filters: { offset, limit }, nativeError: mode === "soft-error" ? "Native unavailable" : null });
    }
    assert.equal(url.host, "discovery.fixture.invalid"); assert.equal(url.pathname, "/home");
    assert.equal(headers.get("authorization"), "Bearer fixture-discovery-bearer");
    assert.equal(init?.method, "POST");
    if (mode === "discovery-failure") return Response.json({ error: "offline" }, { status: 503 });
    const ranks = body.nativeRows as { id: string }[];
    const venueExternal = body.venue === "uniswap-v4" ? { ...external,
      id: `discovery:4663:uniswap-v4:${id(99)}`, href: `/discovery/markets/4663/uniswap-v4/${id(99)}`, venueId: "uniswap-v4" } : external;
    return Response.json(discoveryResult ?? {
      markets: [...ranks.map(row => ({ id: `pairfi:${row.id}`, source: "pairfi" })), venueExternal],
      count: null, pairFiCount: ranks.length, discoveryCount: null, nextOffset: Number(body.offset) + ranks.length + 1,
      board: body.board, venue: body.venue, nativeError: null, discoveryError: null,
    });
  };
  try {
    await test("hosted DB denied, no DATABASE_URL, native venue returns exact data", async () => {
      assert.throws(() => prisma.pair.count(), /Hosted Preview cannot open/);
      const result = await request("?venue=pairfi&limit=1");
      assert.equal(result.nativeError, null); assert.equal(result.pairFiCount, 2); assert.equal(result.nextOffset, 1);
      assert.deepEqual(result.markets[0], rows[0]);
      assert.equal(calls.length, 1, "Terminal does not mix in per-market summary snapshots");
      assert.ok(calls.every(call => call.url.host === "native.fixture.invalid"));
    });
    await test("combined feed reuses Discovery ranking and hydrates exact native IDs", async () => {
      const result = await request("?board=volume");
      assert.equal(result.markets.length, 3); assert.equal(result.markets[0].chainId, 46630);
      assert.deepEqual(result.markets[1], rows[1]); assert.deepEqual(result.markets[2], external);
      assert.equal(result.nextOffset, 3); assert.equal(result.count, null);
      assert.deepEqual(calls.find(c => c.body)?.body?.nativeRows, rows.map(row => ({ id: row.id.slice(7), volume: row.volume24hUsd,
        liquidity: row.liquidityUsd, created: row.createdAt, last: row.lastTradeAt, trades: row.trades })));
    });
    await test("Discovery-only filters skip Native; pagination and every board are forwarded", async () => {
      for (const venue of ["uniswap-v2", "uniswap-v4"]) for (const board of ["all", "new", "volume", "liquidity", "trending"]) {
        calls = [];
        const result = await request(`?venue=${venue}&board=${board}&offset=37&limit=4`);
        assert.equal(result.markets.length, 1); assert.equal(result.markets[0].venueId, venue); assert.equal(calls.length, 1);
        assert.deepEqual(calls[0].body, { board, venue, offset: 37, limit: 4, nativeRows: [] });
      }
      calls = []; assert.deepEqual((await request("?board=pairfi&venue=uniswap-v2")).markets, []); assert.equal(calls.length, 0);
    });
    await test("Native HTTP, JSON, soft and network failures remain explicit; Discovery survives", async () => {
      for (const failure of ["throw", "http", "bad-json", "soft-error"]) {
        mode = failure;
        const only = await request("?venue=pairfi");
        assert.ok(only.nativeError); assert.equal(only.count, null); assert.equal(only.nextOffset, null);
        const combined = await request(); assert.ok(combined.nativeError); assert.deepEqual(combined.markets, [external]);
      }
    });
    await test("missing/malformed Native config and untrusted host never fall back to DB", async () => {
      for (const url of [undefined, "not a URL", "http://native.fixture.invalid"]) {
        if (url === undefined) delete process.env.PAIRFI_NATIVE_API_URL; else process.env.PAIRFI_NATIVE_API_URL = url;
        assert.ok((await request("?venue=pairfi")).nativeError);
      }
      process.env.PAIRFI_NATIVE_API_URL = "https://native.fixture.invalid";
      assert.ok((await request("?venue=pairfi", "attacker.invalid")).nativeError);
      assert.equal(calls.length, 0);
    });
    await test("remote development uses Native transport with local DB refusal intact", async () => {
      delete process.env.VERCEL;
      assert.throws(() => prisma.pair.count(), /native API only/);
      assert.equal((await request("?venue=pairfi")).nativeError, null);
      process.env.VERCEL = "1";
    });
    await test("chain, source, pair links, duplicate and broken pagination are rejected", async () => {
      for (const bad of [{ chainId: 4663 }, { source: "discovery" }, { href: "/pairs/wrong" }, { base: { address: "bad" } }]) {
        rows = [{ ...native(1), ...bad } as HomeMarketRow]; assert.ok((await request("?venue=pairfi")).nativeError);
      }
      rows = [native(1), native(1)]; assert.ok((await request("?venue=pairfi")).nativeError);
      rows = [native(1)]; mode = "bad-offset"; assert.ok((await request("?venue=pairfi")).nativeError);
    });
    await test("native enumeration spans pages and refuses federation overflow", async () => {
      rows = Array.from({ length: 51 }, (_, i) => native(i + 1, { status: "ACTIVE_CURVE", metricsAsOf: new Date(now).toISOString() }));
      const result = await request("?venue=pairfi&offset=50&limit=1");
      assert.equal(result.markets[0].id, rows[50].id); assert.equal(result.nextOffset, null); assert.equal(result.pairFiCount, 51);
      assert.deepEqual(calls.map(c => c.url.searchParams.get("offset")), ["0", "50"]);
      rows = Array.from({ length: 201 }, (_, i) => native(i + 1));
      assert.ok((await request("?venue=pairfi")).nativeError);
    });
    await test("native sorting preserves exact decimals, ties, new-window and null ordering", async () => {
      rows = [native(1, { volume24hUsd: "10000000000000000.000000001", liquidityUsd: null }),
        native(2, { volume24hUsd: "10000000000000000.000000002", liquidityUsd: "0" }),
        native(3, { volume24hUsd: null, createdAt: new Date(now - 8 * 86_400_000).toISOString() })];
      assert.deepEqual((await request("?venue=pairfi&board=volume")).markets.map(r => r.id), [rows[1].id, rows[0].id, rows[2].id]);
      assert.deepEqual((await request("?venue=pairfi&board=trending")).markets.map(r => r.id), [rows[1].id, rows[0].id, rows[2].id]);
      assert.deepEqual((await request("?venue=pairfi&board=liquidity")).markets.map(r => r.id), [rows[2].id, rows[1].id, rows[0].id]);
      assert.equal((await request("?venue=pairfi&board=new")).pairFiCount, 2);
      rows = [native(2), native(1, { createdAt: native(2).createdAt })];
      assert.equal((await request("?venue=pairfi")).markets[0].id, native(1).id);
      rows = [native(1, { trades24h: 9999 }), native(2, { lastTradeAt: new Date(now - 1000).toISOString() })];
      assert.equal((await request("?venue=pairfi&board=trending")).markets[0].id, rows[1].id);
    });
    await test("unknown metrics stay null; failed summary does not fabricate status/freshness", async () => {
      rows = [native(1, { priceUsd: null, priceQuote: null, liquidityUsd: null, volume24hUsd: null, trades: null })];
      summaryStatus = 503;
      const result = await request("?venue=pairfi"); assert.deepEqual(result.markets, rows);
      const combined = await request(); assert.equal(combined.discoveryError, null); assert.deepEqual(combined.markets, [...rows, external]);
      summaryStatus = 200; summaryChange = 0;
      const unchanged = await request("?venue=pairfi"); assert.equal(unchanged.markets[0].change24hPct, null); assert.equal(unchanged.markets[0].metricsAsOf, null);
      rows[0].change24hPct = "0";
      assert.equal((await request("?venue=pairfi")).markets[0].change24hPct, "0");
    });
    await test("Discovery outage preserves native rows with explicit partial result", async () => {
      mode = "discovery-failure";
      rows[1].lastTradeAt = new Date(now - 1000).toISOString();
      const result = await request(); assert.ok(result.discoveryError); assert.equal(result.count, null);
      assert.equal(result.markets[0].id, rows[1].id); assert.equal(result.nativeError, null);
      mode = "ok";
      discoveryResult = { ...result, discoveryError: null, markets: [{ id: `pairfi:${id(888)}`, source: "pairfi" } as HomeMarketRow] };
      assert.ok((await request()).discoveryError, "Missing hydration must not leave a successful page hole");
    });
    await test("working home route still proxies and shares summary enrichment", async () => {
      const response = await homeGET(new NextRequest(`https://${host}/api/home/markets?limit=1`));
      const result = await response.json(); assert.equal(result.markets[0].status, "ACTIVE_CURVE");
      assert.equal(result.markets[0].priceUsd, rows[0].priceUsd);
    });
    await test("valid empty, invalid parameters, and out-of-range pages stay distinct from outage", async () => {
      rows = []; const empty = await request("?venue=pairfi"); assert.equal(empty.count, 0); assert.equal(empty.nativeError, null);
      rows = [native(1)]; const end = await request("?venue=pairfi&offset=900"); assert.equal(end.count, 1); assert.equal(end.nextOffset, null);
      const invalid = await request("?venue=invalid&board=invalid&offset=-1&limit=999");
      assert.equal(invalid.board, "all"); assert.equal(invalid.venue, "all");
      assert.equal(calls.findLast(c => c.body)?.body?.limit, 50); assert.equal(calls.findLast(c => c.body)?.body?.offset, 0);
    });
    await test("intentional local development keeps factory validation and DB reader", async () => {
      delete process.env.VERCEL; delete process.env.PAIRFI_NATIVE_API_URL; delete process.env.PAIRFI_DISCOVERY_API_URL;
      let localReads = 0;
      const decimal = new Prisma.Decimal("1");
      const pair = { pairId: id(1), createdAt: new Date(now), lastTradeAt: null, status: "ACTIVE_CURVE",
        priceUsd: decimal, priceQuote: decimal, volume24hUsd: decimal, liquidityUsd: decimal, realQuoteReserve: decimal, tradeCount: 1,
        base: rows[0].base, quote: { ...rows[0].quote, decimals: 18, priceUsd: decimal } };
      const db = { indexerState: { findUnique: async () => ({ chainId: activeChain.id, factory: loadDeployment(activeChain.id).factory }) },
        $transaction: async (fn: (tx: unknown) => Promise<unknown>) => { localReads++; return fn(db); },
        $queryRaw: async () => [{ entries: [{ source: "pairfi", id: id(1) }], pairFiCount: 1, discoveryCount: 0 }],
        pair: { findMany: async () => [pair] } };
      globalDb.prisma = db as unknown as typeof prisma;
      const result = await request("?venue=pairfi"); assert.equal(result.nativeError, null); assert.equal(result.markets[0].id, `pairfi:${id(1)}`);
      assert.equal(localReads, 1); assert.equal(calls.length, 0);
    });
    await test("static boundary selects remote before DB; route derives real request host", () => {
      const source = readFileSync("lib/home/markets.ts", "utf8").split("export async function listHomeMarkets")[1];
      assert.ok(source.indexOf("listRemoteHomeMarkets") < source.indexOf("indexerFollowsLiveFactory"));
      assert.match(readFileSync("app/api/terminal/markets/route.ts", "utf8"), /previewHost: new URL\(req.url\).host/);
      assert.doesNotMatch(readFileSync("lib/home/remote-markets.ts", "utf8"), /from ["']@\/lib\/db|fetch\(|API_TOKEN/);
    });
    console.log(JSON.stringify({ result: "PASS", fixtureGroups: passed - 1, staticChecks: 1, databaseUrls: "ABSENT", networkCalls: 0 }));
  } finally {
    globalThis.fetch = originalFetch; globalDb.prisma = originalDb;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
