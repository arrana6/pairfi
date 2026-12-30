/**
 * Offline checks for Discovery search, board filters, and the one compare surface.
 * No database, no second compare API. Primary terminal toggles stay 5m/1h; stored 1d is an extra.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { invalidHexMarketQuery } from "../lib/discovery/identity";
import { pairRankRepresentativeSql } from "../lib/discovery/pair-sql";
import { TERMINAL_CHART_INTERVALS } from "../lib/discovery/terminal-metrics";
import { homeCatalogQuery } from "../lib/home/catalog-query";
import { parseCatalogBounds } from "../lib/home/ranking";
import { discoveryCompareHref, parseCompareKeys } from "../lib/terminal/compare";

const text = (query: { strings: readonly string[] }) => query.strings.join(" ");
const search = readFileSync("lib/home/search.ts", "utf8");
assert.doesNotMatch(search, /groupPools/);
assert.match(search, /pairId: m\.marketKey/);
assert.match(search, /queryStatus/);

assert.equal(invalidHexMarketQuery("0xabc"), true);
assert.equal(invalidHexMarketQuery(`0x${"ab".repeat(20)}`), false);
assert.equal(invalidHexMarketQuery(`0x${"ab".repeat(32)}`), false);
assert.equal(invalidHexMarketQuery("usdg"), false);

const queries = readFileSync("lib/discovery/queries.ts", "utf8");
const localQueries = readFileSync("lib/discovery/queries-local.ts", "utf8");
const boards = readFileSync("lib/discovery/terminal-boards.ts", "utf8");
assert.match(queries, /invalidHexMarketQuery/);
assert.match(queries, /catalogBoundsActive/);
assert.match(localQueries, /invalidHexMarketQuery/);
assert.match(boards, /invalidHexMarketQuery/);
assert.match(boards, /bounds: params\.bounds/);

const v3Representative = pairRankRepresentativeSql("uniswap-v3");
assert.match(text(v3Representative), /p\."venueId"=/);
assert.ok((v3Representative.values as unknown[]).includes("uniswap-v3"));
assert.equal(text(pairRankRepresentativeSql("uniswap-v2")).trim(), "true");
assert.doesNotMatch(text(pairRankRepresentativeSql("all")), /venueId/);

const now = new Date("2026-01-02T00:07:00.000Z");
const base = {
  board: "all" as const,
  venue: "all" as const,
  offset: 0,
  limit: 25,
  native: true,
  discovery: true,
  chainId: 4663,
  usdQuote: `0x${"11".repeat(20)}`,
  now,
};
const filtered = text(homeCatalogQuery({
  ...base,
  bounds: { minVol: 1, maxVol: 9, minLiq: 2, maxLiq: null, active: "24h" },
}));
assert.match(filtered, /metricsSince/);
assert.match(filtered, /DiscoveryMetricBucket/);
assert.match(filtered, /normalizedAddress/);
assert.match(filtered, /liquidity IS NOT NULL/);
assert.match(filtered, /volume IS NOT NULL/);
assert.match(filtered, /last IS NOT NULL/);
assert.match(filtered, /count\(\*\)::int FROM discovery/);
assert.match(filtered, /count\(\*\)::int FROM native/);
const open = text(homeCatalogQuery(base));
assert.match(open, /count\(\*\)::int FROM "DiscoveredMarket"/);
assert.doesNotMatch(open, /metricsSince/);
assert.doesNotMatch(open, /count\(\*\)::int FROM discovery/);

const bad = parseCatalogBounds({ minVol: "no" });
assert.equal(bad.ok, false);
const blank = parseCatalogBounds({ minVol: "" });
assert.equal(blank.ok && blank.bounds.minVol, null);
const active = parseCatalogBounds({ active: "1h" });
assert.equal(active.ok && active.bounds.active, "1h");
const badActive = parseCatalogBounds({ active: "30d" });
assert.equal(badActive.ok, false);

assert.deepEqual([...TERMINAL_CHART_INTERVALS], ["5m", "1h"]);
const chart = readFileSync("components/discovery/discovery-chart.tsx", "utf8");
assert.match(chart, /TERMINAL_CHART_INTERVALS\.map/);
assert.match(chart, /lockedInterval/);
assert.match(chart, /extraStoredChartIntervals/);
// Chart UI may use STORED_* / UNAVAILABLE_* helpers; bare DISCOVERY_CHART_INTERVALS is storage-policy only.
assert.doesNotMatch(chart, /(?<!UNAVAILABLE_|STORED_)DISCOVERY_CHART_INTERVALS/);
// "1d" may appear in INTERVAL_MS / stored extras; it must not be promoted into the primary terminal list.
assert.doesNotMatch(chart, /TERMINAL_CHART_INTERVALS\s*=\s*\[[^\]]*"1d"/);

const discoveryPage = readFileSync("app/(public)/discovery/page.tsx", "utf8");
assert.match(discoveryPage, /maxLiq/);
assert.match(discoveryPage, /minVol/);
assert.match(discoveryPage, /maxVol/);
assert.match(discoveryPage, /active/);
assert.match(discoveryPage, /invalid_address/);
assert.match(discoveryPage, /href\(\{ q: draft\.trim\(\) \|\| undefined \}\)/);

// Public /compare uses validated market keys (homepage Compare). Discovery-keyed
// board compare remains on /discovery/compare via lib/terminal/compare helpers.
const comparePage = readFileSync("app/(public)/compare/page.tsx", "utf8");
assert.match(comparePage, /useCompare/);
assert.match(comparePage, /keyFromHref/);
assert.match(comparePage, /discovery\/markets/);
assert.match(comparePage, /lockedInterval="1h"/);
assert.doesNotMatch(comparePage, /discoveryCompareHref\(parseCompareKeys\(markets\)\)/);
const compareApi = readFileSync("app/api/compare/route.ts", "utf8");
assert.match(compareApi, /parseCompareQuery|buildCompareResult|compare-load|loadExternalComparison/);
assert.match(compareApi, /markets|ids/);
const compareLoad = readFileSync("lib/markets/compare-load.ts", "utf8");
assert.match(compareLoad, /getDiscoveryMarket/);
assert.match(compareLoad, /loadNativeComparison|loadExternalComparison/);
const compareUi = readFileSync("components/terminal/market-compare.tsx", "utf8");
assert.match(compareUi, /Missing:/);
assert.match(compareUi, /lockedInterval="1h"/);
assert.doesNotMatch(compareUi, /(?<!UNAVAILABLE_|STORED_)DISCOVERY_CHART_INTERVALS/);

const v2 = `0x${"bb".repeat(20)}`;
const v3 = `0x${"cc".repeat(20)}`;
const native = `46630:pairfi-native:0x${"aa".repeat(32)}`;
const keys = parseCompareKeys(`4663:uniswap-v2:${v2},4663:uniswap-v3:${v3},${native},4663:uniswap-v2:${v2}`);
assert.deepEqual(keys, [`4663:uniswap-v2:${v2}`, `4663:uniswap-v3:${v3}`]);
assert.equal(discoveryCompareHref(keys), `/discovery/compare?keys=${encodeURIComponent(keys.join(","))}`);
assert.equal(discoveryCompareHref([native]), "/discovery/compare");
const capped = parseCompareKeys([
  `4663:uniswap-v2:${v2}`,
  `4663:uniswap-v3:${v3}`,
  `4663:uniswap-v4:0x${"dd".repeat(32)}`,
  `4663:uniswap-v2:0x${"ee".repeat(20)}`,
  `4663:uniswap-v2:0x${"ff".repeat(20)}`,
].join(","));
assert.equal(capped.length, 4);

const markets = readFileSync("lib/home/markets.ts", "utf8");
assert.match(markets, /uniswap-v2|uniswap-v4|pairfi/);
const terminalMarketsApi = readFileSync("app/api/terminal/markets/route.ts", "utf8");
assert.match(terminalMarketsApi, /uniswap-v3/);
assert.match(terminalMarketsApi, /V3_NOT_INDEXED|not in the live Discovery indexer/);
const globalSearch = readFileSync("components/global-search.tsx", "utf8");
assert.match(globalSearch, /invalid_address/);
assert.match(globalSearch, /terminalScope|scope.*terminal/);

console.log("Terminal search, filters, charts, and comparison checks: PASS");
