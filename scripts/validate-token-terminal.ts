/**
 * Token page terminal checks: compact price formatting, the metric model against real
 * Discovery payloads (scripts/fixtures/token-terminal-4663.json), and source contracts of the
 * redesigned token workspace. Pure: no network, no database.
 *
 * Run: pnpm exec tsx scripts/validate-token-terminal.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  compactAxisLabel,
  compactPartsText,
  compactPriceParts,
  formatCompactAxisTicks,
  formatCompactPrice,
} from "../lib/terminal/compact-price";
import { formatUsdPrice } from "../lib/format";
import { buildTokenMetrics, type CandleInputRow, type MarketInputRow, type TokenMetric, type TokenMetricsModel } from "../lib/terminal/token-metrics";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(path.join(ROOT, relative), "utf8");

type Fixture = {
  generatedAtMs: number;
  markets: Record<string, { market: MarketInputRow; swapRows: number; candles: CandleInputRow[] }>;
};
const fixture = JSON.parse(read("scripts/fixtures/token-terminal-4663.json")) as Fixture;
const NOW = fixture.generatedAtMs;

let checks = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    checks += 1;
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

function model(name: string): TokenMetricsModel {
  const f = fixture.markets[name];
  assert.ok(f, `fixture ${name}`);
  return buildTokenMetrics(f.market, { state: "ready", candles: f.candles }, NOW);
}

const allMetrics = (m: TokenMetricsModel): TokenMetric[] => [
  m.price, m.priceUsd, m.change5m, m.change1h, m.change6h, m.change24h, m.rangeChange,
  m.liquidity, m.volume, m.txns, m.poolAge, m.fdv, m.fee,
];

check("compact price keeps significant digits of sub-pico prices exactly", () => {
  assert.deepEqual(compactPriceParts("0.000000000000000426267644125092"), { zeros: 15, digits: "4263" });
  assert.equal(formatCompactPrice("0.00000000000074217902377255653", "usd"), "$0.0₁₂7422");
  assert.equal(formatCompactPrice("0.000000000000000426267644125092", "quote", "WETH"), "0.0₁₅4263 WETH");
  assert.equal(formatCompactPrice("0.000010000037454292430897133769", "usd"), "$0.0₄1");
  assert.equal(compactPriceParts("0.0000099996")?.digits, "1");
  assert.equal(compactPriceParts("0.0000099996")?.zeros, 4);
  assert.equal(compactPriceParts("0.00012"), null, "0.0001 and above keep the shared formatter");
  assert.equal(formatCompactPrice("0.5", "usd"), formatUsdPrice("0.5"));
  assert.equal(formatCompactPrice(null, "usd"), "—");
  assert.deepEqual(compactPriceParts(4.26267644125092e-16), compactPriceParts("0.000000000000000426267644125092"));
  assert.equal(compactPartsText({ zeros: 11, digits: "5" }), "0.0₁₁5");
});

check("compact axis labels stay distinct and never print a negative price", () => {
  const ticks = formatCompactAxisTicks([1e-15, 1.5e-15, 2e-15, 2.5e-15], "usd");
  assert.ok(ticks);
  assert.equal(new Set(ticks.labels).size, 4);
  assert.equal(compactAxisLabel(-2e-6, "usd"), "$0");
  assert.equal(compactAxisLabel(0, "quote"), "0");
  assert.equal(formatCompactAxisTicks([0.5, 1], "usd"), null);
});

check("SNP6900/WETH V2: real indexed price, stale, USD as estimate with implied rate", () => {
  const m = model("snp-v2");
  assert.equal(m.price.status, "verified");
  assert.equal(m.price.price?.value, "0.000000000000000426267644125092");
  assert.equal(m.price.stale, true);
  assert.equal(m.observation.source, "swap");
  assert.equal(m.observation.at, "2026-11-24T05:29:40.000Z");
  assert.equal(m.priceUsd.status, "estimate");
  assert.equal(m.quoteUsd.kind, "implied");
  assert.ok(Math.abs(Number(m.quoteUsd.rate) - 1741.11) < 0.01, `rate ${m.quoteUsd.rate}`);
  assert.match(m.quoteUsd.basis, /not an oracle/);
});

check("SNP6900/WETH V2: candle totals cross-check the swap tape; windows withheld", () => {
  const m = model("snp-v2");
  assert.equal(m.candles?.trades, 131);
  assert.equal(m.candles?.matchesSwapTape, true);
  assert.equal(m.txns.value, "131");
  assert.equal(m.txns.status, "verified");
  assert.equal(m.txns.sub, "all indexed");
  assert.deepEqual(m.buySell, { buys: 130, sells: 1, window: "all indexed" });
  assert.equal(m.volume.status, "derived");
  assert.equal(m.volume.value, "9.1266 WETH");
  assert.match(m.volume.sub ?? "", /indexed life · ≈\$/);
  assert.match(m.volume.basis, /match all 131 indexed swaps/);
  assert.equal(m.rangeChange.label, "Since launch");
  assert.equal(m.rangeChange.tone, "down");
  assert.match(m.rangeChange.value ?? "", /^−99\.99/);
  assert.match(m.rangeChange.basis, /not a rolling 24h change/);
  for (const w of [m.change5m, m.change1h]) {
    assert.equal(w.status, "unavailable");
    assert.match(w.basis, /metrics stream/i);
  }
  assert.equal(m.change24h.status, "unavailable");
  assert.match(m.change24h.basis, /certified only through 2026-11-24 07:12 UTC/);
  assert.equal(m.liquidity.status, "unavailable");
  assert.match(m.liquidity.basis, /V2 Sync reserve/);
  assert.equal(m.poolAge.status, "verified");
  assert.equal(m.fee.value, "0.3%");
  const ids = m.brief.map((b) => b.id);
  for (const id of ["stale-price", "indexer", "crash", "one-sided", "liquidity", "usd"]) assert.ok(ids.includes(id), `brief ${id}`);
});

check("Liberty Trust/WETH: no candles, no price, and no claim that it never traded", () => {
  const m = model("liberty-v2");
  assert.equal(m.price.status, "unavailable");
  assert.equal(m.price.value, null);
  assert.equal(m.price.price, undefined);
  assert.equal(m.priceUsd.status, "unavailable");
  assert.equal(m.candles, null);
  assert.equal(m.txns.value, "None indexed");
  assert.match(m.txns.basis, /not proof that no trade happened/);
  assert.equal(m.rangeChange.status, "unavailable");
  assert.equal(m.volume.status, "unavailable");
  assert.equal(m.fdv.status, "unavailable");
  const ids = m.brief.map((b) => b.id);
  assert.ok(ids.includes("no-price"));
  assert.ok(ids.includes("no-trades"));
});

check("SNP6900/ETH V4: candles without a raw swap tape are counted, never zeroed", () => {
  const m = model("snp-v4-eth");
  assert.equal(fixture.markets["snp-v4-eth"]!.swapRows, 0);
  assert.equal(m.candles?.tapeMissing, true);
  assert.equal(m.txns.value, "1,644");
  assert.equal(m.txns.status, "derived");
  assert.equal(m.buySell, null);
  assert.match(m.txns.basis, /cannot be split/);
  assert.match(m.liquidity.basis, /V4 pool liquidity \(L\) is not a USD value/);
  assert.equal(m.priceUsd.status, "estimate");
  assert.ok(m.brief.some((b) => b.id === "tape"));
});

check("SNP6900/USDG V4: initialization price is labelled, USDG peg is derived, 90% fee flagged", () => {
  const m = model("snp-v4-usdg");
  assert.equal(m.observation.source, "initialize");
  assert.equal(m.price.status, "derived");
  assert.match(m.price.basis, /initialization price/);
  assert.equal(m.priceUsd.status, "derived");
  assert.equal(m.quoteUsd.kind, "peg");
  assert.equal(m.fee.value, "90%");
  assert.ok(m.brief.some((b) => b.id === "fee" && b.tone === "risk"));
  assert.ok(m.brief.some((b) => b.id === "init-price"));
});

check("every unavailable metric has no value and an explanation; loading never reads as zero", () => {
  for (const name of Object.keys(fixture.markets)) {
    for (const metric of allMetrics(model(name))) {
      assert.ok(metric.basis.length > 10, `${name}.${metric.id} basis`);
      if (metric.status === "unavailable") {
        assert.equal(metric.value, null, `${name}.${metric.id}`);
        assert.equal(metric.price, undefined, `${name}.${metric.id}`);
      }
    }
  }
  const loading = buildTokenMetrics(fixture.markets["liberty-v2"]!.market, { state: "loading" }, NOW);
  assert.equal(loading.txns.status, "unavailable");
  assert.match(loading.txns.basis, /Loading/);
  const failed = buildTokenMetrics(fixture.markets["snp-v4-eth"]!.market, { state: "error" }, NOW);
  assert.equal(failed.txns.status, "unavailable");
});

check("certified windows are used verbatim when present", () => {
  const base = fixture.markets["snp-v2"]!.market;
  const end = "2026-11-28T04:40:00.000Z";
  const window = {
    start: "2026-11-28T03:40:00.000Z", end, priceChangePct: "-12.5", volumeQuote: "1.5", volumeUsd: null,
    trades: 9, buys: 6, sells: 3, coverage: "complete" as const, asOf: end, reason: null, priceBasis: "previous-close" as const,
  };
  const quiet = { ...window, start: "2026-11-28T04:35:00.000Z", priceChangePct: null, trades: 0, buys: 0, sells: 0, volumeQuote: "0" };
  const m = buildTokenMetrics({ ...base, windows: { m5: quiet, h1: window }, freshness: { lastSwapAt: base.lastSwapAt ?? null, metricsAsOf: end } }, { state: "ready", candles: [] }, Date.parse(end) + 60_000);
  assert.equal(m.change1h.value, "−12.50%");
  assert.equal(m.change1h.status, "verified");
  assert.equal(m.change5m.value, "No trades");
  assert.equal(m.txns.value, "9");
  assert.equal(m.txns.sub, "1h");
  assert.deepEqual(m.buySell, { buys: 6, sells: 3, window: "1h" });
  assert.equal(m.volume.value, "1.5 WETH");
  assert.equal(m.indexer.stale, false);
});

check("token workspace source keeps exact pool identity and honest agent states", () => {
  const workspace = read("components/terminal/market-workspace.tsx");
  assert.match(workspace, /buildTokenMetrics/);
  assert.match(workspace, /TokenMetricRibbon/);
  assert.doesNotMatch(workspace, /Math\.random/);
  const agents = read("components/terminal/token-agent-workspace.tsx");
  for (const id of ["analyze", "ask", "watch", "research", "whales", "agents"]) assert.match(agents, new RegExp(`id: "${id}"`));
  assert.match(agents, /data-pool-id=\{poolId\}/);
  assert.match(agents, /data-chart-timeframe=\{timeframe\}/);
  assert.match(agents, /Monitoring is not started from this panel/);
  assert.match(agents, /sign-in|Sign in/);
  const ribbon = read("components/terminal/token-metric-ribbon.tsx");
  assert.match(ribbon, /data-metric-status/);
  const chart = read("components/discovery/discovery-chart.tsx");
  assert.match(chart, /requestFullscreen/);
  assert.match(chart, /compactPrices/);
  assert.match(read("components/candle-chart.tsx"), /autoscaleInfoProvider/);
});

console.log(`validate-token-terminal: ok (${checks} checks)`);
