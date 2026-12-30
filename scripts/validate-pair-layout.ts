/**
 * Pair detail layout + public fee presentation + position-accounting preservation.
 * Source-level checks so this milestone cannot silently reintroduce the old page structure.
 */
import "./gate/pair-identity";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.cwd());
const pairPage = readFileSync(resolve(root, "app/(public)/pairs/[pairId]/page.tsx"), "utf8");
const tokenPage = readFileSync(resolve(root, "app/(public)/tokens/[address]/page.tsx"), "utf8");
const adminFees = readFileSync(resolve(root, "app/admin/fees/page.tsx"), "utf8");
const tradingPanel = readFileSync(resolve(root, "components/trading-panel.tsx"), "utf8");
const chart = readFileSync(resolve(root, "components/price-chart.tsx"), "utf8");
const overview = readFileSync(resolve(root, "components/pair-top-stats.tsx"), "utf8");
const hero = readFileSync(resolve(root, "components/pair-hero.tsx"), "utf8");
const position = readFileSync(resolve(root, "components/your-position.tsx"), "utf8");
const accounting = readFileSync(resolve(root, "lib/position-accounting.ts"), "utf8");
const schema = readFileSync(resolve(root, "prisma/schema.prisma"), "utf8");

function executableSource(src: string) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/[^\n]*/gm, "$1");
}

function testMainPageStructure() {
  const heroAt = pairPage.indexOf("<PairHero");
  const marketAt = pairPage.indexOf("<PairMarketOverview");
  const chartAt = pairPage.indexOf("<PriceChart");
  const gradAt = pairPage.indexOf("<PairGraduationCard");
  const tabsAt = pairPage.indexOf("<Tabs defaultValue=\"overview\">");
  const relAt = pairPage.indexOf("<RelativePerformanceBlock");
  const analyticsAt = pairPage.indexOf("function AnalyticsPanel");
  assert.ok(heroAt >= 0 && marketAt > heroAt, "Market Overview must follow compact header");
  assert.ok(chartAt > marketAt, "Chart must sit below Market Overview");
  assert.ok(gradAt > chartAt, "Bonding Curve Progress must sit below the chart/trading grid");
  assert.ok(tabsAt > gradAt, "Lower tabs must follow Bonding Curve Progress");
  assert.ok(relAt > analyticsAt && analyticsAt >= 0, "Relative Performance must live in Analytics");
  assert.equal(pairPage.includes("PairPriceHero"), false, "standalone Current Price hero must be merged");
  assert.equal(pairPage.includes("PairMarketStrip"), false, "duplicate stats strip must be removed");
  assert.equal((pairPage.match(/<YourPosition/g) ?? []).length, 1, "Your Position lives once in the trading column");
  assert.equal((pairPage.match(/<TradingPanel/g) ?? []).length, 1, "Buy/Sell lives once in the trading column");
  const gridStart = pairPage.indexOf("data-pair-trading-grid");
  const col = pairPage.slice(pairPage.indexOf("data-pair-trade-col", gridStart), pairPage.indexOf("<PairGraduationCard", gridStart));
  assert.ok(col.indexOf("<TradingPanel") >= 0 && col.indexOf("<TradingPanel") < col.indexOf("<YourPosition"), "Buy/Sell must sit above Your Position");
  assert.match(pairPage, /data-pair-trading-grid/);
  assert.match(pairPage, /minmax\(0,1fr\)_minmax\(320px,330px\)/);
  assert.doesNotMatch(pairPage, /isConnected/);
  assert.doesNotMatch(pairPage, /SheetTrigger/);
}

function testPublicFeesRemoved() {
  for (const [name, src] of [
    ["pair page", pairPage],
    ["token page", tokenPage],
    ["about via pair page", pairPage],
  ] as const) {
    assert.equal(src.includes("Curve trading fee"), false, `${name} still discloses Curve trading fee`);
    assert.equal(src.includes("Creator share"), false, `${name} still discloses Creator share`);
    assert.equal(src.includes("Protocol share"), false, `${name} still discloses Protocol share`);
    assert.equal(src.includes("V2 LP fee (after graduation)"), false, `${name} still discloses V2 LP fee`);
  }
  assert.equal(pairPage.includes("afterGraduationFeeCopy"), false);
  assert.match(adminFees, /Creator share/);
  assert.match(adminFees, /Protocol share/);
  assert.match(adminFees, /Launch fee/);
  assert.match(tradingPanel, /label="Fee"/);
  assert.match(tradingPanel, /Minimum received/);
  assert.match(tradingPanel, /Price impact/);
}

function testOverviewDoesNotRepeatTopStats() {
  const overviewFn = pairPage.slice(pairPage.indexOf("function OverviewPanel"), pairPage.indexOf("function QuoteAssetHealth"));
  assert.equal(overviewFn.includes("FDV"), false);
  assert.equal(overviewFn.includes("24h volume"), false);
  assert.equal(overviewFn.includes("Current price"), false);
  assert.match(overviewFn, /Lifecycle/);
}

function testAboutProfile() {
  assert.match(pairPage, /TokenProjectCard/);
  assert.match(pairPage, /kicker">Token/);
  assert.match(pairPage, /kicker">Market/);
  assert.match(hero, /TokenSocialLinks/);
  assert.match(tokenPage, /TokenSocialLinks/);
  assert.doesNotMatch(hero, /Token CA|Bonding Curve CA/);
  assert.match(pairPage, /<Row k=\{IDENTITY_LABELS\.token\} v=\{<ExplorerLink value=\{m\.base\.address\} kind="token"/);
  assert.match(pairPage, /<Row k=\{IDENTITY_LABELS\.curve\} v=\{<ExplorerLink value=\{m\.bondingCurve\}/);
  assert.match(pairPage, /<Row k="Creator" v=\{<ExplorerLink value=\{m\.creator\}/);
  assert.match(pairPage, /<Row k="Creator wallet" v=\{<ExplorerLink value=\{m\.creator\}/);
  assert.match(pairPage, /<Row k="Token Contract" v=\{<ExplorerLink value=\{m\.base\.address\} kind="token" full/);
  assert.match(pairPage, /<Row k="Bonding Curve Address" v=\{<ExplorerLink value=\{m\.bondingCurve\} full/);
  const feesAt = pairPage.indexOf("function CreatorFees(");
  const feesEnd = pairPage.indexOf("\nfunction ", feesAt + 1);
  assert.ok(feesAt >= 0 && feesEnd > feesAt, "CreatorFees function body");
  const feesExecutable = executableSource(pairPage.slice(feesAt, feesEnd));
  assert.match(feesExecutable, /address\.toLowerCase\(\) === m\.creator\.toLowerCase\(\)/);
}

function testChartHeight() {
  assert.match(chart, /h-\[360px\]/);
  assert.match(chart, /lg:h-\[520px\]/);
  assert.match(chart, /DEFAULT_CHART_INTERVAL/);
  assert.match(chart, /DEFAULT_PRICE_CHART_STYLE/);
  assert.match(chart, /Candles/);
  assert.match(chart, /Line/);
  assert.match(chart, /CandleChart/);
  assert.doesNotMatch(chart, /uppercase/);
  assert.match(chart, /FDV/);
  assert.match(overview, /Current price/);
  assert.match(overview, /label="Volume"/);
  assert.match(overview, /last 24 hours/);
  assert.match(overview, /kicker">Graduation/);
  assert.match(overview, /kicker">Bonding curve progress/);
  assert.match(chart, /label: "FDV"/);
  assert.match(chart, /data-ohlc-header/);
  const candles = readFileSync(resolve(root, "components/candle-chart.tsx"), "utf8");
  assert.match(candles, /createPriceLine/);
}

function testPositionAccountingUntouched() {
  assert.match(position, /Cost basis/);
  assert.match(position, /Unrealized P&L/);
  assert.match(position, /Realized P&L/);
  assert.match(accounting, /export function computePairPosition/);
  assert.match(accounting, /weighted-average/);
}

function testTokenMetadataArchitecture() {
  assert.match(schema, /model TokenMetadata/);
  assert.match(schema, /website\s+String\?/);
  assert.match(schema, /github\s+String\?/);
  assert.match(schema, /telegram\s+String\?/);
  const launch = readFileSync(resolve(root, "components/launch-wizard.tsx"), "utf8");
  assert.match(launch, /Project links are optional/);
  for (const field of ["website", "x", "telegram", "discord", "github"] as const) {
    assert.match(launch, new RegExp(`key: "${field}"`));
  }
}

testMainPageStructure();
testPublicFeesRemoved();
testOverviewDoesNotRepeatTopStats();
testAboutProfile();
testChartHeight();
testPositionAccountingUntouched();
testTokenMetadataArchitecture();
console.log("validate-pair-layout: PASS");
