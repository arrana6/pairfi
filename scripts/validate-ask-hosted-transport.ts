/** Synthetic transport/source/contract fixtures. No real network, storage, or transactions. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const resolve = createRequire(import.meta.url);
const { build } = createRequire(resolve.resolve("tsx"))("esbuild") as { build: (options: Record<string, unknown>) => Promise<{ metafile: { inputs: Record<string, unknown> } }> };
import type { IncomingMessage } from "node:http";
import { GET as askGET } from "@/app/api/intel/ask/[chainId]/[address]/route";
import { GET as dyorGET } from "@/app/api/intel/dyor/[chainId]/[address]/route";
import { handleAgentsRequest as sourceHandler } from "./agents/server";
import { parseReportRequest, ReportError, reportClaims, type HostedDyorReport } from "@/lib/intel/report-contract";
import { buildHostedDyorReport } from "@/lib/agents/live/dyor/report";
import { buildAskContext, composeAskDraft } from "@/lib/intel/ask";
import { callAgentsApi } from "@/lib/agents/live/api-client";

const host = "pairfi-git-ask-repair-me-deb8.vercel.app";
const token = "fixture-agents-bearer-never-public-123456";
const nativeToken = "fixture-native-bearer-never-public-123456";
const discoveryToken = "fixture-discovery-bearer-never-public-123456";
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const asset = address(1), quote = address(2), pair = id(100), v2 = address(100), v3 = address(300), v4 = id(101);
const RealDate = Date;
const nowMs = Math.floor(RealDate.now() / 3600_000) * 3600_000 + 60_000;
const iso = (offset = 0) => new RealDate(nowMs + offset).toISOString();
const originalFetch = globalThis.fetch, savedEnv = { ...process.env };
const logs: string[] = [], calls: Array<{ url: URL; headers: Headers; init?: RequestInit }> = [];
let sourceMode = "ok", agentsMode = "ok", passed = 0, dbAttempts = 0;
let handleAgentsRequest = sourceHandler;
const json = (value: unknown, status = 200) => Response.json(value, { status });
function nativeRow(pool = pair) {
  return { pairId: sourceMode === "wrong-pool" ? id(999) : pool, base: { address: asset, symbol: "NATIVE", name: "Native" }, quote: { address: quote, symbol: "QUOTE" }, priceQuote: "2", priceUsd: "4", liquidityUsd: sourceMode === "null-metrics" ? null : "1000", volume24hUsd: sourceMode === "null-metrics" ? null : "200", tradeCount: 300, buyCount: 200, sellCount: 100, createdAt: iso(-86400_000), lastTradeAt: sourceMode === "stale" ? iso(-86400_000) : iso(-30_000), status: "ACTIVE_CURVE", isPrimary: true, creator: address(3), txHash: id(3) };
}
function discoveryRow(pool = v2, venue = "uniswap-v2") {
  return { chainId: sourceMode === "wrong-chain" ? 46630 : 4663, venueId: venue, marketKey: `4663:${venue}:${pool}`, poolId: pool, poolAddress: venue === "uniswap-v2" || venue === "uniswap-v3" ? pool : address(700), base: { address: asset, normalizedAddress: asset, symbol: "DISCOVERY", chainId: 4663 }, quote: { address: quote, symbol: "QUOTE", chainId: 4663 }, priceQuote: "3", priceUsd: "6", liquidityUsd: venue === "uniswap-v3" ? "150000000" : "2000", volume24hUsd: "400", volume24hQuote: "200", tradeCount: 500, trades24h: 5, buys24h: 3, sells24h: 2, metricsCoverage: "complete", metricsAsOf: sourceMode === "stale" ? iso(-86400_000) : iso(-30_000), lastSwapAt: sourceMode === "stale" ? iso(-86400_000) : iso(-30_000), createdAt: iso(-86400_000) };
}
function candles(interval: string) {
  if (["unknown-history", "stale", "null-metrics"].includes(sourceMode)) return [];
  const step = interval === "5m" ? 300_000 : 3600_000, count = interval === "5m" ? 61 : 121;
  const end = Math.floor(nowMs / step) * step;
  return Array.from({ length: count }, (_, i) => ({ t: new RealDate(end - (count - i) * step).toISOString(), o: "1", c: "2", oUsd: "2", cUsd: "4", v: "10", volumeQuote: "5", n: 2, buyCount: 1, sellCount: 1, liq: "1000" }));
}
async function fixtureFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  calls.push({ url, headers, init });
  assert.equal(init?.cache, "no-store"); assert.equal(init?.redirect, "error"); assert.ok(init?.signal);
  if (url.host === "agents.fixture.invalid") {
    assert.equal(headers.get("authorization"), `Bearer ${token}`);
    assert.equal(headers.get("x-pairfi-agent-owner"), null);
    assert.equal(headers.get("x-owner-id"), null); assert.equal(headers.get("origin"), null);
    assert.equal(url.searchParams.has("q"), false); assert.equal(url.searchParams.has("ownerId"), false);
    if (agentsMode === "unavailable") return json({ error: `postgresql://secret Bearer ${token}` }, 503);
    if (agentsMode === "timeout") return new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(new Error("timeout")), { once: true }));
    if (agentsMode === "body-timeout") return new Response(new ReadableStream({ start() {} }));
    if (agentsMode === "oversized") return new Response("x".repeat(2_000_001));
    if (agentsMode === "redirect") throw new TypeError("redirect forbidden");
    if (agentsMode === "malformed") return new Response("not json");
    if (agentsMode === "legacy") return json({ chainId: 46630, marketSummary: { marketCount: 1 } });
    const result = await handleAgentsRequest({ method: "GET", url: url.pathname + url.search, headers: Object.fromEntries(headers) } as IncomingMessage, undefined);
    if (result.status === 200) {
      const report = result.body as HostedDyorReport;
      if (agentsMode === "broken-ids") report.tokenIdentity.claims[0].evidenceIds = ["missing-id"];
      if (agentsMode === "duplicate-ids") report.evidence.push(report.evidence[0]);
      if (agentsMode === "mismatched") report.chainId = 4663;
      if (agentsMode === "wrong-window") report.effectiveWindow.start = report.effectiveWindow.end;
      if (agentsMode === "contradiction") report.contradictions.push("Snapshot and history disagree; cause unknown.");
      if (agentsMode === "secret") report.limitations.push(token);
      if (agentsMode === "private") (report as unknown as Record<string, unknown>).ownerId = "forged-owner";
      if (agentsMode === "weak") for (const claim of reportClaims(report)) { claim.evidenceQuality = "low"; claim.qualityReasons = ["Incomplete sample"]; }
    }
    return json(result.body, result.status);
  }
  if (url.host === "native.fixture.invalid") {
    assert.equal(headers.get("authorization"), `Bearer ${nativeToken}`);
    if (sourceMode === "native-off") return json({ error: "unavailable" }, 503);
    if (sourceMode === "absent") return json({ error: "not_found" }, 404);
    if (sourceMode === "malformed-source") return new Response("not json");
    const meta = { chainId: sourceMode === "wrong-chain" ? 4663 : 46630, generatedAt: iso() };
    if (url.pathname === "/api/markets") return json({ meta, markets: [nativeRow(), nativeRow(id(200))] });
    if (url.pathname.startsWith("/api/markets/")) return json({ meta, market: nativeRow(url.pathname.split("/").at(-1)) });
    if (url.pathname.endsWith("/holders")) return sourceMode === "partial" ? json({}, 503) : json({ meta, available: true, totalSupply: "10000", holders: [{ wallet: address(9), balance: "100" }] });
    if (url.pathname.endsWith("/chart")) return sourceMode === "partial" ? json({}, 503) : json({ meta, history: "complete", candles: candles(url.searchParams.get("bucket")!) });
    if (url.pathname.endsWith("/trades")) return json({ meta, trades: sourceMode === "trade-sample" ? [{ id: "sample-trade", pairId: pair, wallet: address(9), side: "BUY", txHash: id(900), blockNumber: "12345", logIndex: 1, timestamp: iso(-360_000) }] : [] });
  }
  if (url.host === "discovery.fixture.invalid") {
    assert.equal(headers.get("authorization"), `Bearer ${discoveryToken}`);
    if (sourceMode === "discovery-off") return json({}, 503);
    if (sourceMode === "absent") return json({}, 404);
    if (url.pathname === "/status") return json({ chainId: 4663, checkpoints: [{ venueId: "uniswap-v2", lastBlock: "10000", updatedAt: iso(-30_000) }] });
    if (url.pathname.startsWith("/assets/")) return json({ asset: { chainId: 4663, address: asset }, markets: [discoveryRow(), discoveryRow(address(200))], marketCount: 2, truncated: false });
    if (url.pathname.endsWith("/candles")) return sourceMode === "partial" ? json({}, 503) : json({ interval: url.searchParams.get("interval"), history: "partial-indexed", candles: candles(url.searchParams.get("interval")!) });
    if (url.pathname.endsWith("/swaps")) return json({ swaps: [], nextCursor: null });
    const parts = url.pathname.split("/");
    if (parts[1] === "markets") return json({ market: discoveryRow(parts[4], parts[3]) });
  }
  // Existing external provider endpoints only; no credentials from our services may accompany them.
  assert.equal(headers.get("authorization"), null);
  if (url.pathname.includes("/coins/")) return json({ id: "fixture-coin", name: "Fixture", links: {} });
  if (url.pathname.includes("/api/v2/")) return json({}, 404);
  throw new Error(`Unexpected fixture request: ${url.host}${url.pathname}`);
}
async function request(chain = 46630, query = "q=overview", tokenAddress = asset, dyor = false) {
  const url = `https://${host}/api/intel/${dyor ? "dyor" : "ask"}/${chain}/${tokenAddress}?${dyor ? "format=ask-v1&" : ""}${query}`;
  const response = await (dyor ? dyorGET : askGET)(new Request(url, { headers: { authorization: "Bearer browser-forged", "x-pairfi-agent-owner": "usr_forged", "x-owner-id": "forged-owner", wallet: address(55) } }), { params: Promise.resolve({ chainId: String(chain), address: tokenAddress }) });
  assert.equal(response.headers.get("cache-control"), "no-store");
  const serialized = await response.text();
  for (const secret of [token, nativeToken, discoveryToken, "browser-forged", "forged-owner", "postgresql://"]) assert.ok(!serialized.includes(secret), `response leaked ${secret}`);
  return { status: response.status, body: JSON.parse(serialized) };
}
const nativeQuery = (q = "overview") => `q=${encodeURIComponent(q)}&external=0&venue=pairfi-native&poolId=${pair}`;
const discoveryQuery = (q = "overview", pool = v2, venue = "uniswap-v2") => `q=${encodeURIComponent(q)}&external=0&venue=${venue}&poolId=${pool}`;
async function test(name: string, fn: () => Promise<void>) {
  sourceMode = "ok"; agentsMode = "ok"; calls.length = 0;
  await fn(); passed++; logs.push(`PASS ${name}`); console.log(`PASS ${name}`);
}
async function main() {
  if (process.env.AGENTS_TEST_ARTIFACT) handleAgentsRequest = (await import(pathToFileURL(process.env.AGENTS_TEST_ARTIFACT + "/server.mjs").href)).handleAgentsRequest;
  // The fixed clock keeps closed-window fixtures reproducible, while real AbortSignal deadlines still run.
  globalThis.Date = class extends RealDate { constructor(value?: string | number) { super(value ?? nowMs); } static now() { return nowMs; } } as DateConstructor;
  for (const name of Object.keys(process.env)) if (name.includes("DATABASE_URL")) delete process.env[name];
  process.env.VERCEL = "1";
  process.env.PAIRFI_AGENTS_API_URL = "https://agents.fixture.invalid"; process.env.PAIRFI_AGENTS_API_TOKEN = token;
  process.env.PAIRFI_AGENTS_ALLOWED_HOSTS = host; // exact-host allowlist (no team-wide pattern)
  process.env.PAIRFI_NATIVE_API_URL = "https://native.fixture.invalid"; process.env.PAIRFI_NATIVE_API_TOKEN = nativeToken;
  process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.fixture.invalid"; process.env.PAIRFI_DISCOVERY_API_TOKEN = discoveryToken;
  globalThis.fetch = fixtureFetch as typeof fetch;
  const dbGlobal = globalThis as typeof globalThis & { prisma?: unknown };
  const previousPrisma = dbGlobal.prisma;
  dbGlobal.prisma = new Proxy({}, { get() { dbAttempts++; throw new Error("DB access forbidden in fixture"); } });
  try {
    await test("Native only, DB URLs absent", async () => {
      delete process.env.PAIRFI_DISCOVERY_API_URL;
      const result = await request(46630, nativeQuery()); assert.equal(result.status, 200); assert.equal(result.body.context.reportMetadata.scope.marketKey, `46630:pairfi-native:${pair}`);
      assert.ok(calls.every(c => c.url.host !== "discovery.fixture.invalid")); process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.fixture.invalid";
      for (const name of ["DATABASE_URL", "AGENTS_DATABASE_URL", "TRANSFER_DATABASE_URL"]) assert.equal(process.env[name], undefined);
    });
    await test("Discovery only", async () => {
      delete process.env.PAIRFI_NATIVE_API_URL;
      const result = await request(4663, discoveryQuery()); assert.equal(result.status, 200); assert.ok(calls.every(c => c.url.host !== "native.fixture.invalid")); process.env.PAIRFI_NATIVE_API_URL = "https://native.fixture.invalid";
    });
    await test("Both available; same address remains chain-distinct", async () => {
      const a = await request(46630, nativeQuery()), b = await request(4663, discoveryQuery()); assert.equal(a.status, 200); assert.equal(b.status, 200);
      assert.notDeepEqual(a.body.context.evidence.map((e: { id: string }) => e.id), b.body.context.evidence.map((e: { id: string }) => e.id));
      assert.equal(a.body.context.chainId, 46630); assert.equal(b.body.context.chainId, 4663);
    });
    await test("Partial optional source failure", async () => { sourceMode = "partial"; const r = await request(46630, nativeQuery(), asset, true); assert.equal(r.status, 200); assert.equal(r.body.status, "partial"); assert.equal(r.body.marketActivity.swapCount, null); assert.ok(r.body.sources.some((s: { status: string }) => s.status === "unavailable")); });
    await test("Wrong backend chain", async () => { sourceMode = "wrong-chain"; assert.equal((await request(46630, nativeQuery())).status, 502); assert.equal((await request(4663, discoveryQuery())).status, 502); });
    await test("Wrong venue, pool shape, selector agreement and returned pool", async () => {
      assert.equal((await request(46630, discoveryQuery())).status, 422);
      assert.equal((await request(4663, discoveryQuery("overview", v2, "uniswap-v4"))).status, 400);
      assert.equal((await request(46630, `${nativeQuery()}&marketKey=46630:pairfi-native:${id(999)}`)).status, 400);
      assert.equal((await request(46630, nativeQuery(), address(800))).status, 400);
      sourceMode = "wrong-pool"; assert.equal((await request(46630, nativeQuery())).status, 502);
    });
    await test("Quote-side asset cannot inherit base prices or holders", async () => {
      const r = await request(46630, nativeQuery(), quote, true); assert.equal(r.status, 200); assert.equal(r.body.scope.assetSide, "quote");
      assert.ok(r.body.metrics.filter((m: { name: string }) => ["current.priceUsd", "current.priceQuote"].includes(m.name)).every((m: { metric: { value: unknown } }) => m.metric.value === null));
      assert.ok(calls.every(c => !c.url.pathname.endsWith("/holders")));
    });
    await test("Unsupported chain, invalid input and explicit window", async () => {
      assert.equal((await request(1, nativeQuery())).status, 422); assert.equal((await request(46630, nativeQuery(), "bad")).status, 400);
      for (const suffix of ["&window=typo", "&window=", "&window=1h&window=6h"]) assert.equal((await request(46630, nativeQuery() + suffix)).status, 400);
      assert.equal((await request(46630, "q=" + "a".repeat(1001))).status, 400); assert.equal((await request(46630, "q=")).status, 400);
    });
    await test("Ambiguous asset-level market question", async () => { const r = await request(46630, "q=liquidity&external=0"); assert.equal(r.status, 409); const d = await request(46630, "external=0", asset, true); assert.equal(d.status, 200); assert.equal(d.body.scope.kind, "asset"); assert.equal(d.body.scope.truncated, true); });
    await test("Unavailable DYOR and applicable source", async () => {
      agentsMode = "unavailable"; assert.equal((await request(46630, nativeQuery())).status, 503); assert.equal((await request(46630, nativeQuery(), asset, true)).status, 503);
      agentsMode = "ok"; sourceMode = "native-off"; assert.equal((await request(46630, nativeQuery())).status, 503);
      sourceMode = "discovery-off"; assert.equal((await request(4663, discoveryQuery())).status, 503);
      delete process.env.PAIRFI_AGENTS_API_URL; assert.equal((await request(46630, nativeQuery())).status, 503); process.env.PAIRFI_AGENTS_API_URL = "https://agents.fixture.invalid";
    });
    await test("Legacy incompatible hosted report", async () => { agentsMode = "legacy"; assert.equal((await request(46630, nativeQuery())).status, 502); });
    await test("Unknown history cannot manufacture activity or changes", async () => { sourceMode = "unknown-history"; const r = await request(46630, nativeQuery(), asset, true); assert.equal(r.status, 200); assert.equal(r.body.marketActivity.swapCount, null); assert.equal((await request(46630, nativeQuery("what changed"))).status, 503); });
    await test("Stale timestamps retained; current claims suppressed", async () => { sourceMode = "stale"; const d = await request(46630, nativeQuery(), asset, true); assert.equal(d.status, 200); assert.ok(d.body.evidence.some((e: { timestamp: string }) => e.timestamp === iso(-86400_000))); assert.equal((await request(46630, nativeQuery("liquidity"))).status, 503); });
    await test("Exact authoritative lookup beyond catalog cap and 404", async () => { const r = await request(46630, nativeQuery().replace(pair, id(9876))); assert.equal(r.status, 200); assert.ok(calls.every(c => c.url.pathname !== "/api/markets")); sourceMode = "absent"; assert.equal((await request(46630, nativeQuery())).status, 404); assert.equal((await request(4663, discoveryQuery())).status, 404); });
    await test("V4 uses exact bytes32 pool identity", async () => { const r = await request(4663, discoveryQuery("overview", v4, "uniswap-v4")); assert.equal(r.status, 200); assert.equal(r.body.context.reportMetadata.scope.poolId, v4); assert.notEqual(r.body.context.reportMetadata.scope.poolId, address(700)); });
    await test("V3 uses a 20-byte pool and does not cite concentrated liquidity as USD", async () => {
      const parsed = parseReportRequest("4663", asset, new URLSearchParams({ venue: "uniswap-v3", poolId: v3, marketKey: `4663:uniswap-v3:${v3}` }));
      assert.equal(parsed.venue, "uniswap-v3");
      assert.equal(parsed.poolId, v3);
      assert.equal(parsed.marketKey, `4663:uniswap-v3:${v3}`);
      assert.doesNotMatch(parsed.marketKey, /poolManager/);
      for (const [venue, pool] of [["uniswap-v3", v4], ["uniswap-v4", v2], ["uniswap-v2", v4]] as const) {
        assert.throws(() => parseReportRequest("4663", asset, new URLSearchParams({ venue, poolId: pool })), (error: unknown) => error instanceof ReportError && error.code === "INVALID_IDENTITY");
      }
      assert.throws(() => parseReportRequest("4663", asset, new URLSearchParams({ marketKey: `4663:uniswap-v3:${v3}:poolManager` })), (error: unknown) => error instanceof ReportError && error.code === "INVALID_IDENTITY");
      assert.throws(() => parseReportRequest("4663", asset, new URLSearchParams({ marketKey: "4663:uniswap-v3:poolManager" })), (error: unknown) => error instanceof ReportError && error.code === "INVALID_IDENTITY");
      const r = await request(4663, discoveryQuery("overview", v3, "uniswap-v3"), asset, true);
      assert.equal(r.status, 200);
      assert.equal(r.body.scope.venue, "uniswap-v3");
      assert.equal(r.body.scope.poolId, v3);
      assert.equal(r.body.scope.marketKey, `4663:uniswap-v3:${v3}`);
      assert.equal(r.body.scope.contributingMarkets[0].venue, "uniswap-v3");
      const liquidity = r.body.metrics.find((m: { name: string }) => m.name === "current.liquidityUsd");
      assert.equal(liquidity.metric.value, null);
      assert.equal(liquidity.metric.availability, "unavailable");
      assert.equal(r.body.liquidityActivity.claims.length, 0);
      assert.ok(r.body.metrics.some((m: { name: string; metric: { value: string | null } }) => m.name === "current.priceUsd" && m.metric.value !== null));
      assert.ok(r.body.metrics.some((m: { name: string; metric: { value: string | null } }) => (m.name === "window.volumeQuote" || m.name === "window.transactions") && m.metric.value !== null));
      const serialized = JSON.stringify(r.body);
      assert.equal(serialized.includes("150000000"), false);
      assert.equal(serialized.includes("ROBINHOOD_V2"), false);
      assert.equal(serialized.includes("ROBINHOOD_V4"), false);
      assert.equal(serialized.includes("poolManager"), false);
    });
    await test("Broken, duplicate and mismatched evidence contracts", async () => { for (const mode of ["broken-ids", "duplicate-ids", "mismatched", "wrong-window"]) { agentsMode = mode; assert.equal((await request(46630, nativeQuery())).status, 502); } });
    await test("external=0 and existing provider scope", async () => {
      assert.equal((await request(4663, discoveryQuery())).status, 200); assert.ok(calls.every(c => /fixture\.invalid$/.test(c.url.host)));
      calls.length = 0; const r = await request(4663, discoveryQuery("external sources").replace("external=0", "external=1"), asset, true); assert.equal(r.status, 200); assert.ok(calls.some(c => !/fixture\.invalid$/.test(c.url.host)));
    });
    await test("Cache isolation across chain, pool, window and external mode; stable IDs", async () => {
      const a = await request(46630, nativeQuery(), asset, true), b = await request(46630, nativeQuery(), asset, true);
      assert.deepEqual(a.body.evidence.map((e: { id: string }) => e.id), b.body.evidence.map((e: { id: string }) => e.id));
      await request(46630, nativeQuery().replace(pair, id(555)) + "&window=6h"); await request(4663, discoveryQuery().replace("external=0", "external=1") + "&window=1h");
      const paths = calls.filter(c => c.url.host === "agents.fixture.invalid").map(c => c.url.href); assert.equal(new Set(paths).size, 3); assert.equal(paths.length, 4);
    });
    await test("Forged owner and wallet ignored; private payload rejected", async () => {
      const r = await request(46630, nativeQuery() + "&ownerId=forged-owner&wallet=" + address(55)); assert.equal(r.status, 200);
      agentsMode = "private"; assert.equal((await request(46630, nativeQuery())).status, 502);
    });
    await test("Weak evidence stays low quality regardless of ID count", async () => { agentsMode = "weak"; const r = await request(46630, nativeQuery()); assert.equal(r.status, 200); assert.ok(r.body.draft.observations.every((o: { evidenceQuality: string }) => o.evidenceQuality === "low")); });
    await test("No supported intent returns EVIDENCE_UNAVAILABLE", async () => { const r = await request(46630, nativeQuery("who is accumulating")); assert.equal(r.status, 503); assert.equal(r.body.code, "EVIDENCE_UNAVAILABLE"); });
    await test("Timeout, redirect, malformed JSON and unavailable transport", async () => {
      agentsMode = "timeout";
      // Exercise the same deadline implementation at a short duration, then the full route deadline.
      const timer = setTimeout(() => undefined, 50);
      assert.equal((await callAgentsApi({ method: "GET", path: `/api/intel/dyor/46630/${asset}`, previewHost: host, timeoutMs: 10 })).status, 503); clearTimeout(timer);
      agentsMode = "redirect"; assert.equal((await request(46630, nativeQuery())).status, 503);
      agentsMode = "malformed"; assert.equal((await request(46630, nativeQuery())).status, 502);
      agentsMode = "ok"; sourceMode = "malformed-source"; assert.equal((await request(46630, nativeQuery())).status, 502);
    });
    await test("Service bearer authentication and public research boundary", async () => {
      assert.equal((await handleAgentsRequest({ method: "GET", url: `/api/intel/dyor/46630/${asset}`, headers: {} } as IncomingMessage, undefined)).status, 401);
      assert.equal((await handleAgentsRequest({ method: "GET", url: `/api/intel/dyor/46630/${asset}`, headers: { authorization: `Bearer ${token}`, origin: "https://browser.invalid", "x-pairfi-preview-host": host } } as unknown as IncomingMessage, undefined)).status, 403);
    });
    await test("Complete window comparisons and contradictions survive composition", async () => {
      const r = await request(46630, nativeQuery("what changed") + "&window=1h"); assert.equal(r.status, 200); assert.ok(r.body.context.facts.length > 0);
      assert.ok(r.body.context.evidence.every((e: { id: string; timestamp: string }) => e.id.startsWith("ev_") && e.timestamp));
      agentsMode = "contradiction"; const c = await request(46630, nativeQuery()); assert.equal(c.status, 200); assert.ok(c.body.context.unknowns.includes("Snapshot and history disagree; cause unknown."));
    });
    await test("Missing metrics stay null and Discovery quote side remains distinct", async () => {
      sourceMode = "null-metrics"; const r = await request(46630, nativeQuery(), asset, true); assert.equal(r.status, 200);
      assert.equal(r.body.metrics.find((m: { name: string }) => m.name === "current.liquidityUsd").metric.value, null);
      sourceMode = "ok"; const q = await request(4663, discoveryQuery(), quote, true); assert.equal(q.status, 200); assert.equal(q.body.scope.assetSide, "quote");
    });
    await test("Response size and response-body deadline are bounded", async () => {
      agentsMode = "oversized"; assert.equal((await request(46630, nativeQuery())).status, 502);
      agentsMode = "body-timeout"; assert.equal((await callAgentsApi({ method: "GET", path: `/api/intel/dyor/46630/${asset}`, previewHost: host, timeoutMs: 10 })).status, 503);
    });
    await test("Partial swap evidence preserves transaction, block, time and quote direction", async () => {
      sourceMode = "trade-sample";
      const r = await request(46630, nativeQuery("who is buying") + "&window=1h"); assert.equal(r.status, 200);
      assert.ok(r.body.context.evidence.some((e: { txHash: string; blockNumber: string; timestamp: string }) => e.txHash === id(900) && e.blockNumber === "12345" && e.timestamp === iso(-360_000)));
      assert.ok(r.body.draft.observations.every((o: { evidenceQuality: string }) => o.evidenceQuality === "low"));
      const q = await request(46630, nativeQuery("who is selling") + "&window=1h", quote); assert.equal(q.status, 200); assert.match(q.body.draft.summary, /sell-side/);
    });
    await test("Secret scan and no DB attempts", async () => { agentsMode = "secret"; assert.equal((await request(46630, nativeQuery())).status, 502); assert.equal(dbAttempts, 0); for (const secret of [token, nativeToken, discoveryToken]) assert.ok(!logs.join("\n").includes(secret)); });
    await test("STATIC hosted route import graph and DB guards", async () => {
      for (const route of ["ask", "dyor"]) {
        const output = await build({ entryPoints: [`app/api/intel/${route}/[chainId]/[address]/route.ts`], bundle: true, write: false, metafile: true, platform: "node", packages: "external", logLevel: "silent" });
        const modules = Object.keys(output.metafile!.inputs);
        assert.ok(modules.length > 5);
        assert.ok(modules.every(path => !/lib\/(db\.|generated\/prisma|intel\/(loader|transfers)|agents\/db)|queries-local/.test(path)), modules.join("\n"));
        for (const path of modules) assert.doesNotMatch(readFileSync(path, "utf8"), /(?:from|import\()\s*["'](?:pg|@prisma)|process\.env\.(?:DATABASE_URL|AGENTS_DATABASE_URL|TRANSFER_DATABASE_URL)/);
        console.log(`STATIC ${route}: ${modules.length} reachable local modules; no database imports`);
      }
      assert.match(readFileSync("lib/db.ts", "utf8"), /VERCEL/); assert.match(readFileSync("lib/agents/db.ts", "utf8"), /VERCEL/);
    });
    // Exercise pure composition and the exported backend API with normalized selectors too.
    const direct = await buildHostedDyorReport(parseReportRequest("46630", asset, new URLSearchParams(nativeQuery())), host);
    assert.equal(composeAskDraft(buildAskContext({ report: direct, question: "overview" })).observations.length > 0, true);
    console.log(`${passed} checks passed; FIXTURE and STATIC / CODE REVIEW only. DB attempts: ${dbAttempts}.`);
  } finally { dbGlobal.prisma = previousPrisma; }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { globalThis.fetch = originalFetch; globalThis.Date = RealDate; for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key]; Object.assign(process.env, savedEnv); });
