/**
 * Deterministic Preview fixes A–E: index status, price provenance, Gainers/Losers fallback,
 * unsupported filters and native 46630 availability. Every fetch is a local fixture; no network,
 * database or paid call is made (unknown hosts fail the test).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/terminal/markets/route";
import { readBoardStatus } from "@/components/home/data-state";
import type { HomeMarketRow, HomeMarketsResult } from "@/lib/home/markets";
import { NATIVE_46630_UNAVAILABLE } from "@/lib/home/remote-markets";
import { TERMINAL_FILTER_HOSTED_REASON } from "@/lib/discovery/terminal-boards";
import { BOARD_PRICE_PROVENANCE_WARNING, FDV_SUPPRESSED_REASON, readPriceProvenance } from "@/lib/discovery/price-provenance";
import { buildTokenMetrics, type MarketInputRow } from "@/lib/terminal/token-metrics";
import { USDG_ADDRESS } from "@/lib/discovery/constants";
import { hostedTradingLocked, tradingPathLocked } from "@/lib/preview/hosted-trading-lock";
import { previewLockTrading } from "@/lib/data/mode";

const host = "pairfi-git-experiment-dexomo-monochrome-me-deb8.vercel.app";
const DISCOVERY = "discovery.fixture.invalid";
const DISCOVERY_TOKEN = "d".repeat(64);
const now = Date.now();
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
const DAY = 86_400_000;
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const src = (path: string) => readFileSync(path, "utf8");

function discoveryRow(n: number, overrides: Partial<HomeMarketRow> = {}): HomeMarketRow {
  return {
    id: `discovery:4663:uniswap-v2:${address(n)}`, source: "discovery", href: `/discovery/markets/4663/uniswap-v2/${address(n)}`,
    pair: `EXT${n}/USDG`, base: { address: address(n), symbol: `EXT${n}`, name: null }, quote: { address: address(900), symbol: "USDG", name: "USDG" },
    priceUsd: "1.25", priceQuote: "1.25", change24hPct: null, liquidityUsd: null, volume24hUsd: null, trades: 3, trades24h: null,
    metricsCoverage: "incomplete", metricsAsOf: iso(9 * DAY), createdAt: iso(20 * DAY), lastTradeAt: iso(9 * DAY),
    venueId: "uniswap-v2", venueLabel: "Uniswap V2", classification: "OTHER_SUPPORTED_DEX", chainId: 4663,
    chainLabel: "Robinhood Chain · 4663", native: false, tradingEnabled: false, ...overrides,
  } as HomeMarketRow;
}

type Checkpoint = { venueId: string; lastBlock: string; updatedAt: string };
let statusMode: "ok" | "http" | "throw" | "garbage" | "foreign" = "ok";
let checkpoints: Checkpoint[] = [];
let homeRows: HomeMarketRow[] = [];
let homeOverride: ((body: Record<string, unknown>) => unknown) | null = null;
let calls: { host: string; path: string; method: string }[] = [];

function historical(): Checkpoint[] {
  return [
    { venueId: "uniswap-v4", lastBlock: "121787235", updatedAt: iso(9 * DAY + 120_000) },
    { venueId: "uniswap-v2", lastBlock: "122046236", updatedAt: iso(9 * DAY) },
    { venueId: "chain-head", lastBlock: "122049283", updatedAt: iso(9 * DAY - 60_000) },
  ];
}

const env = { ...process.env };
const originalFetch = globalThis.fetch;
let passed = 0;
async function test(name: string, fn: () => unknown | Promise<unknown>) {
  statusMode = "ok"; checkpoints = historical(); homeRows = [discoveryRow(1), discoveryRow(2)]; homeOverride = null; calls = [];
  process.env.PAIRFI_DISCOVERY_API_URL = `https://${DISCOVERY}`;
  process.env.PAIRFI_DISCOVERY_API_TOKEN = DISCOVERY_TOKEN;
  delete process.env.PAIRFI_NATIVE_API_URL; delete process.env.PAIRFI_NATIVE_API_TOKEN;
  await fn(); passed++; console.log(`PASS ${name}`);
}
type VenueStatus = { lastBlock: string | null; updatedAt: string | null; freshness: string };
type RouteBody = HomeMarketsResult & {
  chainId: number | null;
  warning?: string;
  indexer: { connection: string; source: string; readOnly: boolean; tradingEnabled: boolean; venues: Record<string, VenueStatus> };
  meta: { freshness: string; coverage: string; asOf: string | null; warnings: string[] };
};
async function request(query = ""): Promise<RouteBody> {
  const response = await GET(new NextRequest(`https://${host}/api/terminal/markets${query}`));
  assert.equal(response.status, 200);
  const body = await response.json() as RouteBody;
  assert.ok(!JSON.stringify(body).includes(DISCOVERY_TOKEN), "bearer never reaches the response");
  return body;
}
const statusCalls = () => calls.filter((call) => call.path === "/status");
const homeCalls = () => calls.filter((call) => call.path === "/home");
const warningsOf = (body: RouteBody) => body.meta.warnings;

function market(provenance: unknown): MarketInputRow {
  return {
    venueId: "uniswap-v2", createdAt: iso(20 * DAY), createdBlock: "100", lastSwapAt: iso(60_000),
    priceQuote: "0.5", priceUsd: "0.5", liquidityUsd: "1000", volume24hUsd: null, tradeCount: 5, trades24h: null,
    buys24h: null, sells24h: null, metricsCoverage: "incomplete",
    base: { address: address(7), symbol: "TKN", decimals: 18, totalSupply: "1000000000000000000000000" },
    quote: { address: USDG_ADDRESS, symbol: "USDG" },
    ...(provenance === undefined ? {} : { priceProvenance: provenance as MarketInputRow["priceProvenance"] }),
  };
}
const fdvOf = (provenance: unknown) => buildTokenMetrics(market(provenance), { state: "ready", candles: [] }, now).fdv;

async function main() {
  process.env.VERCEL = "1";
  for (const key of Object.keys(process.env)) if (key.includes("DATABASE_URL")) delete process.env[key];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({ host: url.host, path: url.pathname, method: init?.method ?? "GET" });
    // Only the fixture Discovery origin is reachable. A native or any other host fails the test.
    assert.equal(url.host, DISCOVERY, `unexpected network target ${url.host}`);
    assert.equal(headers.get("authorization"), `Bearer ${DISCOVERY_TOKEN}`);
    assert.equal(headers.get("origin"), null); assert.equal(init?.redirect, "error");
    if (url.pathname === "/status") {
      assert.equal(init?.method, "GET");
      if (statusMode === "throw") throw new Error("fixture network failure");
      if (statusMode === "http") return Response.json({ error: "unavailable" }, { status: 503 });
      if (statusMode === "garbage") return Response.json({ ok: true });
      return Response.json({ chainId: statusMode === "foreign" ? 46630 : 4663, checkpoints, readOnly: true, tradingEnabled: false });
    }
    assert.equal(url.pathname, "/home"); assert.equal(init?.method, "POST");
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    if (homeOverride) return Response.json(homeOverride(body));
    return Response.json({ markets: homeRows, count: null, pairFiCount: 0, discoveryCount: null, nextOffset: null,
      board: body.board, venue: body.venue, nativeError: null, discoveryError: null });
  };
  try {
    // ---- A. index status --------------------------------------------------------------------
    await test("1 configured but stale Discovery API: connected, stale, real checkpoint as-of, historical warning", async () => {
      const body = await request();
      assert.equal(statusCalls().length, 1);
      assert.equal(body.indexer.connection, "connected"); assert.equal(body.indexer.source, "discovery-api");
      assert.equal(body.indexer.venues["uniswap-v2"].freshness, "stale"); assert.equal(body.indexer.venues["uniswap-v4"].freshness, "stale");
      assert.equal(body.meta.freshness, "stale");
      const oldest = checkpoints.find((c) => c.venueId === "uniswap-v4")!.updatedAt;
      assert.equal(body.meta.asOf, oldest, "as-of is the oldest live-venue checkpoint, not now");
      assert.ok(warningsOf(body).includes(`Historical Discovery snapshot: indexer checkpoints last updated ${oldest.slice(0, 16).replace("T", " ")} UTC. Prices, liquidity and volume are not live.`));
      assert.equal(readBoardStatus(body as never, false, false).freshness, "stale", "chip reads stale");
    });
    await test("2 unconfigured API: unavailable, no status request, explicit note", async () => {
      delete process.env.PAIRFI_DISCOVERY_API_URL;
      const body = await request();
      assert.equal(statusCalls().length, 0); assert.equal(calls.length, 0, "no fetch without a configured origin");
      assert.equal(body.indexer.connection, "unconfigured"); assert.equal(body.meta.freshness, "unavailable"); assert.equal(body.meta.asOf, null);
      assert.ok(warningsOf(body).some((w) => /not configured in this environment/.test(w)));
      process.env.PAIRFI_DISCOVERY_API_URL = `https://${DISCOVERY}`; delete process.env.PAIRFI_DISCOVERY_API_TOKEN; calls = [];
      const noToken = await request();
      assert.equal(noToken.indexer.connection, "unconfigured"); assert.equal(statusCalls().length, 0);
    });
    await test("3 upstream unavailable (HTTP 503, network error, malformed or foreign-chain 200): unreachable, never fresh", async () => {
      for (const mode of ["http", "throw", "garbage", "foreign"] as const) {
        statusMode = mode;
        const body = await request();
        assert.equal(body.indexer.connection, "unreachable", mode); assert.equal(body.meta.freshness, "unavailable", mode);
        assert.equal(body.indexer.venues["uniswap-v2"].freshness, "unavailable", mode);
        assert.ok(warningsOf(body).some((w) => /could not be read/.test(w)), mode);
      }
    });
    await test("4 historical metricsAsOf passes through unchanged and is never restamped", async () => {
      const body = await request();
      const rows = body.markets as HomeMarketRow[];
      assert.equal(rows.length, 2);
      for (const [i, row] of rows.entries()) assert.equal(row.metricsAsOf, homeRows[i].metricsAsOf);
      assert.ok(body.meta.asOf && Date.parse(body.meta.asOf) < now - 8 * DAY, "as-of is the historical checkpoint");
      for (const file of ["app/api/terminal/markets/route.ts", "lib/discovery/price-provenance.ts", "lib/home/remote-markets.ts"]) {
        assert.doesNotMatch(src(file), /\b20\d\d-\d\d-\d\d/, `${file} hard-codes no date`);
      }
    });
    await test("5 missing checkpoints: unknown, as-of null, certification note", async () => {
      checkpoints = [];
      let body = await request();
      assert.equal(body.indexer.connection, "connected"); assert.equal(body.meta.freshness, "unknown"); assert.equal(body.meta.asOf, null);
      assert.ok(warningsOf(body).some((w) => /missing or incomplete/.test(w)));
      checkpoints = [{ venueId: "uniswap-v2", lastBlock: "5", updatedAt: iso(60_000) }, { venueId: "uniswap-v4", lastBlock: "", updatedAt: "not-a-date" }];
      body = await request();
      assert.equal(body.indexer.venues["uniswap-v4"].freshness, "unknown"); assert.notEqual(body.meta.freshness, "fresh");
    });
    await test("6 no false fresh: 200 + recent checkpoints is fresh only with a fresh near-head chain-head checkpoint", async () => {
      const recent = (head: Checkpoint | null, v2Block = "1000000", v4Block = "1000000"): Checkpoint[] => [
        { venueId: "uniswap-v2", lastBlock: v2Block, updatedAt: iso(60_000) },
        { venueId: "uniswap-v4", lastBlock: v4Block, updatedAt: iso(60_000) }, ...(head ? [head] : [])];
      checkpoints = recent(null);
      assert.equal((await request()).meta.freshness, "unknown", "no head: not fresh");
      checkpoints = recent({ venueId: "chain-head", lastBlock: "1000010", updatedAt: iso(2 * 3_600_000) });
      assert.equal((await request()).meta.freshness, "unknown", "stale head: not fresh");
      checkpoints = recent({ venueId: "chain-head", lastBlock: "1900000", updatedAt: iso(30_000) });
      assert.equal((await request()).meta.freshness, "stale", "far behind head: stale");
      checkpoints = recent({ venueId: "chain-head", lastBlock: "1000010", updatedAt: iso(30_000) });
      const fresh = await request();
      assert.equal(fresh.meta.freshness, "fresh", "positive control: certified by timestamps and head lag");
      assert.equal(readBoardStatus(fresh as never, false, false).freshness, "live");
      checkpoints = historical();
      const stale = await request();
      assert.notEqual(stale.meta.freshness, "fresh"); assert.notEqual(readBoardStatus(stale as never, false, false).freshness, "live");
      assert.doesNotMatch(src("app/api/terminal/markets/route.ts"), /response\.ok\s*\?\s*"fresh"|status === 200/);
    });

    // ---- B. price provenance ----------------------------------------------------------------
    await test("7 unverified price: labelled unverified, evidence timestamp, never verified", async () => {
      const observedAt = iso(3 * DAY);
      const p = readPriceProvenance({ reliability: "unverified", reasons: ["no_liquidity_data"], observedAt, basis: "last_indexed_swap", usdBasis: "indexer_derived" });
      assert.equal(p.grade, "unverified"); assert.equal(p.label, "Price unverified"); assert.equal(p.observedAt, observedAt);
      assert.match(p.detail, /has not certified/); assert.match(p.detail, /no liquidity data/); assert.doesNotMatch(p.label, /^Price verified/);
    });
    await test("8 unreliable price: labelled unreliable with reasons, FDV unsupported", async () => {
      const p = readPriceProvenance({ reliability: "unreliable", reasons: ["dust_last_swap", "diverges_from_prior_swap"], observedAt: iso(DAY) });
      assert.equal(p.grade, "unreliable"); assert.equal(p.label, "Price unreliable"); assert.equal(p.fdvSupported, false);
      assert.match(p.detail, /dust-sized/); assert.match(p.detail, /jumped away/);
      const none = readPriceProvenance({ reliability: "unavailable", reasons: ["no_usd_price"], observedAt: null });
      assert.equal(none.label, "No USD price"); assert.equal(none.fdvSupported, false); assert.match(none.detail, /No evidence timestamp/);
    });
    await test("9 missing or unrecognised provenance is 'not reported', never upgraded", async () => {
      for (const raw of [undefined, null, {}, { reliability: "certified" }, { reliability: 1 }, "verified"]) {
        const p = readPriceProvenance(raw);
        assert.equal(p.grade, "missing"); assert.equal(p.label, "Price provenance not reported"); assert.equal(p.fdvSupported, false); assert.equal(p.observedAt, null);
      }
      assert.equal(readPriceProvenance({ reliability: "verified" }).grade, "verified", "verified only when the API says so");
    });
    await test("10 FDV suppression for unverified, unreliable, unavailable and missing provenance (t191u)", async () => {
      assert.equal(fdvOf({ reliability: "unverified", reasons: [] }).status, "unavailable");
      assert.equal(fdvOf({ reliability: "unverified", reasons: [] }).basis, FDV_SUPPRESSED_REASON.unverified);
      assert.equal(fdvOf({ reliability: "verified", observedAt: iso(60_000) }).status, "estimate", "positive control: verified + timestamped");
      assert.deepEqual([fdvOf({ reliability: "unreliable", reasons: ["dust_last_swap"] }).status, fdvOf({ reliability: "unavailable", reasons: [] }).status, fdvOf(undefined).status], ["unavailable", "unavailable", "unavailable"]);
      assert.equal(fdvOf({ reliability: "unreliable", reasons: [] }).basis, FDV_SUPPRESSED_REASON.unreliable);
      assert.equal(fdvOf(undefined).basis, FDV_SUPPRESSED_REASON.missing);
      const workspace = src("components/terminal/market-workspace.tsx");
      assert.match(workspace, /model\.fdv\.status !== "unavailable" && model\.fdv\.value \?/);
      assert.match(workspace, /data-price-provenance=\{priceProvenance\.grade\}/);
      const board = src("components/terminal/terminal-board.tsx");
      assert.match(board, /BOARD_PRICE_PROVENANCE_WARNING/); assert.match(BOARD_PRICE_PROVENANCE_WARNING, /not individually verified/);
      assert.doesNotMatch(board, /priceProvenance/, "board rows claim no per-row provenance");
    });

    // ---- C. Gainers / Losers ----------------------------------------------------------------
    await test("11 Gainers/Losers fallback keeps the API 'all' board and its ranking explanation", async () => {
      const reason = "Gainers ranking is unavailable on the hosted Discovery API; showing the recency-ordered All board.";
      homeOverride = (body) => ({ markets: homeRows, count: null, pairFiCount: 0, discoveryCount: null, nextOffset: null,
        board: "all", venue: body.venue, nativeError: null, discoveryError: null, rankingError: reason });
      for (const board of ["gainers", "losers"]) {
        const body = await request(`?board=${board}`);
        assert.equal(body.board, "all", `${board} is not relabelled`); assert.equal(body.rankingError, reason);
        assert.ok(warningsOf(body).includes(reason));
        assert.deepEqual((body.markets as HomeMarketRow[]).map((row) => row.id), homeRows.map((row) => row.id), "API order, no local re-ranking");
      }
      homeOverride = (body) => ({ markets: homeRows, count: null, pairFiCount: 0, discoveryCount: null, nextOffset: null,
        board: body.board, venue: body.venue, nativeError: null, discoveryError: null });
      assert.equal((await request("?board=volume")).board, "volume", "API-ranked boards keep their label");
      assert.match(src("components/terminal/terminal-board.tsx"), /rankedBoardPending = Boolean\(data\?\.board && \(board === "gainers" \|\| board === "losers"\) && data\.board !== board\)/);
    });

    // ---- D. unsupported filters -------------------------------------------------------------
    await test("12 unsupported filters: explicit empty result, never unfiltered rows, no zero-filled metrics", async () => {
      for (const query of ["?minLiq=100", "?maxLiq=5", "?minVol=1", "?maxVol=10", "?active=1h", "?board=gainers&minVol=1"]) {
        calls = [];
        const body = await request(query);
        assert.deepEqual(body.markets, [], query); assert.equal(body.filterError, TERMINAL_FILTER_HOSTED_REASON, query);
        assert.equal(body.count, null); assert.equal(body.nextOffset, null); assert.equal(body.pairFiCount, null); assert.equal(body.discoveryCount, null);
        assert.equal(homeCalls().length, 0, "no unfiltered /home read"); assert.equal(body.meta.coverage, "unavailable");
        assert.ok(warningsOf(body).includes(TERMINAL_FILTER_HOSTED_REASON));
      }
      assert.match(src("components/terminal/terminal-board.tsx"), /No unfiltered rows are shown as matches/);
      assert.equal((await request()).markets.length, 2, "no filters: normal board");
    });

    // ---- E. native 46630 ----------------------------------------------------------------------
    await test("13 native unavailable: exact Preview message, no native request", async () => {
      assert.equal(NATIVE_46630_UNAVAILABLE, "Native chain 46630 markets are not connected in this Preview.");
      const all = await request();
      assert.equal(all.nativeError, NATIVE_46630_UNAVAILABLE); assert.ok(warningsOf(all).includes(NATIVE_46630_UNAVAILABLE));
      assert.equal(all.markets.length, 2, "Discovery rows still listed"); assert.equal(all.pairFiCount, null, "unknown native count is not zero");
      calls = [];
      const native = await request("?chainId=46630");
      assert.deepEqual(native.markets, []); assert.equal(native.nativeError, NATIVE_46630_UNAVAILABLE);
      assert.equal(calls.length, 0, "46630 board makes no Discovery /home or /status request");
      assert.equal(native.meta.coverage, "unavailable");
    });
    await test("14 strict 4663/46630 separation", async () => {
      const external = await request("?chainId=4663");
      assert.ok((external.markets as HomeMarketRow[]).every((row) => row.chainId === 4663 && !row.native && row.source === "discovery"));
      assert.ok((external.markets as unknown as { identity: { chainId: number } }[]).every((row) => row.identity.chainId === 4663));
      const native = await request("?chainId=46630");
      assert.ok(!(native.markets as HomeMarketRow[]).some((row) => row.chainId === 4663 || row.source === "discovery"));
      homeRows = [discoveryRow(3, { chainId: 46630 as never, chainLabel: "Robinhood Chain Testnet · 46630" })];
      const spoofed = await request();
      assert.deepEqual(spoofed.markets, [], "a Discovery row labelled 46630 is rejected, not shown as native");
      assert.equal(spoofed.discoveryError, "External discovery temporarily unavailable");
    });

    // ---- trading lock + contract ------------------------------------------------------------
    await test("15 trading and signing stay disabled", async () => {
      const body = await request();
      assert.equal(body.indexer.readOnly, true); assert.equal(body.indexer.tradingEnabled, false);
      assert.ok((body.markets as HomeMarketRow[]).every((row) => row.tradingEnabled === false));
      homeRows = [discoveryRow(4, { tradingEnabled: true })];
      assert.deepEqual((await request()).markets, [], "a tradable Discovery row is rejected");
      assert.equal(previewLockTrading({ VERCEL: "1", PAIRFI_PREVIEW_LOCK_TRADING: "false" }), true);
      assert.equal(hostedTradingLocked({ VERCEL: "1" }), true); assert.equal(tradingPathLocked(false, { VERCEL: "1" }), true);
      assert.match(src("next.config.ts"), /process\.env\.VERCEL === "1" \? \{ NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: "true" \}/);
      for (const file of ["app/api/terminal/markets/route.ts", "lib/home/remote-markets.ts", "lib/discovery/price-provenance.ts"]) {
        assert.doesNotMatch(src(file), /signTransaction|writeContract|sendTransaction|privateKey/i, file);
      }
    });
    await test("16 terminal response contract and DYOR surface preserved", async () => {
      const body = await request();
      for (const key of ["markets", "count", "nextOffset", "pairFiCount", "discoveryCount", "discoveryError", "nativeError", "board", "venue", "chainId", "indexer", "meta"]) {
        assert.ok(key in body, `response keeps ${key}`);
      }
      assert.deepEqual(Object.keys(body.indexer.venues).sort(), ["uniswap-v2", "uniswap-v4"]);
      for (const venue of Object.values(body.indexer.venues) as Record<string, unknown>[]) assert.deepEqual(Object.keys(venue).sort(), ["freshness", "lastBlock", "updatedAt"]);
      for (const key of ["freshness", "coverage", "asOf", "warnings"]) assert.ok(key in body.meta, `meta keeps ${key}`);
      const status = readBoardStatus(body as never, false, false);
      const blocks = Object.fromEntries(status.venues.map((v) => [v.venueId, v.lastBlock]));
      assert.deepEqual(blocks, { "uniswap-v4": "121787235", "uniswap-v2": "122046236" }, "chip venues read the real checkpoint blocks");
      const v3 = await request("?venue=uniswap-v3");
      assert.deepEqual(v3.markets, []); assert.equal(v3.warning, "Uniswap V3 is not in the live Discovery indexer.");
      // DYOR Research Passport entry points are untouched by A–E (full checks: validate:dyor-*).
      for (const file of ["lib/intel/research-passport.ts", "lib/intel/legacy-dyor-contract.ts", "app/api/intel/dyor/[chainId]/[address]/route.ts", "components/discovery/pair-passport.tsx"]) {
        assert.doesNotMatch(src(file), /price-provenance|NATIVE_46630_UNAVAILABLE|filterError/, file);
      }
      assert.ok(!(body.markets as unknown as Record<string, unknown>[]).some((row) => "priceProvenance" in row), "board rows invent no provenance");
      assert.ok(warningsOf(body).every((w) => w !== BOARD_PRICE_PROVENANCE_WARNING), "board warning is a client note, not an API claim");
    });
    console.log(`validate-preview-fixes-ae: ${passed}/16 passed; fixture fetch only (no network, database or paid calls)`);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
