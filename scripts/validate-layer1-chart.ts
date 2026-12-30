/**
 * Layer 1 Agent D — chart contract checks.
 * Asserts: Discovery chart UI keeps 5m/1h primary; extra TFs only when stored; no invented candles;
 * missing quote volume must not render as zero; CandleChart optional props stay default-preserving.
 *
 * Run: node --import tsx scripts/validate-layer1-chart.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TERMINAL_CHART_INTERVALS,
  STORED_DISCOVERY_CHART_INTERVALS,
  UNAVAILABLE_DISCOVERY_CHART_INTERVALS,
  coerceTerminalChartInterval,
  extraStoredChartIntervals,
  isDiscoveryTerminalChartInterval,
  isStoredDiscoveryChartInterval,
  mapDiscoveryCandlesToChart,
  retainedHistoryCopy,
  RETAINED_HISTORY_LABEL,
  chartIntervalUnavailableReason,
} from "../lib/discovery/terminal-chart";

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

check("TERMINAL_CHART_INTERVALS is exactly 5m and 1h (primary contract)", () => {
  assert.deepEqual([...TERMINAL_CHART_INTERVALS], ["5m", "1h"]);
  assert.equal(TERMINAL_CHART_INTERVALS.includes("1d" as never), false);
});

check("stored candle pipeline intervals include terminal + extras without inventing 15m/4h", () => {
  assert.ok(STORED_DISCOVERY_CHART_INTERVALS.includes("5m"));
  assert.ok(STORED_DISCOVERY_CHART_INTERVALS.includes("1h"));
  assert.ok(isStoredDiscoveryChartInterval("1d"));
  assert.equal(isStoredDiscoveryChartInterval("15m"), false);
  assert.equal(isStoredDiscoveryChartInterval("4h"), false);
  assert.deepEqual([...UNAVAILABLE_DISCOVERY_CHART_INTERVALS], ["15m", "4h"]);
  for (const extra of extraStoredChartIntervals()) {
    assert.ok(isStoredDiscoveryChartInterval(extra));
    assert.equal(isDiscoveryTerminalChartInterval(extra), false);
  }
});

check("interval guards: primary + stored extras; reject unstored", () => {
  assert.equal(isDiscoveryTerminalChartInterval("5m"), true);
  assert.equal(isDiscoveryTerminalChartInterval("1h"), true);
  assert.equal(isDiscoveryTerminalChartInterval("1d"), false);
  assert.equal(isDiscoveryTerminalChartInterval("15m"), false);
  assert.equal(coerceTerminalChartInterval("1d"), "1d");
  assert.equal(coerceTerminalChartInterval("bogus"), "5m");
  assert.equal(coerceTerminalChartInterval("15m"), "5m");
  assert.equal(coerceTerminalChartInterval("1h"), "1h");
  assert.match(chartIntervalUnavailableReason("15m"), /not stored|does not invent/i);
});

check("mapDiscoveryCandlesToChart never invents candles", () => {
  const empty = mapDiscoveryCandlesToChart([]);
  assert.equal(empty.candles.length, 0);
  assert.ok(empty.emptyReason);
  assert.match(empty.emptyReason!, /indexed|retained/i);

  const missing = mapDiscoveryCandlesToChart(null);
  assert.equal(missing.candles.length, 0);

  const junk = mapDiscoveryCandlesToChart([
    { t: "not-a-date", o: "1", h: "1", l: "1", c: "1", volumeQuote: "0", n: 0 },
    { t: "2024-01-01T00:00:00.000Z", o: "0", h: "1", l: "1", c: "1", volumeQuote: "1", n: 1 },
    { t: "2024-01-01T00:05:00.000Z", o: null, h: "1", l: "1", c: "1", volumeQuote: "1", n: 1 },
  ]);
  assert.equal(junk.candles.length, 0, "invalid OHLC must not become chart rows");
  assert.ok(junk.emptyReason);
});

check("mapDiscoveryCandlesToChart maps valid rows without inventing gaps; missing volume is not zero", () => {
  const mapped = mapDiscoveryCandlesToChart([
    {
      t: "2024-01-01T00:05:00.000Z",
      o: "2",
      h: "3",
      l: "1",
      c: "2.5",
      oUsd: "2",
      hUsd: "3",
      lUsd: "1",
      cUsd: "2.5",
      volumeQuote: "10",
      n: 4,
    },
    {
      t: "2024-01-01T00:00:00.000Z",
      o: "1",
      h: "1.5",
      l: "0.9",
      c: "1.2",
      oUsd: "1",
      hUsd: "1.5",
      lUsd: "0.9",
      cUsd: "1.2",
      volumeQuote: "5",
      n: 2,
    },
  ]);
  assert.equal(mapped.candles.length, 2);
  assert.equal(mapped.hasUsd, true);
  assert.equal(mapped.emptyReason, null);
  assert.equal(mapped.candles[0]!.t, "2024-01-01T00:00:00.000Z");
  assert.equal(mapped.candles[1]!.v, "10");
  assert.equal(mapped.hasVolume, true);
  const missingVolume = mapDiscoveryCandlesToChart([
    { t: "2024-01-01T00:05:00.000Z", o: "2", h: "3", l: "1", c: "2.5", volumeQuote: null, n: 1 },
  ]);
  assert.equal(missingVolume.hasVolume, false);
  assert.equal(missingVolume.candles[0]!.v, "");
  // No synthetic middle candle was added.
  assert.equal(mapped.candles.every((c) => c.o && c.h && c.l && c.c), true);
});

check("retained history copy never claims full chain; 1d + missing volume stay honest", () => {
  assert.match(RETAINED_HISTORY_LABEL, /Partial indexed history/i);
  assert.match(RETAINED_HISTORY_LABEL, /Not full-chain coverage/i);
  const copy = retainedHistoryCopy("5m", "USDC");
  assert.match(copy, /USDC/);
  assert.match(copy, /Partial .+ chart history/i);
  assert.match(copy, /Not full-chain coverage/i);
  const day = retainedHistoryCopy("1d", "USDC");
  assert.match(day, /1-day/i);
  const noVol = retainedHistoryCopy("1h", "USDC", false);
  assert.match(noVol, /volume pane is omitted|drawn as zero/i);
});

check("discovery-chart.tsx keeps terminal primary; stored extras; unstored unavailable; no invent", () => {
  const src = read("components/discovery/discovery-chart.tsx");
  assert.match(src, /TERMINAL_CHART_INTERVALS/);
  assert.match(src, /extraStoredChartIntervals|STORED_DISCOVERY_CHART_INTERVALS/);
  assert.match(src, /UNAVAILABLE_DISCOVERY_CHART_INTERVALS/);
  assert.match(src, /chartIntervalUnavailableReason/);
  // Chart UI must not import storage-policy DISCOVERY_CHART_INTERVALS directly (STORED_* / UNAVAILABLE_* helpers only).
  assert.doesNotMatch(src, /(?<!UNAVAILABLE_|STORED_)DISCOVERY_CHART_INTERVALS/);
  assert.doesNotMatch(src, /from ["']@\/lib\/discovery\/storage-policy["']/);
  assert.match(src, /mapDiscoveryCandlesToChart/);
  assert.match(src, /showVolume=\{hasVolume\}/);
  assert.match(src, /No chart data/);
  assert.doesNotMatch(src, /retainedHistoryCopy/);
});

check("terminal-chart.ts imports intervals from terminal-metrics (does not redefine primary)", () => {
  const src = read("lib/discovery/terminal-chart.ts");
  assert.match(src, /from ["']@\/lib\/discovery\/terminal-metrics["']/);
  assert.doesNotMatch(src, /TERMINAL_CHART_INTERVALS\s*=\s*\[/);
  assert.match(src, /from ["']@\/lib\/discovery\/storage-policy["']/);
});

check("CandleChart keeps required props compatible with price-chart; showVolume optional", () => {
  const chart = read("components/candle-chart.tsx");
  const price = read("components/price-chart.tsx");
  assert.match(price, /from ["']@\/components\/candle-chart["']/);
  assert.match(price, /<CandleChart[\s\S]*?candles=\{tradeCandles\}/);
  // Required props in the CandleChart signature must still include candles, unit, quoteSymbol.
  assert.match(chart, /candles:\s*Candle\[\]/);
  assert.match(chart, /unit:\s*Unit/);
  assert.match(chart, /quoteSymbol:\s*string/);
  // Optional props must stay optional (className already; any new ones use ?).
  assert.match(chart, /className\?:\s*string/);
  assert.match(chart, /showVolume\?/);
  assert.match(chart, /attributionLogo:\s*true/);
});

check("candles route accepts stored intervals only (no 15m invent)", () => {
  const route = read("app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route.ts");
  assert.match(route, /isStoredDiscoveryChartInterval|STORED_DISCOVERY_CHART_INTERVALS/);
  assert.match(route, /isTerminalChartInterval/);
  assert.doesNotMatch(route, /15m|4h/);
});

console.log(`validate-layer1-chart: ok (${checks} checks)`);
