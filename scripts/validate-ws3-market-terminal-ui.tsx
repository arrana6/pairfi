/**
 * WS3 token-detail table SSR checks. No browser, no network.
 * Run: node --import tsx scripts/validate-ws3-market-terminal-ui.tsx
 */
import assert from "node:assert/strict";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DiscoveryMarketRow } from "../hooks/use-api";
import { DiscoveryAssetMarkets } from "../components/terminal/discovery-asset-markets";
import { DiscoveryAssetTradesView } from "../components/terminal/discovery-asset-trades";
import { MarketScreener } from "../components/terminal/market-screener";
import { MarketRecoveryNav } from "../components/terminal/market-recovery-nav";
import { CompareChartLoading, CompareChartMissing } from "../components/terminal/compare-chart-gate";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function renderUi(node: ReactNode) {
  return renderToStaticMarkup(h(QueryClientProvider, { client: queryClient }, node));
}

const TOKEN = "0x1111111111111111111111111111111111111111";
const QUOTE = "0x2222222222222222222222222222222222222222";

function row(partial: Partial<DiscoveryMarketRow> & Pick<DiscoveryMarketRow, "poolId" | "venueId" | "pair">): DiscoveryMarketRow {
  return {
    marketKey: `4663:${partial.venueId}:${partial.poolId}`,
    chainId: 4663,
    venueId: partial.venueId,
    venueName: partial.venueName ?? partial.venueId,
    classification: partial.classification ?? "UNISWAP_V2",
    pair: partial.pair,
    poolId: partial.poolId,
    poolAddress: partial.poolId.length === 42 ? partial.poolId : null,
    base: { address: TOKEN, symbol: "TEST", name: "Test" },
    quote: { address: QUOTE, symbol: "USDG", name: "USDG" },
    priceQuote: partial.priceQuote ?? "1.25",
    priceUsd: partial.priceUsd ?? "1.25",
    liquidity: null,
    liquidityUsd: partial.liquidityUsd ?? null,
    volume24hUsd: partial.volume24hUsd ?? null,
    tradeCount: 0,
    trades24h: partial.trades24h ?? null,
    buys24h: null,
    sells24h: null,
    metricsCoverage: partial.metricsCoverage ?? "complete",
    metricsAsOf: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    discoveredAt: "2026-12-01T00:00:00.000Z",
    status: "active",
  };
}

const v2 = row({
  poolId: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  venueId: "uniswap-v2",
  pair: "TEST/USDG",
  liquidityUsd: "1500",
  volume24hUsd: "80",
  trades24h: 4,
});
const v3 = row({
  poolId: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  venueId: "uniswap-v3",
  venueName: "Uniswap V3",
  classification: "UNISWAP_V3",
  pair: "TEST/WETH",
  liquidityUsd: null,
  volume24hUsd: null,
  trades24h: null,
  metricsCoverage: "incomplete",
  priceUsd: null,
  priceQuote: "0.5",
});

const html = renderToStaticMarkup(
  h(DiscoveryAssetMarkets, {
    markets: [v2, v3],
    chartMarketKey: v2.marketKey,
    onSelectChart: () => undefined,
  }),
);

assert.match(html, /Indexed pools for this token/);
assert.match(html, /data-layout="adaptive"/);
assert.match(html, /focus-visible:outline focus-visible:outline-2/);
assert.match(html, /focus-visible:outline-pf-accent/);
assert.match(html, /TEST/);
assert.match(html, /Uniswap V2|V2/);
assert.match(html, /Uniswap V3|V3/);
assert.match(html, /\$1,500|\$1500|1,500/);
assert.match(html, /USD not indexed|Liquidity/);
assert.doesNotMatch(html, /\$0\.00/);
assert.match(html, /\/discovery\/markets\/4663\/uniswap-v2\/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/);
assert.match(html, /Charting/);
assert.match(html, /Chart TEST\/WETH|Chart/);
assert.match(html, /\/discovery\/assets\/0x2222222222222222222222222222222222222222/);
assert.match(html, /USDG token/);
assert.match(html, /aria-label="Open USDG quote token detail"/);

const empty = renderToStaticMarkup(
  h(DiscoveryAssetMarkets, {
    markets: [],
    chartMarketKey: null,
    onSelectChart: () => undefined,
  }),
);
assert.match(empty, /TOKEN DISCOVERED/);
assert.doesNotMatch(empty, /\$0/);

const unknownDex = row({
  poolId: "0xcccccccccccccccccccccccccccccccccccccccc",
  venueId: "",
  venueName: "",
  classification: "",
  pair: "TEST/USDG",
  liquidityUsd: null,
  volume24hUsd: null,
  trades24h: null,
});
const unknownDexHtml = renderToStaticMarkup(
  h(DiscoveryAssetMarkets, {
    markets: [unknownDex],
    chartMarketKey: unknownDex.marketKey,
    onSelectChart: () => undefined,
  }),
);
assert.match(unknownDexHtml, /DEX unavailable/);
assert.doesNotMatch(unknownDexHtml, /pf-t-xs text-pf-fg-2">DEX</);
assert.doesNotMatch(unknownDexHtml, /\$0\.00/);

const screenerHtml = renderToStaticMarkup(
  h(MarketScreener, {
    markets: [v2],
    query: TOKEN,
  }),
);
assert.match(screenerHtml, /data-layout="adaptive"/);
assert.match(screenerHtml, /focus-visible:outline focus-visible:outline-2/);
assert.match(screenerHtml, /focus-visible:outline-pf-accent/);
assert.match(screenerHtml, /\/discovery\/assets\/0x1111111111111111111111111111111111111111/);
assert.match(screenerHtml, /\/discovery\/assets\/0x2222222222222222222222222222222222222222/);
assert.match(screenerHtml, />TEST</);
assert.match(screenerHtml, />USDG</);
assert.match(screenerHtml, /aria-label="Open TEST token detail"/);
assert.match(screenerHtml, /aria-label="Open USDG quote token detail"/);
assert.match(screenerHtml, /Uniswap V2/);
assert.doesNotMatch(screenerHtml, /\$0\.00/);

const screenerEmpty = renderToStaticMarkup(
  h(MarketScreener, {
    markets: [],
    query: TOKEN,
  }),
);
assert.match(screenerEmpty, /Open the token page for this contract/);
assert.match(screenerEmpty, /href="\/discovery\/assets\/0x1111111111111111111111111111111111111111"/);
assert.match(screenerEmpty, /Open token detail/);
assert.doesNotMatch(screenerEmpty, /\$0/);

const noMarketTrades = renderUi(
  h(DiscoveryAssetTradesView, {
    pair: null,
    poolHref: null,
    loading: false,
    failed: false,
    stale: false,
    swaps: [],
    hasMore: false,
    loadingMore: false,
    loadMoreError: null,
    onRetry: () => undefined,
    onLoadMore: () => undefined,
    baseSymbol: "TEST",
    quoteSymbol: "USDG",
    baseDecimals: 18,
    chainId: 4663,
    noMarket: true,
  }),
);
assert.match(noMarketTrades, /No indexed trades/);
assert.match(noMarketTrades, /no pool trade tape was requested/);
assert.doesNotMatch(noMarketTrades, /\$0/);

const emptyPoolTrades = renderUi(
  h(DiscoveryAssetTradesView, {
    pair: "TEST/USDG",
    poolHref: "/discovery/markets/4663/uniswap-v2/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    loading: false,
    failed: false,
    stale: false,
    swaps: [],
    hasMore: false,
    loadingMore: false,
    loadMoreError: null,
    onRetry: () => undefined,
    onLoadMore: () => undefined,
    baseSymbol: "TEST",
    quoteSymbol: "USDG",
    baseDecimals: 18,
    chainId: 4663,
    noMarket: false,
  }),
);
assert.match(emptyPoolTrades, /Token-level trades are not indexed/);
assert.match(emptyPoolTrades, /No indexed trades for this pool/);
assert.match(emptyPoolTrades, /Open pool trades/);
assert.doesNotMatch(emptyPoolTrades, /\$0/);
assert.doesNotMatch(emptyPoolTrades, /min-w-\[36rem\]/);

const failedTrades = renderUi(
  h(DiscoveryAssetTradesView, {
    pair: "TEST/USDG",
    poolHref: "/discovery/markets/4663/uniswap-v2/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    loading: false,
    failed: true,
    stale: false,
    swaps: [],
    hasMore: false,
    loadingMore: false,
    loadMoreError: null,
    onRetry: () => undefined,
    onLoadMore: () => undefined,
    baseSymbol: "TEST",
    quoteSymbol: "USDG",
    baseDecimals: 18,
    chainId: 4663,
    noMarket: false,
  }),
);
assert.match(failedTrades, /Trades could not load/);
assert.match(failedTrades, /No trades were invented/);
assert.match(failedTrades, /Retry/);

const missingMetricTrades = renderUi(
  h(DiscoveryAssetTradesView, {
    pair: "TEST/USDG",
    poolHref: "/discovery/markets/4663/uniswap-v2/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    loading: false,
    failed: false,
    stale: true,
    swaps: [
      {
        id: "swap-1",
        baseAmount: "1000000000000000000",
        quoteAmount: "1",
        priceUsd: null,
        txHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        timestamp: "2026-12-31T00:00:00.000Z",
        side: "BUY",
        priceQuote: "",
        trader: null,
      },
    ],
    hasMore: false,
    loadingMore: false,
    loadMoreError: null,
    onRetry: () => undefined,
    onLoadMore: () => undefined,
    baseSymbol: "TEST",
    quoteSymbol: "USDG",
    baseDecimals: 18,
    chainId: 4663,
    noMarket: false,
  }),
);
assert.match(missingMetricTrades, /Could not refresh trades/);
assert.match(missingMetricTrades, /USD value unavailable/);
assert.match(missingMetricTrades, /Wallet unavailable for this trade/);
assert.match(missingMetricTrades, /No indexed price for this trade/);
assert.match(missingMetricTrades, /w-full min-w-0 whitespace-nowrap/);
assert.doesNotMatch(missingMetricTrades, /min-w-\[36rem\]/);
assert.doesNotMatch(missingMetricTrades, /\$0\.00/);

const missingCompareChart = renderToStaticMarkup(
  h(CompareChartMissing, {
    notFound: true,
    onRetry: () => undefined,
  }),
);
assert.match(missingCompareChart, /Compared market not found/);
assert.match(missingCompareChart, /Candle history was not treated as an empty pool/);
assert.match(missingCompareChart, /Retry/);
assert.doesNotMatch(missingCompareChart, /No chart data/);
assert.doesNotMatch(missingCompareChart, /No indexed candles/);
assert.doesNotMatch(missingCompareChart, /\$0\.00/);

const loadingCompareChart = renderToStaticMarkup(h(CompareChartLoading));
assert.match(loadingCompareChart, /Fetching the indexed compared market before requesting candles/);
assert.doesNotMatch(loadingCompareChart, /No chart data/);

const marketNav = renderToStaticMarkup(h(MarketRecoveryNav));
assert.match(marketNav, /← Terminal/);
assert.match(marketNav, /href="\/discovery"/);
assert.match(marketNav, /aria-label="Market navigation"/);
assert.match(marketNav, /focus-visible:outline focus-visible:outline-2/);
assert.match(marketNav, /focus-visible:outline-pf-accent/);

console.log("validate-ws3-market-terminal-ui: ok");
