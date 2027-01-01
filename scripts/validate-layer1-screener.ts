/**
 * DEXOMO Layer 1 screener / search validators (Agent C).
 *
 * Pure + light SSR markup checks. No database, no network, no indexer.
 * Run: node --import tsx scripts/validate-layer1-screener.ts
 *
 * Mutations killed:
 *  1. inventing 0 for unavailable / missing windows
 *  2. mixing chain 46630 onto the 4663 screener
 *  3. wrong market href path (must use discoveryMarketHref shape)
 *  4. treating incomplete coverage as complete counts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DiscoveryMarketRow } from "../hooks/use-api";
import type { DiscoveryTerminalWindows, DiscoveryWindowMetrics } from "../lib/discovery/terminal-metrics";
import { TERMINAL_WINDOW_REASONS } from "../lib/discovery/terminal-metrics";
import { discoveryMarketHref, marketRefFrom } from "../lib/terminal/market-ref";
import { passesIndexedActivity } from "../lib/home/ranking";
import { isDiscoveryPoolOrAddressQuery } from "../lib/home/search";
import {
  ChangeCell,
  MetricValue,
  UnavailableValue,
  isUnavailable,
} from "../components/terminal-ui";
import { MarketScreener } from "../components/terminal/market-screener";
import {
  INCOMPLETE_WINDOW_REASON,
  MISSING_WINDOWS_REASON,
  NATIVE_CHAIN_ID_FORBIDDEN,
  SCREENER_CHAIN_ID,
  V3_LIQUIDITY_USD_LABEL,
  V3_LIQUIDITY_USD_REASON,
  filterScreenerMarkets,
  isAllowedScreenerMarket,
  isOfficialScreenerSymbol,
  presentBuys,
  presentLiquidityUsd,
  presentSells,
  presentTxns,
  presentWindowChange,
  presentWindowVolumeUsd,
  parseScreenerBoard,
  rankableH1ChangePct,
  RANKING_WITHHELD_NOTE,
  activeFilterNote,
  rankingUnavailableCopy,
  screenerCoverageNote,
  screenerMarketHref,
  screenerPairSymbols,
  indexerCheckpointFreshness,
  indexingHistoryNote,
  screenerRowFreshness,
  sortScreenerRows,
  terminalScreenerReturnHref,
  venueParam,
} from "../components/terminal/market-screener-model";

let checks = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    checks += 1;
  } catch (error) {
    console.error(`FAIL  ${name}`);
    throw error;
  }
}

function window(partial: Partial<DiscoveryWindowMetrics> & Pick<DiscoveryWindowMetrics, "coverage">): DiscoveryWindowMetrics {
  return {
    start: partial.start ?? "2026-11-10T12:00:00.000Z",
    end: partial.end ?? "2026-11-10T12:05:00.000Z",
    priceChangePct: partial.priceChangePct ?? null,
    volumeQuote: partial.volumeQuote ?? null,
    volumeUsd: partial.volumeUsd ?? null,
    trades: partial.trades ?? null,
    buys: partial.buys ?? null,
    sells: partial.sells ?? null,
    coverage: partial.coverage,
    asOf: partial.asOf ?? null,
    coveredFrom: partial.coveredFrom ?? null,
    reason: partial.reason ?? null,
    priceChangeReason: partial.priceChangeReason ?? null,
    volumeUsdReason: partial.volumeUsdReason ?? null,
    priceBasis: partial.priceBasis ?? null,
  };
}

function windows(m5: DiscoveryWindowMetrics, h1: DiscoveryWindowMetrics): DiscoveryTerminalWindows {
  return { m5, h1 };
}

function row(overrides: Partial<DiscoveryMarketRow> & Pick<DiscoveryMarketRow, "poolId" | "venueId">): DiscoveryMarketRow {
  const chainId = overrides.chainId ?? SCREENER_CHAIN_ID;
  const venueId = overrides.venueId;
  const poolId = overrides.poolId;
  return {
    marketKey: `${chainId}:${venueId}:${poolId}`,
    chainId,
    venueId,
    venueName: overrides.venueName ?? venueId,
    classification: overrides.classification ?? "UNISWAP_V4",
    pair: overrides.pair ?? "TEST/USDG",
    poolId,
    poolAddress: overrides.poolAddress ?? null,
    base: overrides.base ?? { address: "0x1111111111111111111111111111111111111111", symbol: "TEST", name: "Test" },
    quote: overrides.quote ?? { address: "0x2222222222222222222222222222222222222222", symbol: "USDG", name: "USDG" },
    priceQuote: overrides.priceQuote ?? "1",
    priceUsd: overrides.priceUsd ?? "1",
    liquidity: overrides.liquidity ?? null,
    liquidityUsd: overrides.liquidityUsd ?? "1000",
    volume24hUsd: overrides.volume24hUsd ?? null,
    tradeCount: overrides.tradeCount ?? 0,
    trades24h: overrides.trades24h ?? null,
    buys24h: overrides.buys24h ?? null,
    sells24h: overrides.sells24h ?? null,
    metricsCoverage: overrides.metricsCoverage ?? "incomplete",
    metricsAsOf: overrides.metricsAsOf ?? null,
    createdAt: overrides.createdAt ?? "2026-11-01T00:00:00.000Z",
    discoveredAt: overrides.discoveredAt ?? "2026-11-01T00:00:00.000Z",
    status: overrides.status ?? "active",
    windows: overrides.windows,
    freshness: overrides.freshness,
  };
}

const completeZero = window({
  coverage: "complete",
  volumeUsd: "0",
  volumeQuote: "0",
  trades: 0,
  buys: 0,
  sells: 0,
  priceChangePct: null,
  reason: TERMINAL_WINDOW_REASONS.noTrades,
  priceChangeReason: TERMINAL_WINDOW_REASONS.noTrades,
  asOf: "2026-11-10T12:05:00.000Z",
  coveredFrom: "2026-11-10T12:00:00.000Z",
});

const incomplete = window({
  coverage: "incomplete",
  volumeUsd: null,
  trades: null,
  buys: null,
  sells: null,
  reason: TERMINAL_WINDOW_REASONS.beginsInside,
  asOf: "2026-11-10T12:02:00.000Z",
});

const unavailable = window({
  coverage: "unavailable",
  reason: TERMINAL_WINDOW_REASONS.noCursor,
});

// --- presentation contract ---

check("missing windows ⇒ unavailable, never 0", () => {
  for (const present of [
    presentWindowVolumeUsd(undefined, "m5"),
    presentWindowVolumeUsd(null, "h1"),
    presentBuys(undefined),
    presentSells(undefined),
    presentTxns(undefined),
  ]) {
    assert.equal(present.kind, "unavailable");
    assert.equal(present.kind === "unavailable" && present.reason, MISSING_WINDOWS_REASON);
    assert.notEqual((present as { value?: unknown }).value, 0);
  }
  const change = presentWindowChange(undefined, "m5");
  assert.equal(change.kind, "unavailable");
});

check("measured zero only when coverage complete", () => {
  const w = windows(completeZero, completeZero);
  const vol = presentWindowVolumeUsd(w, "m5");
  assert.equal(vol.kind, "value");
  assert.equal(vol.kind === "value" && vol.value, "0");
  const buys = presentBuys(w);
  assert.equal(buys.kind, "value");
  assert.equal(buys.kind === "value" && buys.value, 0);
});

check("incomplete coverage withholds counts and volume (mutation: incomplete-as-complete)", () => {
  const w = windows(incomplete, incomplete);
  const vol = presentWindowVolumeUsd(w, "h1");
  assert.equal(vol.kind, "unavailable");
  assert.match(vol.kind === "unavailable" ? vol.reason : "", /Partial|begins inside|withheld/i);
  const buys = presentBuys(w);
  assert.equal(buys.kind, "unavailable");
  // Must not surface the bait partial count as a real value.
  assert.notEqual((buys as { value?: unknown }).value, 7);
  assert.notEqual((buys as { value?: unknown }).value, 0);
  const sells = presentSells(w);
  const txns = presentTxns(w);
  assert.equal(sells.kind, "unavailable");
  assert.equal(txns.kind, "unavailable");
});

check("unavailable coverage never invents 0", () => {
  const w = windows(unavailable, unavailable);
  assert.equal(presentWindowVolumeUsd(w, "m5").kind, "unavailable");
  assert.equal(presentBuys(w).kind, "unavailable");
  assert.equal(presentTxns(w).kind, "unavailable");
});

check("MetricValue / ChangeCell render dash for unavailable, real 0 for measured zero", () => {
  const dash = renderToStaticMarkup(h(MetricValue, { value: null, reason: MISSING_WINDOWS_REASON }));
  assert.match(dash, /unavailable|—|–/);
  assert.doesNotMatch(dash.replace(/<[^>]*>/g, " "), /\b0\b/);

  const zero = renderToStaticMarkup(h(MetricValue, { value: "0" }));
  assert.match(zero.replace(/<[^>]*>/g, " "), /\b0\b/);

  const changeDash = renderToStaticMarkup(h(ChangeCell, { value: null, reason: "no change" }));
  assert.match(changeDash, /unavailable|—|–/);

  const changeZero = renderToStaticMarkup(h(ChangeCell, { value: "0" }));
  assert.match(changeZero.replace(/<[^>]*>/g, " "), /0\.00%/);

  assert.equal(isUnavailable(null), true);
  assert.equal(isUnavailable(0), false);
  assert.equal(isUnavailable("0"), false);
  const na = renderToStaticMarkup(h(UnavailableValue, { reason: INCOMPLETE_WINDOW_REASON }));
  assert.match(na, /unavailable/i);
});

// --- chain / href mutations ---

check("rejects native chain 46630 on screener surface", () => {
  const native = row({
    chainId: NATIVE_CHAIN_ID_FORBIDDEN,
    venueId: "uniswap-v2",
    poolId: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  });
  assert.equal(isAllowedScreenerMarket(native), false);
  assert.equal(screenerMarketHref(native), null);
  assert.deepEqual(filterScreenerMarkets([native]), []);
  assert.equal(SCREENER_CHAIN_ID, 4663);
  assert.notEqual(SCREENER_CHAIN_ID, NATIVE_CHAIN_ID_FORBIDDEN);
});

check("market href uses /discovery/markets/{chainId}/{venueId}/{poolId}", () => {
  const poolId = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const market = row({ venueId: "uniswap-v2", poolId });
  const href = screenerMarketHref(market);
  assert.ok(href);
  assert.match(href!, /^\/discovery\/markets\/4663\/uniswap-v2\/0x[0-9a-f]{40}$/);
  assert.doesNotMatch(href!, /\/pairs\//);
  assert.doesNotMatch(href!, /46630/);
  const ref = marketRefFrom({ chainId: 4663, venueId: "uniswap-v2", poolId });
  assert.ok(ref);
  assert.equal(href, discoveryMarketHref(ref!));
});

check("V4 PoolId href encodes 32-byte id", () => {
  const poolId = `0x${"ab".repeat(32)}`;
  const market = row({ venueId: "uniswap-v4", poolId });
  const href = screenerMarketHref(market);
  assert.ok(href);
  assert.match(href!, /^\/discovery\/markets\/4663\/uniswap-v4\/0x[0-9a-f]{64}$/);
});

check("wrong href path mutation is killed", () => {
  const poolId = "0xcccccccccccccccccccccccccccccccccccccccc";
  const href = screenerMarketHref(row({ venueId: "uniswap-v2", poolId }));
  // Mutant: `/markets/...` or `/pairs/...` or missing /discovery prefix
  assert.ok(href?.startsWith("/discovery/markets/"));
  assert.equal(href?.includes("/pairs/"), false);
  assert.equal(href?.startsWith("/markets/"), false);
});

// --- sort / venue / search helpers ---

check("sort never coerces unavailable to 0 (unavailable sorts last)", () => {
  const a = row({
    venueId: "uniswap-v2",
    poolId: "0xdddddddddddddddddddddddddddddddddddddddd",
    pair: "AAA/USDG",
    windows: windows(unavailable, unavailable),
  });
  const b = row({
    venueId: "uniswap-v2",
    poolId: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
    pair: "BBB/USDG",
    windows: windows(completeZero, completeZero),
  });
  const sorted = sortScreenerRows([a, b], { columnId: "buys", direction: "desc" });
  assert.equal(sorted[0].pair, "BBB/USDG");
  assert.equal(sorted[1].pair, "AAA/USDG");
});

check("venueParam maps All → undefined; V2/V4 keep ids", () => {
  assert.equal(venueParam("all"), undefined);
  assert.equal(venueParam("uniswap-v2"), "uniswap-v2");
  assert.equal(venueParam("uniswap-v4"), "uniswap-v4");
});

check("search query recognises checksummed address and V4 PoolId", () => {
  assert.equal(isDiscoveryPoolOrAddressQuery("0x1111111111111111111111111111111111111111"), true);
  assert.equal(isDiscoveryPoolOrAddressQuery("0xAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCd"), true);
  assert.equal(isDiscoveryPoolOrAddressQuery(`0x${"Ff".repeat(32)}`), true);
  assert.equal(isDiscoveryPoolOrAddressQuery("eth"), false);
  assert.equal(isDiscoveryPoolOrAddressQuery("0x1234"), false);
});

check("copy mutations: no local-DB blame strings in screener model reasons", () => {
  assert.doesNotMatch(MISSING_WINDOWS_REASON, /local DB|migrat/i);
  assert.doesNotMatch(INCOMPLETE_WINDOW_REASON, /local DB|migrat/i);
  assert.doesNotMatch(V3_LIQUIDITY_USD_REASON, /database|postgres|local db/i);
});

check("incomplete windows are partial coverage, never complete", () => {
  assert.equal(screenerCoverageNote(windows(incomplete, incomplete)), "partial");
  assert.equal(screenerCoverageNote(windows(completeZero, incomplete)), "partial");
  assert.equal(screenerCoverageNote(windows(unavailable, completeZero)), "unavailable");
  assert.equal(screenerCoverageNote(windows(completeZero, completeZero)), "complete");
  assert.equal(screenerCoverageNote(undefined), "unknown");
});

check("V3 null liquidityUsd is unindexed USD, not zero", () => {
  const v3 = presentLiquidityUsd({ venueId: "uniswap-v3", liquidityUsd: null });
  assert.equal(v3.kind, "unavailable");
  assert.equal(v3.kind === "unavailable" && v3.reason, V3_LIQUIDITY_USD_REASON);
  assert.match(V3_LIQUIDITY_USD_REASON, /not zero/i);
  assert.notEqual((v3 as { value?: unknown }).value, 0);
  const reportedZero = presentLiquidityUsd({ venueId: "uniswap-v3", liquidityUsd: "0" });
  assert.equal(reportedZero.kind, "value");
  assert.equal(reportedZero.kind === "value" && reportedZero.value, "0");
  const v2 = presentLiquidityUsd({ venueId: "uniswap-v2", liquidityUsd: null });
  assert.equal(v2.kind, "unavailable");
  assert.notEqual(v2.kind === "unavailable" && v2.reason, V3_LIQUIDITY_USD_REASON);
});

check("Volume and Trending unavailable copy hides infra blame", () => {
  const hosted = "Volume, Trending, Gainers, and Losers ranking runs on the local Discovery database. This process is using the hosted Discovery API, which serves the newest-first list and does not rank those boards.";
  for (const board of ["volume", "trending", "gainers", "losers"] as const) {
    const copy = rankingUnavailableCopy(board, hosted);
    assert.doesNotMatch(`${copy.title} ${copy.description} ${copy.badgeDetail}`, /database|postgres|localhost|hosted discovery api/i);
    assert.match(copy.badgeDetail, /not ranked/i);
    assert.match(copy.description, /Showing all markets/i);
  }
  assert.equal(rankingUnavailableCopy("volume", hosted).title, "Volume ranking unavailable");
  assert.equal(rankingUnavailableCopy("trending", hosted).title, "Trending ranking unavailable");
  assert.equal(rankingUnavailableCopy("gainers", hosted).title, "Gainers ranking unavailable");
  assert.equal(rankingUnavailableCopy("losers", hosted).title, "Losers ranking unavailable");
  const coverage = "24h metric coverage is incomplete, so this board is not ranked.";
  assert.equal(rankingUnavailableCopy("volume", coverage).description, coverage);
  const moversCoverage = "1h terminal window coverage is incomplete, so this board is not ranked.";
  assert.equal(rankingUnavailableCopy("gainers", moversCoverage).description, moversCoverage);
});

check("Gainers/Losers parse and rank only complete 1h windows", () => {
  assert.equal(parseScreenerBoard("gainers", false), "gainers");
  assert.equal(parseScreenerBoard("losers", false), "losers");
  assert.equal(rankableH1ChangePct(windows(completeZero, { ...completeZero, priceChangePct: "12.5", coverage: "complete" })), 12.5);
  assert.equal(rankableH1ChangePct(windows(completeZero, { ...completeZero, priceChangePct: "-3", coverage: "incomplete" })), null);
  assert.equal(rankableH1ChangePct(windows(completeZero, { ...completeZero, priceChangePct: null, coverage: "complete" })), null);
  assert.equal(rankableH1ChangePct(undefined), null);
  // Incomplete must never invent 0 for board ranking.
  assert.notEqual(rankableH1ChangePct(windows(incomplete, incomplete)), 0);
});

check("screener badge: incomplete window and V3 null liquidity stay visible", () => {
  const now = Date.parse("2026-11-16T12:00:00.000Z");
  const fresh = screenerRowFreshness({ freshness: { lastSwapAt: "2026-11-16T11:59:00.000Z", metricsAsOf: null } }, now);
  assert.equal(fresh.status, "fresh");
  const unknown = screenerRowFreshness({ freshness: { lastSwapAt: null, metricsAsOf: null } }, now);
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.ageSeconds, null);
  const certified = screenerRowFreshness({
    freshness: { lastSwapAt: "2026-11-16T10:00:00.000Z", metricsAsOf: "2026-11-16T11:59:00.000Z" },
    metricsAsOf: "2026-11-16T12:00:00.000Z",
  }, now);
  assert.equal(certified.status, "fresh");
  const behind = screenerRowFreshness({
    freshness: { lastSwapAt: "2026-11-16T11:59:00.000Z", metricsAsOf: "2026-11-16T10:00:00.000Z" },
  }, now);
  assert.equal(behind.status, "stale");
  const legacyWindowEnd = screenerRowFreshness({ metricsAsOf: "2026-11-16T11:59:00.000Z" }, now);
  assert.equal(legacyWindowEnd.status, "unknown");
  const split = indexerCheckpointFreshness([
    { updatedAt: "2026-11-16T11:59:30.000Z" },
    { updatedAt: "2026-11-16T10:00:00.000Z" },
  ], now);
  assert.equal(split.status, "stale");
  assert.equal(split.ageSeconds, 2 * 60 * 60);
  assert.equal(indexerCheckpointFreshness([{ updatedAt: "not-a-date" }], now).status, "unknown");
  assert.match(indexingHistoryNote({ v2Complete: false, v4Complete: false }) ?? "", /Uniswap V2 and Uniswap V4/);
  assert.equal(indexingHistoryNote({ v2Complete: true, v4Complete: true }), null);
  assert.equal(terminalScreenerReturnHref("/discovery"), "/discovery");

  const v3 = row({
    venueId: "uniswap-v3",
    poolId: "0xabcabcabcabcabcabcabcabcabcabcabcabcabca",
    windows: windows(incomplete, incomplete),
    freshness: { lastSwapAt: null, metricsAsOf: null },
  });
  v3.liquidityUsd = null;
  const html = renderToStaticMarkup(h(MarketScreener, { markets: [v3] }));
  assert.match(html, /data-coverage="partial"/);
  assert.match(html, /Partial coverage/);
  assert.match(html, new RegExp(V3_LIQUIDITY_USD_LABEL));
  assert.match(html, /Uniswap V3 USD liquidity is not indexed/);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, " "), /\$0(?:\.00)?\b/);

  const rankedRow = row({
    venueId: "uniswap-v2",
    poolId: "0xdefdefdefdefdefdefdefdefdefdefdefdefdefd",
    pair: "AAA/WETH",
    base: { address: "0x1111111111111111111111111111111111111111", symbol: "AAA", name: "Aaa" },
    quote: { address: "0x2222222222222222222222222222222222222222", symbol: "WETH", name: "Wrapped Ether" },
  });
  const ranked = renderToStaticMarkup(h(MarketScreener, {
    markets: [rankedRow],
    board: "trending",
    rankingUnavailable: true,
    rankingReason: "Volume and Trending ranking runs on the local Discovery database.",
  }));
  assert.match(ranked, /Trending ranking unavailable/);
  assert.match(ranked, /not ranked/i);
  assert.match(ranked, /AAA/);
  assert.match(ranked, /WETH/);
  assert.match(ranked, /role="columnheader"/);
  assert.doesNotMatch(ranked, /local Discovery database|database/i);
  assert.doesNotMatch(ranked, /Missing volume is not shown as zero/i);

  const coverage = "24h metric coverage is incomplete, so this board is not ranked. Volume and trending stay unlabeled until a Discovery metric cursor covers the closed 24h window.";
  const withheld = renderToStaticMarkup(h(MarketScreener, {
    markets: [],
    board: "volume",
    rankingUnavailable: true,
    rankingReason: coverage,
  }));
  assert.match(withheld, /Volume ranking unavailable/);
  assert.match(withheld, new RegExp(RANKING_WITHHELD_NOTE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(withheld, /24h metric coverage is incomplete/);
  assert.doesNotMatch(withheld, /Showing all markets/i);
  assert.doesNotMatch(withheld, />No pools</);
});

check("inactive markets fail the indexed-swap activity filter", () => {
  const now = new Date("2026-11-26T08:00:00.000Z");
  assert.equal(passesIndexedActivity(null, now, "24h"), false);
  assert.equal(passesIndexedActivity(undefined, now, "24h"), false);
  assert.equal(passesIndexedActivity(new Date("2026-11-24T07:13:02.000Z"), now, "24h"), false);
  assert.equal(passesIndexedActivity(new Date("2026-11-26T07:30:00.000Z"), now, "24h"), true);
  assert.equal(passesIndexedActivity(new Date("2026-11-26T08:00:00.000Z"), now, "24h"), true);
  assert.equal(passesIndexedActivity(new Date("2026-11-26T08:00:01.000Z"), now, "24h"), false);
  assert.equal(passesIndexedActivity(new Date(now.getTime() - 3_600_000), now, "1h"), true);
  assert.equal(passesIndexedActivity(new Date(now.getTime() - 3_600_001), now, "1h"), false);
  const list = readFileSync(new URL("../lib/discovery/queries-local.ts", import.meta.url), "utf8");
  assert.match(list, /indexedActivityRange/);
  assert.match(list, /where\.lastSwapAt = \{ gte: range\.since, lte: range\.until \}/);
  const page = readFileSync(new URL("../app/(public)/discovery/page.tsx", import.meta.url), "utf8");
  assert.match(page, /activeFilterNote\(activeWindow\)/);
  assert.match(activeFilterNote("24h"), /last indexed swap/);
  assert.match(activeFilterNote("24h"), /not a full activity count/);
  const filtered = renderToStaticMarkup(h(MarketScreener, { markets: [], activityWindow: "24h" }));
  assert.match(filtered, /No pools match/);
  assert.match(filtered, /last indexed swap/);
  assert.doesNotMatch(filtered, />No pools</);
});

check("ready screener rows replace the loading label", () => {
  const ready = renderToStaticMarkup(h(MarketScreener, {
    markets: [row({
      venueId: "uniswap-v2",
      poolId: "0xb88a633bf85889e8287a62f65619706f71f133d1",
      pair: "SNP6900/WETH",
      base: { address: "0x1111111111111111111111111111111111111111", symbol: "SNP6900", name: "SNP" },
      quote: { address: "0x2222222222222222222222222222222222222222", symbol: "WETH", name: "Wrapped Ether" },
    })],
    loading: false,
  }));
  assert.match(ready, /data-layout="adaptive"/);
  assert.match(ready, /SNP6900/);
  assert.match(ready, /WETH/);
  assert.doesNotMatch(ready, /aria-busy="true"/);
  assert.doesNotMatch(ready, /Loading Robinhood Chain pools/);
  const waiting = renderToStaticMarkup(h(MarketScreener, { markets: undefined, loading: true }));
  assert.match(waiting, /aria-busy="true"/);
  assert.match(waiting, /Loading Robinhood Chain pools/);
});

check("PAIR cell prefers official symbols over hex pair fallback", () => {
  assert.equal(isOfficialScreenerSymbol("WETH"), true);
  assert.equal(isOfficialScreenerSymbol("0x8b12…abcd"), false);
  assert.equal(isOfficialScreenerSymbol("0x8b1234567890abcdef1234567890abcdef123456"), false);
  const withSymbols = screenerPairSymbols({
    pair: "0x8b12…abcd/0xcd34…ef01",
    base: { symbol: "TOKEN", name: null },
    quote: { symbol: "WETH", name: null },
  });
  assert.equal(withSymbols.baseSymbol, "TOKEN");
  assert.equal(withSymbols.quoteSymbol, "WETH");
  const html = renderToStaticMarkup(h(MarketScreener, {
    markets: [row({
      venueId: "uniswap-v2",
      poolId: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      pair: "0x8b12…abcd/0xcd34…ef01",
      base: { address: "0x1111111111111111111111111111111111111111", symbol: "TOKEN", name: "Token" },
      quote: { address: "0x2222222222222222222222222222222222222222", symbol: "WETH", name: "WETH" },
    })],
  }));
  assert.match(html, /TOKEN/);
  assert.match(html, /WETH/);
  assert.doesNotMatch(html, /0x8b12/);
});

// --- intentional mutants (must fail if helpers regress) ---

check("MUTANT kill: inventing 0 for missing windows", () => {
  const inventedZero = (windows: DiscoveryTerminalWindows | undefined) => {
    // Bad implementation under test as a local mutant: missing ⇒ 0
    if (!windows) return { kind: "value" as const, value: 0 };
    return presentBuys(windows);
  };
  const bad = inventedZero(undefined);
  const good = presentBuys(undefined);
  assert.equal(good.kind, "unavailable");
  assert.equal(bad.kind, "value");
  assert.notEqual(good.kind, bad.kind);
});

check("MUTANT kill: incomplete treated as complete count", () => {
  const w = windows(incomplete, incomplete);
  const good = presentBuys(w);
  // Bad: read bait / invent from incomplete
  const bad = { kind: "value" as const, value: 7 };
  assert.equal(good.kind, "unavailable");
  assert.notEqual(good.kind, bad.kind);
});

check("MUTANT kill: 46630 mixed into filter", () => {
  const mixed = [
    row({ venueId: "uniswap-v2", poolId: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }),
    row({
      chainId: 46630,
      venueId: "pairfi-native",
      poolId: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    }),
  ];
  const filtered = filterScreenerMarkets(mixed);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].chainId, 4663);
  assert.ok(filtered.every((m) => m.chainId !== 46630));
});

check("MUTANT kill: wrong href without /discovery prefix", () => {
  const poolId = "0xcccccccccccccccccccccccccccccccccccccccc";
  const good = screenerMarketHref(row({ venueId: "uniswap-v4", poolId: `0x${"cd".repeat(32)}` }));
  const mutant = `/markets/4663/uniswap-v2/${poolId}`;
  assert.ok(good?.startsWith("/discovery/markets/"));
  assert.notEqual(good, mutant);
  assert.equal(mutant.startsWith("/discovery/"), false);
});

console.log(`validate-layer1-screener: ok (${checks} checks)`);
