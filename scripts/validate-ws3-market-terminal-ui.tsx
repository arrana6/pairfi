/**
 * WS3 token-detail table SSR checks. No browser, no network.
 * Run: node --import tsx scripts/validate-ws3-market-terminal-ui.tsx
 */
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DiscoveryMarketRow } from "../hooks/use-api";
import { DiscoveryAssetMarkets } from "../components/terminal/discovery-asset-markets";
import { MarketScreener } from "../components/terminal/market-screener";
import { MarketRecoveryNav } from "../components/terminal/market-recovery-nav";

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

const screenerHtml = renderToStaticMarkup(
  h(MarketScreener, {
    markets: [v2],
    query: TOKEN,
  }),
);
assert.match(screenerHtml, /\/discovery\/assets\/0x1111111111111111111111111111111111111111/);
assert.match(screenerHtml, /\/discovery\/assets\/0x2222222222222222222222222222222222222222/);
assert.match(screenerHtml, />Token</);
assert.match(screenerHtml, />Quote</);
assert.match(screenerHtml, /aria-label="Open TEST token detail"/);
assert.match(screenerHtml, /aria-label="Open USDG quote token detail"/);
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

const marketNav = renderToStaticMarkup(h(MarketRecoveryNav));
assert.match(marketNav, /← Terminal/);
assert.match(marketNav, /href="\/discovery"/);
assert.match(marketNav, /aria-label="Market navigation"/);

console.log("validate-ws3-market-terminal-ui: ok");
