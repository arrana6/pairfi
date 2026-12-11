/**
 * Public V1 native-core checks. No chain writes, no discovery deletion.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { aggregateOhlcv } from "@/lib/chart/ohlcv";
import { PUBLIC_CHART_INTERVALS } from "@/lib/chart/config";
import { chartHistory } from "@/lib/chart/history";
import { percentChange } from "@/lib/home/change";
import { publicMarketStatusLabel, PUBLIC_COPY } from "@/lib/home/public-copy";
import { mergeNativeHomeDisplay, nativeHomeRowNeedsSummary } from "@/lib/home/native-public";
import { curveGraduationProgress, overviewLiquidityUsd } from "@/lib/markets/stats";
import { formatPercent, formatUsd } from "@/lib/format";
import { amountOutMinimum, slippagePercentToBps } from "@/lib/trading/v4/slippage";

const ROOT = resolve(process.cwd());
const read = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");

function testDiscoveryParked() {
  const header = read("components/site-header.tsx");
  const shellNav = read("lib/product/shell-nav.ts");
  assert.doesNotMatch(header, /href: "\/(compare|categories|narratives|leaderboard|analytics|discovery)"/);
  assert.match(shellNav, /label: "Markets"/);
  assert.match(header, /SHELL_NAV/);
  const home = read("components/home-markets.tsx");
  assert.match(home, /DEXOMO MARKETS/);
  assert.doesNotMatch(home, /Live Robinhood Markets|discoveryError|Uniswap V4/);
  assert.match(home, /<QueryStatus view=\{view\} label="DEXOMO markets"/);
  assert.match(home, /No DEXOMO markets match these filters\./);
  const search = read("app/api/search/route.ts");
  assert.match(search, /nativeOnly: true/);
  assert.match(search, /mergeDiscoverySearch/);
  assert.equal(existsSync(resolve(ROOT, "lib/discovery/engine.ts")), true);
  assert.equal(existsSync(resolve(ROOT, "lib/home/markets.ts")), true);
  assert.equal(existsSync(resolve(ROOT, "app/(public)/discovery/page.tsx")), true);
  assert.match(read("lib/home/search.ts"), /mergeDiscoverySearch/);
  assert.match(read("lib/data/service.ts"), /options\.discovery/);
}

function testHomepageColumns() {
  const home = read("components/home-markets.tsx");
  for (const label of ["Pair", "Price", "24H", "Liquidity", "Vol 24H", "Trades", "Status"]) {
    assert.match(home, new RegExp(`>${label}<`));
  }
  assert.match(read("lib/home/native-public.ts"), /listPublicNativeMarkets/);
  assert.doesNotMatch(read("app/api/home/markets/route.ts"), /listHomeMarkets/);
  assert.equal(publicMarketStatusLabel("ACTIVE_CURVE"), "Bonding Curve");
  assert.equal(publicMarketStatusLabel("GRADUATING"), "Graduating");
  assert.equal(publicMarketStatusLabel("GRADUATED"), "Graduated");
  const dropped = { source: "pairfi", change24hPct: null, metricsAsOf: null };
  assert.equal(nativeHomeRowNeedsSummary(dropped), true);
  const filled = mergeNativeHomeDisplay(dropped, { status: "ACTIVE_CURVE", change24h: 0 });
  assert.equal(filled.statusLabel, "Bonding Curve");
  assert.equal(filled.change24hPct, "0");
  assert.equal(formatPercent(filled.change24hPct), "0.00%");
  const liveRow = { source: "pairfi", change24hPct: null, metricsAsOf: null, metricsCoverage: "complete" };
  const fromSummary = mergeNativeHomeDisplay(liveRow, { status: "ACTIVE_CURVE", change24h: "0" });
  assert.equal(fromSummary.statusLabel, "Bonding Curve");
  assert.equal(fromSummary.change24hPct, "0");
  const missingReturn = mergeNativeHomeDisplay(liveRow, { status: "ACTIVE_CURVE", change24h: null });
  assert.equal(missingReturn.statusLabel, "Bonding Curve");
  assert.equal(missingReturn.change24hPct, null);
  assert.equal(mergeNativeHomeDisplay(dropped, { status: "GRADUATING", change24h: null }).change24hPct, null);
  assert.equal(mergeNativeHomeDisplay(dropped, { status: "GRADUATED", change24h: 1.5 }).statusLabel, "Graduated");
  const resolved = { change24hPct: null, metricsAsOf: "2026-09-28T00:00:00.000Z", status: "ACTIVE_CURVE", statusLabel: "Bonding Curve" };
  assert.equal(nativeHomeRowNeedsSummary(resolved), false);
  assert.equal(mergeNativeHomeDisplay(resolved, { status: "ACTIVE_CURVE", change24h: 4 }).change24hPct, null);
}

function testPriceAnd24h() {
  assert.equal(formatUsd("1.25", false).includes("$") || formatUsd("1.25", false).length > 0, true);
  assert.equal(percentChange("2", "3"), "50");
  assert.equal(percentChange(null, "3"), null);
  assert.match(formatPercent("12.5"), /12\.50%/);
  const liq = overviewLiquidityUsd({
    status: "ACTIVE_CURVE",
    storedLiquidityUsd: "0",
    realQuoteReserve: "1000000000000000000",
    quoteDecimals: 18,
    quoteUsd: "2",
  });
  assert.match(liq, /^2(\.0+)?$/);
}

function testChartAndTrades() {
  assert.deepEqual([...PUBLIC_CHART_INTERVALS], ["5m", "15m", "1h", "4h", "1d"]);
  const candles = aggregateOhlcv(
    [
      { timestamp: "2026-09-01T00:01:00.000Z", priceQuote: "1", priceUsd: "2", valueUsd: "10" },
      { timestamp: "2026-09-01T01:05:00.000Z", priceQuote: "3", priceUsd: "6", valueUsd: "4" },
    ],
    "1h",
  );
  assert.equal(candles.length, 2);
  assert.equal(candles[0]?.o, "1");
  assert.equal(candles[1]?.c, "3");
  assert.equal(chartHistory({ candleCount: 0, indexedTrades: 0, fetchedTrades: 0 }), "empty");
  assert.equal(chartHistory({ candleCount: 2, indexedTrades: 10, fetchedTrades: 2 }), "partial");
  assert.equal(chartHistory({ candleCount: 2, indexedTrades: 2, fetchedTrades: 2 }), "complete");
  assert.match(read("components/price-chart.tsx"), /PUBLIC_COPY.partialHistory/);
  assert.match(read("components/price-chart.tsx"), /emptyChartMessage\(/);
  assert.match(read("lib/chart/public-state.ts"), /No chart history for this interval\./);
  assert.match(read("app/(public)/pairs/[pairId]/page.tsx"), /No trades yet/);
  assert.match(read("lib/data/service.ts"), /Curve fills and later V4/);
}

function testGraduationAndQuotes() {
  assert.equal(curveGraduationProgress({
    status: "ACTIVE_CURVE",
    realQuoteReserve: "25000",
    graduationTarget: "50000",
    tokensSold: "0",
    curveSupply: "100",
  }), 0.5);
  assert.equal(curveGraduationProgress({
    status: "GRADUATED",
    realQuoteReserve: "1",
    graduationTarget: "2",
    tokensSold: "0",
    curveSupply: "1",
  }), 1);
  assert.match(read("components/pair-top-stats.tsx"), /Remaining/);
  assert.match(read("components/pair-top-stats.tsx"), /same token continues/);
  const launch = read("components/launch-wizard.tsx");
  assert.match(launch, /STEPS = \["Token", "Pair", "Review"\]/);
  assert.match(launch, /Save token details/);
  assert.match(launch, /AssetSelector/);
  assert.doesNotMatch(launch, /0x7943e237c7F95DA44E0301572D358911207852Fa/);
  assert.doesNotMatch(launch, /0x7E955252E15c84f5768B83c41a71F9eba181802F/);
  const assets = read("contracts/deployments/46630.test-assets.json");
  assert.match(assets, /0x7943e237c7F95DA44E0301572D358911207852Fa/);
  assert.match(assets, /0x7E955252E15c84f5768B83c41a71F9eba181802F/);
  assert.match(read("components/asset-selector.tsx"), /source: "registry"/);
}

function testTradePrepAndCreator() {
  assert.equal(slippagePercentToBps(1), 100n);
  assert.equal(amountOutMinimum(10_000n, 100n), 9_900n);
  const panel = read("components/trading-panel.tsx");
  assert.match(panel, /functionName: "buy"/);
  assert.match(panel, /functionName: "sell"/);
  assert.match(panel, /amountOutMinimum/);
  assert.match(panel, /PUBLIC_COPY.walletRequired/);
  assert.match(panel, /PUBLIC_COPY.wrongNetwork/);
  assert.match(panel, /"Buy" : "Sell"/);
  const detail = read("app/(public)/pairs/[pairId]/page.tsx");
  for (const tab of ["Overview", "Token", "Creator", "Market", "Contracts"]) assert.match(detail, new RegExp(`>${tab}<`));
  assert.match(detail, /TradingPanel/);
  assert.match(detail, /My Launches/);
  assert.match(detail, /Creator Dashboard/);
  assert.match(detail, /does not determine ownership/);
  assert.match(detail, /Secondary pairs/);
  assert.match(detail, /does not mint more supply/);
  const creator = read("app/(public)/creator/page.tsx");
  assert.match(creator, /My Launches/);
  assert.match(creator, /claimCreatorFees/);
  assert.match(creator, /data.wallet.toLowerCase\(\) !== address.toLowerCase\(\)/);
  assert.match(read("components/creator-access.tsx"), /My Launches/);
  assert.doesNotMatch(read("app/(public)/portfolio/page.tsx"), /lib\/discovery/);
  assert.match(read("app/api/launch/metadata/route.ts"), /Metadata unavailable/);
  assert.equal(PUBLIC_COPY.metadataUnavailable, "Metadata unavailable");
}

function testDocs() {
  const docs = read("components/public-docs.tsx");
  assert.match(docs, /Coming later \/ post-launch/);
  assert.match(docs, /not part of public V1|not active V1 functionality/);
  assert.doesNotMatch(docs, /External Robinhood markets<\/strong> are discovered/);
  assert.match(docs, /Google login/);
  assert.match(docs, /creator identity is always the on-chain wallet address/i);
}

function main() {
  testDiscoveryParked();
  testHomepageColumns();
  testPriceAnd24h();
  testChartAndTrades();
  testGraduationAndQuotes();
  testTradePrepAndCreator();
  testDocs();
  console.log("validate-native-v1-core: PASS");
}

main();
