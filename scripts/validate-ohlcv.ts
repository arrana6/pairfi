/**
 * Deterministic OHLCV aggregation + chart default / formatter checks.
 * Candles are derived only from supplied real trades — no invented buckets.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { containsScientific } from "@/lib/decimal-plain";
import { CHART_INTERVALS, DEFAULT_CHART_INTERVAL, DEFAULT_PRICE_CHART_STYLE } from "@/lib/chart/config";
import { aggregateOhlcv, formatOhlcvPrice, formatOhlcvVolume } from "@/lib/chart/ohlcv";

const root = resolve(process.cwd());

function refuteSci(label: string, value: string) {
  assert.equal(containsScientific(value), false, `${label} leaked scientific notation: ${value}`);
  assert.doesNotMatch(value, /e[+-]/i, `${label} leaked scientific notation: ${value}`);
}

function testSingleTradeCandle() {
  const candles = aggregateOhlcv(
    [
      {
        timestamp: "2026-06-01T00:01:00.000Z",
        priceQuote: "0.000000007503",
        priceUsd: "0.00002401",
        valueUsd: "12.5",
        side: "BUY",
      },
    ],
    "5m",
  );
  assert.equal(candles.length, 1);
  assert.equal(candles[0].t, "2026-06-01T00:00:00.000Z");
  assert.equal(candles[0].o, "0.000000007503");
  assert.equal(candles[0].h, "0.000000007503");
  assert.equal(candles[0].l, "0.000000007503");
  assert.equal(candles[0].c, "0.000000007503");
  assert.equal(candles[0].oUsd, "0.00002401");
  assert.equal(candles[0].cUsd, "0.00002401");
  assert.equal(candles[0].v, "12.5");
  assert.equal(candles[0].n, 1);
}

function testMultipleTradesSameBucket() {
  const candles = aggregateOhlcv(
    [
      { timestamp: "2026-06-01T00:01:00.000Z", priceQuote: "10", priceUsd: "20", valueUsd: "1" },
      { timestamp: "2026-06-01T00:02:00.000Z", priceQuote: "12", priceUsd: "24", valueUsd: "2" },
      { timestamp: "2026-06-01T00:03:00.000Z", priceQuote: "8", priceUsd: "16", valueUsd: "3" },
    ],
    "5m",
  );
  assert.equal(candles.length, 1);
  assert.equal(candles[0].o, "10");
  assert.equal(candles[0].h, "12");
  assert.equal(candles[0].l, "8");
  assert.equal(candles[0].c, "8");
  assert.equal(candles[0].oUsd, "20");
  assert.equal(candles[0].hUsd, "24");
  assert.equal(candles[0].lUsd, "16");
  assert.equal(candles[0].cUsd, "16");
  assert.equal(candles[0].v, "6");
  assert.equal(candles[0].n, 3);
}

function testTwoFiveMinuteBuckets() {
  const candles = aggregateOhlcv(
    [
      { timestamp: "2026-06-01T00:00:30.000Z", priceQuote: "1", priceUsd: "2", valueUsd: "4" },
      { timestamp: "2026-06-01T00:05:01.000Z", priceQuote: "3", priceUsd: "6", valueUsd: "5" },
    ],
    "5m",
  );
  assert.equal(candles.length, 2);
  assert.equal(candles[0].t, "2026-06-01T00:00:00.000Z");
  assert.equal(candles[1].t, "2026-06-01T00:05:00.000Z");
  assert.equal(candles[0].c, "1");
  assert.equal(candles[1].o, "3");
}

function testEmptyPeriodCreatesNoFakeCandle() {
  const candles = aggregateOhlcv(
    [
      { timestamp: "2026-06-01T00:00:30.000Z", priceQuote: "1", priceUsd: "2", valueUsd: "1" },
      { timestamp: "2026-06-01T00:10:30.000Z", priceQuote: "2", priceUsd: "4", valueUsd: "1" },
    ],
    "5m",
  );
  assert.equal(candles.length, 2);
  assert.equal(candles[0].t, "2026-06-01T00:00:00.000Z");
  assert.equal(candles[1].t, "2026-06-01T00:10:00.000Z");
  assert.equal(
    candles.some((c) => c.t === "2026-06-01T00:05:00.000Z"),
    false,
    "empty 5m bucket must not invent a candle",
  );
}

function testBuyAndSellSameBucket() {
  const candles = aggregateOhlcv(
    [
      { timestamp: "2026-06-01T00:01:00.000Z", priceQuote: "1.0", priceUsd: "2.0", valueUsd: "10", side: "BUY" },
      { timestamp: "2026-06-01T00:01:10.000Z", priceQuote: "1.5", priceUsd: "3.0", valueUsd: "5", side: "SELL" },
    ],
    "5m",
  );
  assert.equal(candles.length, 1);
  assert.equal(candles[0].o, "1");
  assert.equal(candles[0].h, "1.5");
  assert.equal(candles[0].l, "1");
  assert.equal(candles[0].c, "1.5");
  assert.equal(candles[0].v, "15");
  assert.equal(candles[0].n, 2);
}

function testUsdAndQuoteAggregation() {
  const candles = aggregateOhlcv(
    [
      {
        timestamp: "2026-06-01T00:00:01.000Z",
        priceQuote: "0.000000007503",
        priceUsd: "0.00002401",
        valueUsd: "0.50",
      },
    ],
    "5m",
  );
  assert.equal(candles[0].o, "0.000000007503");
  assert.equal(candles[0].cUsd, "0.00002401");
  const usd = formatOhlcvPrice(candles[0].cUsd, "usd");
  const quote = formatOhlcvPrice(candles[0].c, "quote", "WETH");
  assert.equal(usd, "$0.00002401");
  assert.equal(quote, "0.000000007503 WETH");
  refuteSci("usd candle", usd);
  refuteSci("weth candle", quote);
}

function testUsdgSixDecimals() {
  const candles = aggregateOhlcv(
    [
      { timestamp: "2026-06-01T00:00:01.000Z", priceQuote: "0.123456", priceUsd: "0.123456", valueUsd: "9.000000" },
      { timestamp: "2026-06-01T00:00:02.000Z", priceQuote: "0.123450", priceUsd: "0.123450", valueUsd: "1.000000" },
    ],
    "5m",
  );
  assert.equal(candles[0].o, "0.123456");
  assert.equal(candles[0].h, "0.123456");
  assert.equal(candles[0].l, "0.12345");
  assert.equal(candles[0].c, "0.12345");
  const shown = formatOhlcvPrice(candles[0].o, "quote", "USDG");
  assert.match(shown, /0\.123456/);
  refuteSci("usdg candle", shown);
}

function testNoScientificNotationInDisplayedValues() {
  const candles = aggregateOhlcv(
    [
      {
        timestamp: "2026-06-01T00:00:01.000Z",
        priceQuote: "7.503e-9",
        priceUsd: "2.401e-5",
        valueUsd: "1.25",
      },
    ],
    "5m",
  );
  for (const key of ["o", "h", "l", "c", "oUsd", "hUsd", "lUsd", "cUsd", "v"] as const) {
    refuteSci(`raw ${key}`, candles[0][key]);
  }
  refuteSci("fmt usd", formatOhlcvPrice(candles[0].cUsd, "usd"));
  refuteSci("fmt quote", formatOhlcvPrice(candles[0].c, "quote", "WETH"));
  refuteSci("fmt vol", formatOhlcvVolume(candles[0].v));
}

function testDefaultsAndSource() {
  assert.equal(DEFAULT_CHART_INTERVAL, "5m");
  assert.equal(DEFAULT_PRICE_CHART_STYLE, "candles");
  assert.deepEqual([...CHART_INTERVALS], ["1m", "5m", "15m", "1h", "4h", "1d", "1w"]);
  assert.equal(CHART_INTERVALS.includes("5M" as never), false);

  const chart = readFileSync(resolve(root, "components/price-chart.tsx"), "utf8");
  assert.match(chart, /DEFAULT_CHART_INTERVAL/);
  assert.match(chart, /DEFAULT_PRICE_CHART_STYLE/);
  assert.match(chart, /Line/);
  assert.match(chart, /Candles/);
  assert.match(chart, /CandleChart/);
  assert.doesNotMatch(chart, /uppercase/);
  assert.match(chart, /type === "mcap"/);
  assert.match(chart, /type === "volume"/);
  const candleMount = chart.slice(chart.indexOf("showCandles"), chart.indexOf("showCandles") + 400);
  assert.match(candleMount, /type === "price"/);
}

testSingleTradeCandle();
testMultipleTradesSameBucket();
testTwoFiveMinuteBuckets();
testEmptyPeriodCreatesNoFakeCandle();
testBuyAndSellSameBucket();
testUsdAndQuoteAggregation();
testUsdgSixDecimals();
testNoScientificNotationInDisplayedValues();
testDefaultsAndSource();
console.log("validate-ohlcv: PASS");
