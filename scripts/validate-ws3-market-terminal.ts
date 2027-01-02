/**
 * WS3 Market Terminal: token detail presentation, search wiring, and no invented figures.
 * Offline. No database, no network.
 *
 * Run: node --import tsx scripts/validate-ws3-market-terminal.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DiscoveryMarketRow } from "../hooks/use-api";
import {
  ASSET_NO_MARKET_TRADES_REASON,
  ASSET_REQUESTED_POOL_MISSING_REASON,
  ASSET_TOKEN_TRADES_MISSING_REASON,
  ASSET_WINDOWS_MISSING_REASON,
  discoveryAssetAddress,
  presentAssetMetadataStatus,
  presentAssetSupply,
  presentChange24h,
  presentCompleteTradeSum,
  presentCompleteUsdSum,
  DEX_UNAVAILABLE_LABEL,
  presentPoolDex,
  presentTrades24h,
  selectChartMarket,
  uniqueVenueLabels,
  windowsMissingOnAssetPayload,
} from "../lib/terminal/asset-detail-model";
import { discoveryAssetHref } from "../lib/terminal/market-ref";
import { discoveryAssetHref as overviewAssetHref } from "../components/terminal/market-overview-model";
import { screenerRowTokenHref, screenerTokenAddress, screenerTokenHref } from "../lib/terminal/screener-token-search";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(path.join(ROOT, relative), "utf8");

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

const TOKEN = "0x1111111111111111111111111111111111111111";
const QUOTE = "0x2222222222222222222222222222222222222222";
const POOL_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const POOL_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function row(overrides: Partial<DiscoveryMarketRow> & Pick<DiscoveryMarketRow, "poolId" | "venueId">): DiscoveryMarketRow {
  const chainId = overrides.chainId ?? 4663;
  return {
    marketKey: `${chainId}:${overrides.venueId}:${overrides.poolId}`,
    chainId,
    venueId: overrides.venueId,
    venueName: overrides.venueName ?? overrides.venueId,
    classification: overrides.classification ?? "UNISWAP_V2",
    pair: overrides.pair ?? "TEST/USDG",
    poolId: overrides.poolId,
    poolAddress: overrides.poolAddress ?? overrides.poolId,
    base: overrides.base ?? { address: TOKEN, symbol: "TEST", name: "Test", decimals: 18, totalSupply: "1000000000000000000" },
    quote: overrides.quote ?? { address: QUOTE, symbol: "USDG", name: "USDG", decimals: 6 },
    priceQuote: "priceQuote" in overrides ? overrides.priceQuote ?? null : "1",
    priceUsd: "priceUsd" in overrides ? overrides.priceUsd ?? null : "1",
    liquidity: "liquidity" in overrides ? overrides.liquidity ?? null : null,
    liquidityUsd: "liquidityUsd" in overrides ? overrides.liquidityUsd ?? null : "1000",
    volume24hUsd: "volume24hUsd" in overrides ? overrides.volume24hUsd ?? null : "50",
    tradeCount: overrides.tradeCount ?? 3,
    trades24h: "trades24h" in overrides ? overrides.trades24h ?? null : 3,
    buys24h: overrides.buys24h ?? 2,
    sells24h: overrides.sells24h ?? 1,
    metricsCoverage: overrides.metricsCoverage ?? "complete",
    metricsAsOf: overrides.metricsAsOf ?? "2026-12-31T00:00:00.000Z",
    createdAt: overrides.createdAt ?? "2026-12-01T00:00:00.000Z",
    discoveredAt: overrides.discoveredAt ?? "2026-12-01T00:00:00.000Z",
    status: overrides.status ?? "active",
    change24hPct: overrides.change24hPct,
    windows: overrides.windows,
    freshness: overrides.freshness,
  };
}

check("CA normalization and asset href", () => {
  assert.equal(discoveryAssetAddress("not-an-address"), null);
  assert.equal(discoveryAssetAddress(`  ${TOKEN.toUpperCase().replace("0X", "0x")}  `), TOKEN);
  assert.equal(discoveryAssetHref(TOKEN), `/discovery/assets/${TOKEN}`);
});

check("missing supply stays unavailable", () => {
  assert.equal(presentAssetSupply(null, 18).kind, "unavailable");
  assert.equal(presentAssetSupply("1000", null).kind, "unavailable");
  assert.equal(presentAssetSupply("1000000000000000000", 18).kind, "value");
});

check("incomplete 24h coverage withholds trades and volume totals", () => {
  const incomplete = row({ poolId: POOL_A, venueId: "uniswap-v2", metricsCoverage: "incomplete", trades24h: 9, volume24hUsd: "12" });
  assert.equal(presentTrades24h(incomplete).kind, "unavailable");
  assert.equal(presentCompleteUsdSum([incomplete], "volume24hUsd").kind, "unavailable");
});

check("token USD totals withhold when any pool is missing the figure", () => {
  const a = row({ poolId: POOL_A, venueId: "uniswap-v2", liquidityUsd: "100", volume24hUsd: "10" });
  const b = row({ poolId: POOL_B, venueId: "uniswap-v4", liquidityUsd: null, volume24hUsd: "5" });
  assert.equal(presentCompleteUsdSum([a, b], "liquidityUsd").kind, "unavailable");
  const vol = presentCompleteUsdSum([a, { ...b, liquidityUsd: "1" }], "volume24hUsd");
  assert.equal(vol.kind, "value");
  if (vol.kind === "value") assert.equal(vol.value, "15");
});

check("V3 null liquidity is not treated as zero in a token total", () => {
  const v3 = row({ poolId: POOL_A, venueId: "uniswap-v3", liquidityUsd: null });
  assert.equal(presentCompleteUsdSum([v3], "liquidityUsd").kind, "unavailable");
});

check("complete trade sum adds only reported counts", () => {
  const a = row({ poolId: POOL_A, venueId: "uniswap-v2", trades24h: 2 });
  const b = row({ poolId: POOL_B, venueId: "uniswap-v4", trades24h: 5 });
  const sum = presentCompleteTradeSum([a, b]);
  assert.equal(sum.kind, "value");
  if (sum.kind === "value") assert.equal(sum.value, 7);
  assert.equal(presentCompleteTradeSum([a, row({ poolId: POOL_B, venueId: "uniswap-v4", trades24h: null })]).kind, "unavailable");
});

check("chart pool uses explicit marketKey and does not rank by liquidity", () => {
  const low = row({ poolId: POOL_A, venueId: "uniswap-v2", liquidityUsd: "1" });
  const high = row({ poolId: POOL_B, venueId: "uniswap-v4", liquidityUsd: "9999" });
  assert.equal(selectChartMarket([low, high], null)?.marketKey, low.marketKey);
  assert.equal(selectChartMarket([low, high], high.marketKey)?.marketKey, high.marketKey);
  assert.equal(selectChartMarket([low, high], "4663:uniswap-v4:" + POOL_B)?.poolId, POOL_B);
  assert.equal(selectChartMarket([low, high], "not-a-pool"), null);
  assert.equal(selectChartMarket([low, high], "4663:uniswap-v2:0xdddddddddddddddddddddddddddddddddddddddd"), null);
  assert.equal(selectChartMarket([], null), null);
  assert.match(ASSET_REQUESTED_POOL_MISSING_REASON, /No other pool's candles or trades were substituted/);
  const workspace = read("components/terminal/discovery-asset-workspace.tsx");
  assert.match(workspace, /Requested pool is not indexed for this token/);
  assert.match(workspace, /ASSET_REQUESTED_POOL_MISSING_REASON/);
  assert.match(workspace, /requestedPoolMissing/);
});

check("24h change and windows stay unavailable when the asset payload omits them", () => {
  const bare = row({ poolId: POOL_A, venueId: "uniswap-v2" });
  assert.equal(presentChange24h(bare).kind, "unavailable");
  assert.equal(windowsMissingOnAssetPayload(bare), true);
  assert.match(ASSET_WINDOWS_MISSING_REASON, /asset payload/);
});

check("DEX labels come from venue ids", () => {
  const labels = uniqueVenueLabels([
    row({ poolId: POOL_A, venueId: "uniswap-v2" }),
    row({ poolId: POOL_B, venueId: "uniswap-v4" }),
    row({ poolId: "0xcccccccccccccccccccccccccccccccccccccccc", venueId: "uniswap-v2" }),
  ]);
  assert.deepEqual(labels, ["Uniswap V2", "Uniswap V4"]);
  assert.equal(presentPoolDex({ venueId: "unknown-venue", venueName: null, classification: "UNISWAP_V3" }), "Uniswap V3");
  assert.equal(presentPoolDex({ venueId: "", venueName: null, classification: null }), DEX_UNAVAILABLE_LABEL);
  assert.equal(DEX_UNAVAILABLE_LABEL, "DEX unavailable");
  const workspace = read("components/terminal/discovery-asset-workspace.tsx");
  const markets = read("components/terminal/discovery-asset-markets.tsx");
  const pool = read("components/terminal/market-workspace.tsx");
  assert.match(workspace, /DEX identification is unavailable for the indexed pools\. No venue was invented\./);
  assert.match(markets, /presentPoolDex\(row\)/);
  assert.doesNotMatch(markets, /VenueBadge/);
  assert.match(pool, /presentPoolDex\(m\)/);
  assert.match(pool, /presentPoolDex\(r\)/);
  assert.doesNotMatch(pool, /\{m\.venueName\}/);
  assert.doesNotMatch(pool, /\{r\.venueName\}/);
});

check("token metadata status is worded without claiming verification", () => {
  assert.match(presentAssetMetadataStatus("RESOLVED"), /not an endorsement/);
  assert.match(presentAssetMetadataStatus("FAILED"), /could not be read/);
  assert.equal(presentAssetMetadataStatus(""), "Metadata status unavailable");
  assert.doesNotMatch(presentAssetMetadataStatus("RESOLVED"), /verified|safe|audited/i);
  const workspace = read("components/terminal/discovery-asset-workspace.tsx");
  assert.match(workspace, /presentAssetMetadataStatus/);
});

check("token page consumes the asset API and pool candle API, not mocks", () => {
  const page = read("app/(public)/discovery/assets/[address]/page.tsx");
  const workspace = read("components/terminal/discovery-asset-workspace.tsx");
  const markets = read("components/terminal/discovery-asset-markets.tsx");
  assert.match(page, /DiscoveryAssetWorkspace/);
  assert.match(workspace, /\/api\/discovery\/assets\//);
  assert.match(workspace, /DiscoveryMarketChart/);
  assert.match(workspace, /emptyDetail=\{<TokenEmptyChartFacts market=\{chartMarket\} \/>\}/);
  assert.match(workspace, /A missing candle history does not prove that the pool never traded/);
  assert.match(workspace, /These facts are from the selected indexed pool, not a token-level chart/);
  assert.match(workspace, /Pool created time unavailable/);
  const chart = read("components/discovery/discovery-chart.tsx");
  assert.match(chart, /No chart data/);
  assert.match(chart, /No indexed candles in the retained window/);
  assert.match(chart, /Indexed candles could not be loaded. DEXOMO did not substitute a price series/);
  assert.match(chart, /Could not refresh indexed candles. Showing the last indexed read. No prices were substituted/);
  assert.match(workspace, /DiscoveryAssetNav/);
  assert.match(workspace, /DiscoveryAssetTrades/);
  assert.match(workspace, /Requested pool is not indexed for this token/);
  assert.match(workspace, /No trades for the requested pool/);
  assert.match(workspace, /chainId=\{ROBINHOOD_CHAIN_ID\}/);
  const trades = read("components/terminal/discovery-asset-trades.tsx");
  assert.match(trades, /fetchDiscoverySwaps/);
  assert.match(trades, /ASSET_TOKEN_TRADES_MISSING_REASON/);
  assert.match(trades, /ASSET_NO_MARKET_TRADES_REASON/);
  assert.match(trades, /No indexed trades for this pool\. That is not proof it never traded on-chain\./);
  assert.match(trades, /Could not refresh trades\. Showing the last indexed read\. No trades were invented\./);
  assert.match(trades, /Could not load more trades\. Existing rows were kept\. No trades were invented\./);
  assert.match(trades, /USD value unavailable\. This trade has no indexed USD price\./);
  assert.match(trades, /Wallet unavailable for this trade\./);
  assert.match(trades, /isError && !data/);
  assert.match(trades, /isError && Boolean\(data\)/);
  assert.match(ASSET_TOKEN_TRADES_MISSING_REASON, /not a blended token history/);
  assert.match(ASSET_NO_MARKET_TRADES_REASON, /no pool trade tape was requested/);
  assert.doesNotMatch(trades, /fixtureNotice|visualFixture|mock trades/i);
  assert.match(workspace, /presentCompleteUsdSum/);
  assert.match(workspace, /DiscoveryAssetRecoveryNav/);
  assert.match(workspace, /Requested contract/);
  assert.match(workspace, /Requested value/);
  assert.match(workspace, /Refresh indexed figures/);
  assert.match(workspace, /Loading\. No token figures are filled in while this waits\./);
  assert.match(workspace, /Showing the last indexed read\. No figures were filled in\./);
  assert.match(workspace, /isError && !data/);
  assert.match(workspace, /isError && !data && \(status === 404 \|\| status === 400\)/);
  assert.match(workspace, /refetchInterval: 15_000/);
  assert.match(workspace, /← Terminal/);
  assert.match(workspace, /href="\/discovery"/);
  assert.match(markets, /presentLiquidityUsd/);
  assert.match(markets, /layout="adaptive"/);
  assert.match(markets, /focus-visible:outline-pf-accent/);
  assert.doesNotMatch(markets, /layout="scroll"/);
  assert.match(markets, /screenerRowTokenHref\(row\.quote\.address\)/);
  assert.match(markets, /header: "Quote"/);
  assert.doesNotMatch(workspace, /liquidityUsd \?\? 0/);
  assert.doesNotMatch(`${workspace}\n${markets}`, /volume24hUsd \?\? 0/);
  assert.doesNotMatch(`${workspace}\n${markets}`, /fixtureNotice|visualFixture|mock/i);
  const loading = read("app/(public)/discovery/assets/[address]/loading.tsx");
  assert.match(loading, /← Terminal/);
  const graph = read("app/(public)/discovery/assets/[address]/graph/page.tsx");
  assert.match(graph, /discoveryAssetHref/);
  assert.match(graph, /Pair Graph unavailable/);
});

check("trade history load-more failure stays honest and retryable", () => {
  const workspace = read("components/terminal/market-workspace.tsx");
  assert.match(workspace, /Could not load more trades\. Existing rows were kept\. No trades were invented\./);
  assert.doesNotMatch(workspace, /min-w-\[36rem\]/);
  assert.doesNotMatch(workspace, /min-w-\[24rem\]/);
  const assetTrades = read("components/terminal/discovery-asset-trades.tsx");
  assert.doesNotMatch(assetTrades, /min-w-\[36rem\]/);
  assert.match(assetTrades, /w-full min-w-0 whitespace-nowrap/);
  assert.match(workspace, /onClick=\{\(\) => void loadMore\(\)\}/);
  assert.match(workspace, /No indexed trades for this pool\. That is not proof it never traded on-chain\./);
  assert.match(workspace, /title="No indexed trades"/);
  assert.match(workspace, /Indexed trades for this pool/);
  assert.match(workspace, /USD value unavailable\. This trade has no indexed USD price\./);
  assert.match(workspace, /Wallet unavailable for this trade\./);
  assert.match(workspace, /focus-visible:outline-pf-accent/);
  assert.match(workspace, /Retry/);
});

check("chart loading and render failure stay honest and retryable", () => {
  const chart = read("components/discovery/discovery-chart.tsx");
  assert.match(chart, /Loading indexed candles\. No prices are shown until the request returns\./);
  assert.match(chart, /Chart rendering failed/);
  assert.match(chart, /no prices were substituted/);
  assert.match(chart, /this\.retry/);
  assert.match(chart, /Chart request failed/);
  assert.match(chart, /Could not refresh indexed candles\. Showing the last indexed read\. No prices were substituted\./);
  assert.match(chart, /const chartFailed = isError && !data/);
  assert.match(chart, /focus-visible:outline-pf-accent/);
  assert.match(chart, /const FOCUS_RING/);
  assert.match(chart, /\$\{FOCUS_RING\}/);
  assert.match(chart, /toolButton = `inline-flex h-7[\s\S]*\$\{FOCUS_RING\}`/);
  assert.doesNotMatch(chart, /fixtureNotice|visualFixture|mock candles/i);
});

check("overview unavailable boards can retry without inventing figures", () => {
  const overview = read("components/terminal/market-overview.tsx");
  assert.match(overview, /onRetry=\{\(\) => void trending\.refetch\(\)\}/);
  assert.match(overview, /onRetry=\{\(\) => void catalog\.refetch\(\)\}/);
  assert.match(overview, /No figures were filled in/);
  assert.match(overview, /Could not refresh this board\. Showing the last indexed read\. No figures were filled in\./);
  assert.match(overview, /Open board/);
  assert.match(overview, /hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">\s*Open board/);
  assert.match(overview, /Loading\. No figures are filled in while this waits\./);
  assert.match(overview, /stale=\{Boolean\(trending\.isError && trending\.data\)\}/);
  assert.match(overview, /unavailable=\{!trending\.data && !trending\.isLoading\}/);
  assert.doesNotMatch(overview, /unavailable=\{trending\.isError \|\|/);
  assert.doesNotMatch(overview, /liquidityUsd \?\? 0/);
});

check("WS3 leaves shared GlobalSearch and package.json unchanged", () => {
  const search = read("components/global-search.tsx");
  const pkg = read("package.json");
  assert.match(search, /scope", "terminal"|scope=terminal|terminalScope/);
  assert.match(search, /presentContractSearch/);
  assert.doesNotMatch(search, /Verified liquidity/);
  assert.doesNotMatch(pkg, /validate:ws3-market-terminal/);
});

check("pool header links the base token to Discovery asset detail", () => {
  const workspace = read("components/terminal/market-workspace.tsx");
  assert.match(workspace, /href=\{links\.researchHref\}/);
  assert.match(workspace, /discoveryAssetHref\(m\.quote\.address\)/);
  assert.match(workspace, /FOCUS_RING/);
  assert.match(workspace, /aria-label="Back to Terminal"/);
  assert.match(workspace, /Open token detail/);
  assert.match(workspace, /k="Token detail"/);
  const marketNav = read("components/terminal/market-recovery-nav.tsx");
  const marketPage = read("app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/page.tsx");
  const marketLoading = read("app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/loading.tsx");
  assert.match(workspace, /MarketRecoveryNav/);
  assert.match(marketNav, /aria-label="Market navigation"/);
  assert.match(marketNav, /focus-visible:outline-pf-accent/);
  assert.match(marketPage, /MarketRecoveryNav/);
  assert.match(marketPage, /Requested market/);
  assert.match(marketPage, /Fetching the indexed Discovery market\. No figures are filled in while this waits\./);
  assert.match(marketPage, /\(isError && !data\) \|\| !data/);
  assert.match(marketPage, /isError && !data && \(status === 404 \|\| status === 400\)/);
  assert.match(marketPage, /refreshFailed=\{isError\}/);
  assert.match(workspace, /Could not refresh this market\. Showing the last indexed read\. No figures were filled in\./);
  const ribbon = read("components/terminal/token-metric-ribbon.tsx");
  assert.match(ribbon, /data-metric-ledger/);
  assert.match(ribbon, /min-w-0 border-collapse pf-t-xs/);
  assert.doesNotMatch(ribbon, /min-w-\[36rem\]/);
  assert.match(marketLoading, /MarketRecoveryNav/);
  const discoveryLoading = read("app/(public)/discovery/loading.tsx");
  const compareLoading = read("app/(public)/discovery/compare/loading.tsx");
  const watchlistLoading = read("app/(public)/discovery/watchlist/loading.tsx");
  assert.match(discoveryLoading, /← Terminal/);
  assert.match(discoveryLoading, /focus-visible:outline-pf-accent/);
  assert.match(compareLoading, /← Markets/);
  assert.match(compareLoading, /href="\/discovery"/);
  assert.match(compareLoading, /focus-visible:outline-pf-accent/);
  assert.match(watchlistLoading, /focus-visible:outline-pf-accent/);
  const assetLoading = read("app/(public)/discovery/assets/[address]/loading.tsx");
  assert.match(assetLoading, /focus-visible:outline-pf-accent/);
  assert.match(watchlistLoading, /← Terminal/);
  assert.match(watchlistLoading, /href="\/discovery"/);
});

check("screener CA search opens token detail without inventing a hit", () => {
  assert.equal(screenerTokenAddress("USDG"), null);
  assert.equal(screenerTokenAddress(`0x${"aa".repeat(32)}`), null);
  assert.equal(screenerTokenAddress(TOKEN), TOKEN);
  assert.equal(screenerTokenHref(TOKEN), `/discovery/assets/${TOKEN}`);
  assert.equal(screenerRowTokenHref(null), null);
  const page = read("app/(public)/discovery/page.tsx");
  const screener = read("components/terminal/market-screener.tsx");
  assert.match(page, /screenerTokenAddress/);
  assert.match(page, /discoveryAssetHref\(token\)/);
  assert.match(page, /href\(\{ q: draft\.trim\(\) \|\| undefined \}\)/);
  assert.match(page, /screenerTokenAddress\(draft\) \? "Open token" : "Search"/);
  assert.match(page, /Search symbol, name, contract, or pool/);
  assert.match(page, /Open token detail/);
  assert.match(page, /href="\/discovery\/watchlist" className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline/);
  assert.match(page, /Discovery status unavailable\. Coverage counts stay blank\. No totals were filled in\./);
  assert.match(page, /status\.refetch\(\)/);
  assert.match(page, /Showing the last indexed read\. No figures were filled in\./);
  assert.match(page, /unavailable=\{!catalogSettled && !isLoading\}/);
  assert.match(page, /focus-visible:outline-pf-accent/);
  assert.match(page, /Loading\. No market figures are filled in while this waits\./);
  assert.match(page, /Keep the last successful empty-catalog read, including after a failed refresh/);
  assert.doesNotMatch(page, /indexingEmpty = catalogSettled && !isLoading && !isError/);
  assert.match(screener, /Could not load Robinhood Chain pools\. No figures were filled in\./);
  assert.match(screener, /layout="adaptive"/);
  assert.match(screener, /focus-visible:outline-pf-accent/);
  assert.doesNotMatch(screener, /layout="scroll"/);
  assert.doesNotMatch(screener, /minWidth="93rem"/);
  assert.match(screener, /screenerRowTokenHref/);
  assert.match(screener, /screenerRowTokenHref\(row\.quote\.address\)/);
  assert.match(screener, /header: "Token"/);
  assert.match(screener, /header: "Quote"/);
  assert.match(screener, /Open \$\{baseSymbol\} token detail/);
  assert.match(screener, /Open \$\{quoteSymbol\} quote token detail/);
  assert.match(screener, /\{baseSymbol\}/);
  assert.match(screener, /\{quoteSymbol\}/);
  assert.doesNotMatch(screener, />\s*Token\s*</);
  assert.doesNotMatch(screener, />\s*Quote\s*</);
  assert.match(screener, /Open token detail/);
  assert.match(screener, /presentPoolDex\(row\)/);
  assert.doesNotMatch(screener, /venueLabel\(row\.venueId, row\.venueName\)/);
  assert.doesNotMatch(`${page}\n${screener}`, /fixtureNotice|visualFixture|mock/i);
});

check("compare contract search opens token detail and keeps pool columns", () => {
  const compare = read("components/terminal/market-compare.tsx");
  assert.match(compare, /screenerTokenAddress/);
  assert.match(compare, /href="\/discovery"/);
  assert.match(compare, /aria-label="Compare navigation"/);
  assert.match(compare, /Open Screener/);
  assert.match(compare, /Discovery market comparison/);
  assert.match(compare, /scope="col"/);
  assert.match(compare, /scope="row"/);
  assert.match(compare, /Open token detail/);
  assert.match(compare, /action=\{/);
  assert.match(compare, /tokenHref \? "Open token" : "Add key"/);
  assert.match(compare, /screenerRowTokenHref/);
  assert.match(compare, /screenerRowTokenHref\(market\.quote\.address\)/);
  assert.match(compare, /discoveryMarketHref\(market\)/);
  assert.match(compare, /Open pool/);
  assert.match(compare, /\$\{market\.pair\}, open market/);
  assert.match(compare, /screenerRowTokenHref\(market\?\.quote\.address\)/);
  assert.match(compare, /market\.base\.symbol\?\.trim\(\) \|\| "Token"/);
  assert.match(compare, /market\.quote\.symbol\?\.trim\(\) \|\| "Quote"/);
  assert.match(compare, /market\?\.base\.symbol\?\.trim\(\) \|\| "Token"/);
  assert.match(compare, /market\?\.quote\.symbol\?\.trim\(\) \|\| "Quote"/);
  assert.match(compare, /min-w-0 overflow-x-auto/);
  assert.doesNotMatch(compare, /min-w-\[40rem\]/);
  assert.match(compare, /No markets were invented/);
  assert.match(compare, /search\.refetch\(\)/);
  assert.match(compare, /slot\.query\.refetch\(\)/);
  assert.match(compare, /Could not refresh compared markets\. Showing the last indexed read\. No figures were filled in\./);
  assert.match(compare, /Could not refresh search\. Showing the last indexed read\. No markets were invented\./);
  assert.match(compare, /FOCUS_RING/);
  assert.match(compare, /break-all hover:underline \$\{FOCUS_RING\}/);
  assert.match(compare, /Searching indexed markets\. No markets are filled in while this waits\./);
  const comparePage = read("app/(public)/discovery/compare/page.tsx");
  assert.match(comparePage, /Loading\. No comparison figures are filled in while this waits\./);
  assert.match(compare, /slot\.query\.isError && slot\.query\.data\?\.market/);
  assert.doesNotMatch(compare, /cellsFor\(slot\.query\.data\?\.market, slot\.query\.isLoading, slot\.query\.isError\)/);
  assert.match(compare, /CompareChartSlot/);
  assert.match(compare, /CompareChartMissing/);
  const compareGate = read("components/terminal/compare-chart-gate.tsx");
  assert.match(compareGate, /Candle history was not treated as an empty pool/);
  assert.match(compareGate, /Fetching the indexed compared market before requesting candles/);
  assert.match(compare, /market=\{market\}/);
  assert.match(compare, /<CompareChartSlot/);
  assert.match(compare, /if \(!market\)/);
  assert.doesNotMatch(compare, /fixtureNotice|visualFixture|mock/i);
});

check("watchlist contract search opens token detail and keeps pool saves", () => {
  const page = read("app/(public)/discovery/watchlist/page.tsx");
  assert.match(page, /screenerTokenAddress/);
  assert.match(page, /href="\/discovery"/);
  assert.match(page, /aria-label="Watchlist navigation"/);
  assert.match(page, /Open token detail/);
  assert.match(page, /tokenHref \? \(/);
  assert.match(page, /Open Screener/);
  assert.match(page, /Saved Discovery markets/);
  assert.match(page, /data-watchlist-rowlink/);
  assert.match(page, /onWatchlistBodyKeyDown/);
  assert.match(page, /ArrowDown/);
  assert.match(page, /ArrowUp/);
  assert.match(page, /scope="col"/);
  assert.match(page, /screenerRowTokenHref/);
  assert.match(page, /screenerRowTokenHref\(market\.quote\.address\)/);
  assert.match(page, /discoveryMarketHref\(market\)/);
  assert.match(page, /\$\{market\.pair\}, open market/);
  assert.match(page, /screenerRowTokenHref\(market\?\.quote\.address\)/);
  assert.match(page, /\{baseSymbol\}/);
  assert.match(page, /\{quoteSymbol\}/);
  assert.match(page, /min-w-0 overflow-x-auto border border-pf-line/);
  assert.doesNotMatch(page, /min-w-\[36rem\]/);
  assert.match(page, /watchlist\.toggle/);
  assert.match(page, /type="submit"/);
  assert.match(page, /tokenHref \? "Open token" : "Search"/);
  assert.match(page, /Search symbol, name, contract, or pool to save/);
  assert.match(page, /No saved markets/);
  assert.match(page, /Nothing was invented/);
  assert.match(page, /search\.refetch\(\)/);
  assert.match(page, /query\.refetch\(\)/);
  assert.match(page, /Could not refresh search\. Showing the last indexed read\. No markets were invented\./);
  assert.match(page, /Could not refresh this saved market\. Showing the last indexed read\. No figures were filled in\./);
  assert.match(page, /query\.isError && market/);
  assert.match(page, /search\.isError && !search\.data/);
  assert.match(page, /focus-visible:outline-pf-accent/);
  assert.match(page, /FOCUS_RING/);
  assert.match(page, /hover:underline \$\{FOCUS_RING\}/);
  assert.match(page, /Searching indexed markets\. No markets are filled in while this waits\./);
  assert.match(page, /Loading\. No saved markets are filled in while this waits\./);
  assert.match(page, /Loading saved market names\. No figures are filled in while this waits\./);
  assert.doesNotMatch(page, /\{query\.isError \? " · unavailable" : ""\}/);
  assert.doesNotMatch(page, /fixtureNotice|visualFixture|mock/i);
});

check("overview rows link both base and quote tokens when addresses are valid", () => {
  const overview = read("components/terminal/market-overview.tsx");
  assert.match(overview, /discoveryAssetHref\(row\.base\?\.address\)/);
  assert.match(overview, /discoveryAssetHref\(row\.quote\?\.address\)/);
  assert.match(overview, /\{quoteSymbol\} token/);
  assert.match(overview, /presentPoolDex\(row\)/);
  assert.match(overview, /Open \$\{baseSymbol\} token detail/);
  assert.match(overview, /Open \$\{quoteSymbol\} quote token detail/);
  assert.match(overview, /open market/);
  assert.doesNotMatch(overview, /venueLabel\(row\.venueId, row\.venueName\)/);
  assert.equal(overviewAssetHref(QUOTE), `/discovery/assets/${QUOTE}`);
  assert.equal(overviewAssetHref("USDG"), null);
  assert.doesNotMatch(overview, /fixtureNotice|visualFixture|mock/i);
});

check("WS3 did not edit Discovery API route handlers", () => {
  const assetRoute = read("app/api/discovery/assets/[address]/route.ts");
  const searchRoute = read("app/api/search/route.ts");
  const candles = read("app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route.ts");
  assert.match(assetRoute, /getDiscoveryAsset/);
  assert.match(searchRoute, /discoveryOnlySearch/);
  assert.match(candles, /getDiscoveryCandles/);
});

check("missing contracts are documented instead of mocked", () => {
  const docs = read("docs/ws3-missing-api-contracts.md");
  assert.match(docs, /GET \/api\/discovery\/assets\/:address/);
  assert.match(docs, /windows/);
  assert.match(docs, /token-level OHLCV|Token-level candles/);
  assert.match(docs, /Token-level trades are not indexed|selected pool's retained swaps/);
  assert.match(docs, /holders/);
  assert.doesNotMatch(docs, /mock response used in UI/i);
});

console.log(`validate-ws3-market-terminal: ok (${checks} checks)`);
