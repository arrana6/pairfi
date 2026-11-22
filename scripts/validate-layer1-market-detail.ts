/**
 * Layer 1 Agent D — market detail workspace checks.
 * Asserts: href shape via market-ref helpers; IntelligenceSlot mount; no DISCOVERY_CHART_INTERVALS / 1d in
 * Discovery terminal chart UI; workspace composition seams.
 *
 * Run: node --import tsx scripts/validate-layer1-market-detail.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DISCOVERY_CHAIN_ID,
  discoveryMarketHref,
  marketLinks,
  marketRefFrom,
} from "../lib/terminal/market-ref";
import { TERMINAL_CHART_INTERVALS } from "../lib/discovery/terminal-metrics";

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

check("discoveryMarketHref shape for V2 and V4 pool ids", () => {
  const v2 = marketRefFrom({
    chainId: DISCOVERY_CHAIN_ID,
    venueId: "uniswap-v2",
    poolId: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
  });
  assert.ok(v2);
  assert.equal(
    discoveryMarketHref(v2!),
    `/discovery/markets/${DISCOVERY_CHAIN_ID}/uniswap-v2/0xabcdefabcdefabcdefabcdefabcdefabcdefabcd`,
  );

  const v4 = marketRefFrom({
    chainId: "4663",
    venueId: "uniswap-v4",
    poolId: "0x" + "ab".repeat(32),
    poolManager: "0x1111111111111111111111111111111111111111",
  });
  assert.ok(v4);
  assert.equal(v4!.poolManager, "0x1111111111111111111111111111111111111111");
  const href = discoveryMarketHref(v4!);
  assert.equal(href, `/discovery/markets/4663/uniswap-v4/0x${"ab".repeat(32)}`);
  assert.doesNotMatch(href, /poolManager|11111111/);
});

check("marketLinks carries market / research / wallets Discovery hrefs", () => {
  const ref = marketRefFrom({
    chainId: 4663,
    venueId: "uniswap-v2",
    poolId: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
  })!;
  const links = marketLinks(ref, "0x2222222222222222222222222222222222222222");
  assert.equal(links.marketHref, discoveryMarketHref(ref));
  assert.equal(links.researchHref, "/discovery/assets/0x2222222222222222222222222222222222222222");
  assert.equal(links.walletsHref, "/discovery/assets/0x2222222222222222222222222222222222222222/graph");
});

check("market page uses Promise params + MarketWorkspace", () => {
  const page = read("app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/page.tsx");
  assert.match(page, /params:\s*Promise</);
  assert.match(page, /use\(params\)/);
  assert.match(page, /MarketWorkspace/);
  assert.match(page, /useDiscoveryMarket/);
});

check("market-workspace mounts MarketCommandCenter with Discovery hrefs; IntelligenceSlot via command center", () => {
  const src = read("components/terminal/market-workspace.tsx");
  assert.doesNotMatch(src, /from ["']@\/components\/terminal\/intelligence-slot["']/);
  assert.match(src, /MarketCommandCenter/);
  assert.match(src, /marketLinks|discoveryMarketHref|marketRefFrom/);
  assert.match(src, /marketHref:\s*links\.marketHref/);
  assert.match(src, /researchHref:\s*links\.researchHref/);
  assert.match(src, /walletsHref:\s*links\.walletsHref/);
  assert.match(src, /windows=\{windows\}/);
  assert.match(src, /freshness=\{freshness\}/);
  const command = read("components/terminal/market-command.tsx");
  assert.match(command, /IntelligenceSlot/);
  assert.match(command, /HunterPanels|windows=\{windows\}/);
  // Does not rewrite Ask PairFi / command internals.
  assert.doesNotMatch(src, /Ask PairFi about this market/);
  assert.doesNotMatch(src, /from ["']@\/components\/terminal\/market-command["'][\s\S]*function MarketCommand/);
});

check("workspace shows identity + window metrics honesty + retained history", () => {
  const src = read("components/terminal/market-workspace.tsx");
  assert.match(src, /DISCOVERY_CHAIN_ID|Robinhood Chain/);
  assert.match(src, /poolManager/);
  assert.match(src, /windows\?\.m5|windows\.m5/);
  assert.match(src, /windows\?\.h1|windows\.h1/);
  assert.match(src, /RETAINED_HISTORY_LABEL|Partial indexed history/);
  assert.match(src, /does not invent|were not sent|unavailable/i);
  assert.match(src, /FreshnessPill/);
  assert.match(src, /screenerCoverageNote\(windows\)/);
  assert.match(src, /WINDOW_COVERAGE_LABEL/);
  assert.match(src, /V3_LIQUIDITY_USD_REASON|USD not indexed/);
  assert.match(src, /data-window-coverage="m5"/);
  assert.match(src, /data-window-coverage="h1"/);
  assert.doesNotMatch(src, /local Discovery database|coverage=\{m5Coverage\}/);
  assert.match(src, /StatStrip/);
  assert.match(src, /DiscoveryMarketChart/);
});

check("Discovery chart UI keeps 5m/1h primary; extras only via stored helpers", () => {
  assert.deepEqual([...TERMINAL_CHART_INTERVALS], ["5m", "1h"]);
  const chart = read("components/discovery/discovery-chart.tsx");
  assert.match(chart, /TERMINAL_CHART_INTERVALS\.map/);
  assert.match(chart, /coerceTerminalChartInterval\(sp\.get\("tf"\)\)/);
  assert.match(chart, /showVolume=\{hasVolume\}/);
  assert.match(chart, /extraStoredChartIntervals/);
  assert.match(chart, /UNAVAILABLE_DISCOVERY_CHART_INTERVALS/);
  assert.doesNotMatch(chart, /(?<!UNAVAILABLE_|STORED_)DISCOVERY_CHART_INTERVALS/);
  assert.doesNotMatch(chart, /from ["']@\/lib\/discovery\/storage-policy["']/);
  // No hardcoded invent of unstored TFs as selectable series.
  assert.doesNotMatch(chart, /selectInterval\(["']15m["']\)/);
  assert.ok(TERMINAL_CHART_INTERVALS.every((i) => i === "5m" || i === "1h"));
});

check("workspace Large trades panel uses indexed swaps + configurable threshold + honest empty", () => {
  const src = read("components/terminal/market-workspace.tsx");
  assert.match(src, /LargeTradesPanel|Large trades/);
  assert.match(src, /filterLargeTrades|minTradeUsd|DEFAULT_LARGE_TRADE_USD/);
  assert.match(src, /LARGE_TRADE_USD_PRESETS/);
  assert.match(src, /Large trades unavailable|unavailableReason|No indexed trades at or above/i);
  const trades = read("lib/discovery/terminal-trades.ts");
  assert.match(trades, /filterLargeTrades/);
  assert.match(trades, /swapNotionalUsd/);
  assert.match(trades, /never invents|Missing USD|lack usable USD/i);
});

check("other pools use discoveryMarketHref (exact link shape)", () => {
  const src = read("components/terminal/market-workspace.tsx");
  assert.match(src, /discoveryMarketHref\(r\)/);
  assert.doesNotMatch(src, /`\/discovery\/markets\/\$\{r\.chainId\}/);
});

console.log(`validate-layer1-market-detail: ok (${checks} checks)`);
