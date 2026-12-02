/** Offline fixtures; optionally exercise the actual AWS bundle via AGENTS_TEST_ARTIFACT. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { IncomingMessage } from "node:http";
import { handleAgentsRequest as sourceHandler } from "./agents/server";
import { GET } from "@/app/api/intel/dyor/[chainId]/[address]/route";
import { legacyDyorSchema } from "@/lib/intel/legacy-dyor-contract";
import { parseReportRequest, validateHostedDyorReport } from "@/lib/intel/report-contract";

const golden = JSON.parse(readFileSync(new URL("./fixtures/agents-compat/legacy-e602f70.json", import.meta.url), "utf8"));
const asset: string = golden.input.baseToken, quote: string = golden.input.quoteAsset, pair: string = golden.input.pairId;
const v2 = "0x" + "64".padStart(40, "0"), v4 = "0x" + "65".padStart(64, "0");
const host = "pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app";
const bearer = "fixture-compatibility-service-bearer-123456";
const savedEnv = { ...process.env }, originalFetch = globalThis.fetch;
const calls: URL[] = [], results: string[] = [];
let mode = "ok", upstreamMode = "ok", handler = sourceHandler;
const meta = () => ({ chainId: mode === "wrong-chain" ? 4663 : 46630 });
const nativeRow = () => ({ pairId: pair, base: { address: asset, symbol: "NATIVE" }, quote: { address: quote, symbol: "QUOTE" },
  priceQuote: "2", priceUsd: "4", liquidityUsd: "1000", volume24hUsd: mode === "null" ? null : "200",
  tradeCount: mode === "null" ? null : 300, buyCount: mode === "null" ? null : 200, sellCount: mode === "null" ? null : 100,
  createdAt: golden.input.createdAt, lastTradeAt: golden.input.lastTradeAt, status: "ACTIVE_CURVE", isPrimary: true });
const discoveryRow = (pool: string, venue: string) => ({ chainId: mode === "wrong-chain" ? 46630 : 4663, venueId: venue, poolId: pool,
  marketKey: `4663:${venue}:${pool}`, poolAddress: venue === "uniswap-v2" ? pool : null,
  base: { chainId: 4663, address: asset, symbol: "DISCOVERY" }, quote: { chainId: 4663, address: quote, symbol: "QUOTE" },
  priceQuote: "3", priceUsd: "6", liquidityUsd: "2000", volume24hUsd: "400", volume24hQuote: "200",
  tradeCount: 500, trades24h: 5, buys24h: 3, sells24h: 2, metricsCoverage: mode === "partial" ? "incomplete" : "complete",
  metricsAsOf: golden.input.lastTradeAt, lastSwapAt: golden.input.lastTradeAt, createdAt: golden.input.createdAt });
const headers = { authorization: `Bearer ${bearer}`, "x-pairfi-preview-host": host };
async function direct(chain = 46630, query = "", token = asset) {
  return handler({ method: "GET", url: `/api/intel/dyor/${chain}/${token}?${query}`, headers } as unknown as IncomingMessage, undefined);
}
async function web(query = "", chain = 46630) {
  const response = await GET(new Request(`https://${host}/api/intel/dyor/${chain}/${asset}?${query}`, {
    headers: { authorization: "Bearer forged-browser", "x-pairfi-agent-owner": "usr_forged" },
  }), { params: Promise.resolve({ chainId: String(chain), address: asset }) });
  assert.equal(response.headers.get("cache-control"), "no-store");
  return { status: response.status, body: await response.json() };
}
async function fixtureFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input)); calls.push(url);
  assert.equal(init?.cache, "no-store"); assert.equal(init?.redirect, "error");
  const h = new Headers(init?.headers);
  assert.equal(h.get("x-pairfi-agent-owner"), null);
  assert.equal(h.get("origin"), null);
  if (url.hostname === "agents.compat.invalid") {
    assert.equal(h.get("authorization"), `Bearer ${bearer}`);
    if (upstreamMode === "secret") return Response.json({ ...golden.report, tokenIdentity: { ...golden.report.tokenIdentity, symbol: bearer } });
    if (upstreamMode === "private") return Response.json({ ...golden.report, ownerId: "usr_private" });
    if (upstreamMode === "wrong-format") return Response.json({ ...golden.report, schemaVersion: "ask-v1" });
    const result = await handler({ method: "GET", url: url.pathname + url.search, headers: Object.fromEntries(h) } as IncomingMessage, undefined);
    return Response.json(result.body, { status: result.status });
  }
  if (mode === "failure") return Response.json({}, { status: 503 });
  if (mode === "malformed") return Response.json({ unexpected: true });
  if (url.hostname === "native.compat.invalid") {
    if (url.pathname === "/api/markets") return Response.json({ meta: meta(), markets: mode === "empty" ? [] : mode === "mixed-null" ? [nativeRow(), { ...nativeRow(), pairId: v4, tradeCount: null, buyCount: null, sellCount: null, volume24hUsd: null }] : [nativeRow()] });
    if (url.pathname.startsWith("/api/markets/")) return mode === "absent" ? Response.json({}, { status: 404 }) : Response.json({ meta: meta(), market: nativeRow() });
    if (url.pathname.endsWith("/chart")) return Response.json({ meta: meta(), history: "unknown", candles: [] });
    if (url.pathname.endsWith("/trades")) return Response.json({ meta: meta(), trades: [] });
    if (url.pathname.endsWith("/holders")) return Response.json({ meta: meta(), available: false, totalSupply: "0", holders: [] });
  }
  if (url.hostname === "discovery.compat.invalid") {
    if (url.pathname === "/status") return Response.json({ chainId: 4663, checkpoints: [] });
    if (url.pathname.startsWith("/assets/")) return Response.json({ asset: { chainId: 4663, address: asset }, markets: [discoveryRow(v2, "uniswap-v2")], marketCount: 1, truncated: false });
    if (url.pathname.endsWith("/candles")) return Response.json({ interval: url.searchParams.get("interval"), history: "partial-indexed", candles: [] });
    if (url.pathname.endsWith("/swaps")) return Response.json({ swaps: [], nextCursor: null });
    const parts = url.pathname.split("/");
    if (parts[1] === "markets") return Response.json({ market: discoveryRow(parts[4], parts[3]) });
  }
  throw new Error("Unexpected source request");
}
async function test(name: string, fn: () => Promise<void>) {
  mode = "ok"; upstreamMode = "ok"; calls.length = 0; await fn(); results.push(name); console.log(`PASS ${name}`);
}
async function main() {
  if (process.env.AGENTS_TEST_ARTIFACT) handler = (await import(pathToFileURL(process.env.AGENTS_TEST_ARTIFACT + "/server.mjs").href)).handleAgentsRequest;
  for (const key of Object.keys(process.env)) if (/DATABASE_URL|REDIS_URL/.test(key)) delete process.env[key];
  Object.assign(process.env, { VERCEL: "1", PAIRFI_AGENTS_API_URL: "https://agents.compat.invalid", PAIRFI_AGENTS_API_TOKEN: bearer,
    PAIRFI_NATIVE_API_URL: "https://native.compat.invalid", PAIRFI_NATIVE_API_TOKEN: "n".repeat(40),
    PAIRFI_DISCOVERY_API_URL: "https://discovery.compat.invalid", PAIRFI_DISCOVERY_API_TOKEN: "d".repeat(40),
    PAIRFI_AGENTS_ALLOWED_HOSTS: host }); // exact-host allowlist (no team-wide pattern)
  globalThis.fetch = fixtureFetch;
  try {
    await test("Native legacy actual accepted shape and numeric behavior", async () => {
      const r = await direct(); assert.equal(r.status, 200); const body = legacyDyorSchema.parse(r.body);
      assert.deepEqual(Object.keys(body).sort(), Object.keys(golden.report).sort());
      assert.deepEqual(JSON.parse(JSON.stringify(body.tokenIdentity)), golden.report.tokenIdentity);
      assert.deepEqual(JSON.parse(JSON.stringify(body.marketActivity)), golden.report.marketActivity);
      assert.deepEqual(body.dataAvailability, golden.report.dataAvailability);
      assert.equal(body.marketSummary.marketCount, 1); assert.equal(body.source, "pairfi-native");
    });
    await test("Default web caller and explicit legacy preserve summary", async () => {
      for (const query of ["", "format=legacy"]) { const r = await web(query); assert.equal(r.status, 200); legacyDyorSchema.parse(r.body); assert.equal(r.body.schemaVersion, undefined); }
      assert.ok(calls.filter(c => c.hostname === "agents.compat.invalid").every(c => c.searchParams.get("format") === "legacy"));
    });
    await test("Legacy Discovery uses only Discovery and reports 24h swaps", async () => {
      const r = await direct(4663); const body = legacyDyorSchema.parse(r.body); assert.equal(body.source, "pairfi-discovery"); assert.equal(body.marketActivity.swapCount, 5); assert.equal(body.marketActivity.tradeCount, null);
      assert.ok(calls.every(c => c.hostname === "discovery.compat.invalid"));
    });
    await test("Legacy exact Native/V2/V4 bypass catalogs", async () => {
      for (const [chain, venue, pool] of [[46630, "pairfi-native", pair], [4663, "uniswap-v2", v2], [4663, "uniswap-v4", v4]] as const) {
        const r = await direct(chain, `venue=${venue}&poolId=${pool}`); assert.equal(r.status, 200); assert.equal(legacyDyorSchema.parse(r.body).marketSummary.marketCount, 1);
      }
      assert.ok(calls.every(c => !c.pathname.startsWith("/assets/") && c.pathname !== "/api/markets"));
    });
    await test("Unsupported chain, invalid format and selector rejected before sources", async () => {
      assert.equal((await direct(1)).status, 422);
      for (const query of ["format=bogus", "format=legacy&format=ask-v1", "window=15m", `venue=uniswap-v4&poolId=${v2}`]) assert.ok([400, 422].includes((await direct(4663, query)).status));
      assert.equal(calls.length, 0);
    });
    await test("Missing evidence and failed source preserve legacy unavailable response", async () => {
      for (const value of ["empty", "failure", "null"]) { mode = value; const r = await web(); assert.equal(r.status, 200); assert.equal(r.body.marketActivity.availability, "unavailable"); assert.equal(r.body.marketActivity.tradeCount, null); assert.equal(r.body.marketActivity.volume24hUsd, null); }
    });
    await test("Missing operands do not become zero in aggregate", async () => { mode = "mixed-null"; const r = legacyDyorSchema.parse((await direct()).body); assert.equal(r.marketSummary.marketCount, 2); assert.equal(r.marketActivity.tradeCount, null); assert.equal(r.marketActivity.volume24hUsd, null); });
    await test("Quote-side legacy direction follows requested asset", async () => { const r = legacyDyorSchema.parse((await direct(46630, `venue=pairfi-native&poolId=${pair}`, quote)).body); assert.equal(r.tokenIdentity.symbol, "QUOTE"); assert.equal(r.marketActivity.buyCount, 100); assert.equal(r.marketActivity.sellCount, 200); });
    await test("Wrong-chain same-address and malformed sources fail closed", async () => {
      for (const value of ["wrong-chain", "malformed"]) { mode = value; for (const chain of [46630, 4663]) assert.equal((await direct(chain)).status, 502); }
      mode = "absent"; assert.equal((await direct(46630, `venue=pairfi-native&poolId=${pair}`)).status, 404);
    });
    await test("Partial Discovery counts remain unavailable", async () => { mode = "partial"; const r = legacyDyorSchema.parse((await direct(4663)).body); assert.equal(r.marketActivity.swapCount, null); assert.equal(r.marketActivity.volume24hUsd, null); });
    await test("Dual formats coexist in both request orders and concurrently", async () => {
      for (const chain of [46630, 4663]) for (const order of [["legacy", "ask-v1"], ["ask-v1", "legacy"]]) {
        const responses = await Promise.all(order.map(format => web(`format=${format}&external=0`, chain)));
        for (let i = 0; i < order.length; i++) { assert.equal(responses[i].status, 200); if (order[i] === "legacy") legacyDyorSchema.parse(responses[i].body); else validateHostedDyorReport(responses[i].body, parseReportRequest(String(chain), asset, new URLSearchParams({ external: "0" }))); }
      }
      mode = "failure"; const changed = await web(); assert.equal(changed.body.source, "unavailable", "No stale cached summary may survive source change");
    });
    await test("Packaged ask-v1 windows match UI exactly", async () => {
      for (const window of ["1h", "6h", "24h", "7d"]) { const r = await direct(46630, `format=ask-v1&external=0&window=${window}&venue=pairfi-native&poolId=${pair}`); assert.equal(r.status, 200); assert.equal((r.body as { requestedWindow: string }).requestedWindow, window); }
      assert.equal((await direct(46630, "format=ask-v1&window=15m")).status, 400);
    });
    await test("Public legacy response rejects private fields, wrong format and bearer", async () => { for (const value of ["secret", "private", "wrong-format"]) { upstreamMode = value; assert.equal((await web()).status, 502); } });
    console.log(`PASS ${results.length} legacy/dual-contract fixture groups; no database URLs or real network`);
  } finally { globalThis.fetch = originalFetch; for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, savedEnv); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
