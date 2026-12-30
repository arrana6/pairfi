/**
 * Token page metric model for one Discovery market (Robinhood Chain 4663).
 *
 * PURE and client-safe: it reads the market detail payload and the 5m candle payload the page
 * already fetches, and never calls a network, database or oracle. Every metric carries a status
 * and a plain-language basis so the UI can separate verified, derived, estimated and unavailable
 * values. Nothing here fills a gap with a guess:
 *   - Window metrics (5m / 1h / 24h) are only shown when the API certified that window.
 *   - "Indexed life" totals come from retained candles, cross-checked against the swap count.
 *   - USD figures for WETH/ETH quotes are estimates: Discovery converts with the price of an
 *     indexed WETH/USDG pool, not an oracle.
 *   - A pool with no indexed trades is reported as such, never as proof that no trade happened.
 */
import { addPlain, divPlain, formatPlain, mulPlain, parsePlain, type PlainDec } from "@/lib/decimal-plain";
import { percentChange } from "@/lib/home/change";
import { isEthQuote, isUsdPegQuote } from "@/lib/discovery/pricing";
import { feeLabel } from "@/lib/discovery/terminal";
import { FDV_UNAVAILABLE, decideFdv, readPriceProvenance, utcMinuteLabel, type DiscoveryPriceProvenance, type PriceProvenanceGrade } from "@/lib/discovery/price-provenance";
import type { DiscoveryFreshness, DiscoveryTerminalWindows, DiscoveryWindowMetrics } from "@/lib/discovery/terminal-metrics";
import { formatCount, formatDecimalString, formatUsd } from "@/lib/format";

/** Same threshold as the screener: older than 15 minutes is stale. */
export const TOKEN_STALE_AFTER_SECONDS = 15 * 60;
/** The candle hook keeps at most this many rows; a full page may be truncated history. */
export const CANDLE_PAGE_LIMIT = 400;
const FIVE_MINUTES_MS = 300_000;

export type MetricStatus = "verified" | "derived" | "estimate" | "unavailable";

/**
 * Visible price badge. "Verified" is reserved for an API-certified USD price.
 * An indexed quote observation can stay `verified` on the metric itself, but the
 * badge must not say Verified while provenance is anything else.
 */
export function displayedPriceStatus(status: MetricStatus, grade: PriceProvenanceGrade, kind: "quote" | "usd"): MetricStatus {
  if (status === "unavailable") return "unavailable";
  if (grade === "verified") return kind === "usd" ? "verified" : status;
  if (status === "verified") return "estimate";
  return status;
}

export type TokenMetricPrice = { value: string; unit: "usd" | "quote"; symbol?: string };

export type TokenMetric = {
  id: string;
  label: string;
  /** Formatted value, or null when unavailable. Prices use `price` instead. */
  value: string | null;
  price?: TokenMetricPrice;
  /** Short qualifier under the value (window, unit, split). */
  sub: string | null;
  tone: "up" | "down" | null;
  status: MetricStatus;
  /** Observation is older than the staleness threshold. */
  stale: boolean;
  /** Where the number comes from, or why it is missing. Always set. */
  basis: string;
};

export type BriefTone = "risk" | "limit" | "info";
export type BriefItem = { id: string; tone: BriefTone; text: string };

export type MarketInputRow = {
  venueId: string;
  createdAt: string;
  createdBlock?: string;
  lastSwapAt?: string | null;
  priceQuote: string | null;
  priceUsd: string | null;
  liquidityUsd: string | null;
  liquidityBase?: string | null;
  liquidityQuote?: string | null;
  volume24hUsd: string | null;
  volume24hQuote?: string | null;
  tradeCount: number;
  trades24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  buyCount?: number;
  sellCount?: number;
  metricsCoverage: "complete" | "incomplete";
  change6hPct?: string | null;
  change24hPct?: string | null;
  feeTier?: number | null;
  base: { address: string; symbol: string | null; decimals?: number | null; totalSupply?: string | null };
  quote: { address: string; symbol: string | null };
  windows?: DiscoveryTerminalWindows;
  /** Discovery price provenance (list, search and detail rows; absent from /home rows and older APIs). Missing is never upgraded. */
  priceProvenance?: DiscoveryPriceProvenance | null;
  /** Older payloads sent a bare status string here; only the object form is read. */
  freshness?: DiscoveryFreshness | string | null;
};

export type CandleInputRow = {
  t: string;
  o: string | null;
  c: string | null;
  cUsd?: string | null;
  volumeQuote?: string | null;
  n: number;
};

export type CandleInput =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; candles: readonly CandleInputRow[] };

export type PriceObservation = {
  at: string | null;
  ageSeconds: number | null;
  source: "swap" | "candle" | "initialize" | null;
  stale: boolean;
};

export type CandleCoverage = {
  count: number;
  trades: number;
  firstAt: string | null;
  lastAt: string | null;
  /** Candle trade counts equal the indexed swap count. */
  matchesSwapTape: boolean;
  /** Candles exist but the raw swap tape for the pool is empty. */
  tapeMissing: boolean;
  truncated: boolean;
};

export type TokenMetricsModel = {
  quoteSymbol: string;
  observation: PriceObservation;
  indexer: { certifiedThrough: string | null; ageSeconds: number | null; stale: boolean };
  quoteUsd: { rate: string | null; kind: "peg" | "implied" | null; basis: string };
  /** API price-provenance grade. Never upgraded from a missing or unverified payload. */
  usdReliability: PriceProvenanceGrade;
  candles: CandleCoverage | null;
  price: TokenMetric;
  priceUsd: TokenMetric;
  change5m: TokenMetric;
  change1h: TokenMetric;
  change6h: TokenMetric;
  change24h: TokenMetric;
  rangeChange: TokenMetric;
  liquidity: TokenMetric;
  volume: TokenMetric;
  txns: TokenMetric;
  buySell: { buys: number; sells: number; window: string } | null;
  poolAge: TokenMetric;
  fdv: TokenMetric;
  fee: TokenMetric;
  brief: BriefItem[];
};

const plain = (d: PlainDec | null, maxFrac = 30) =>
  d ? formatPlain(d, { maxFrac, minFrac: 0, grouping: false, stripTrailing: true }) : null;

function ageSeconds(iso: string | null | undefined, nowMs: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const s = Math.floor((nowMs - t) / 1000);
  return s >= 0 ? s : null;
}

/** "45s", "12m", "5h 10m", "3d 22h". */
export function formatDuration(seconds: number | null): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  const s = Math.floor(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

function utc(iso: string | null): string {
  if (!iso) return "unknown time";
  const t = Date.parse(iso);
  return Number.isFinite(t) ? `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC` : "unknown time";
}

function signTone(pct: string | null): "up" | "down" | null {
  if (pct == null) return null;
  const d = parsePlain(pct);
  if (!d || d.unscaled === 0n) return null;
  return d.neg ? "down" : "up";
}

/** Signed percent, truncated toward zero so a −99.9999% drop never reads as −100%. */
export function formatPct(pct: string): string {
  const n = Number(pct);
  if (!Number.isFinite(n)) return `${pct}%`;
  const abs = Math.abs(n);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 1 : 2;
  const scale = 10 ** digits;
  const truncated = Math.trunc(abs * scale) / scale;
  const body = abs >= 1000 ? Math.trunc(abs).toLocaleString("en-US") : truncated.toFixed(digits);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${body}%`;
}

/** Percent change at 8 decimals; `percentChange` keeps 4, which rounds a near-total crash to −100. */
function precisePercentChange(before: string | null, after: string | null): string | null {
  const a = parsePlain(before);
  const b = parsePlain(after);
  if (!a || !b || a.unscaled === 0n) return percentChange(before, after);
  const ratio = divPlain(b, a, 12);
  if (!ratio) return null;
  const pct = mulPlain(addPlain(ratio, { neg: true, unscaled: 1n, scale: 0 }), { neg: false, unscaled: 100n, scale: 0 });
  return plain(pct, 8);
}

function metric(partial: Omit<TokenMetric, "sub" | "tone" | "stale"> & Partial<Pick<TokenMetric, "sub" | "tone" | "stale">>): TokenMetric {
  return { sub: null, tone: null, stale: false, ...partial };
}

function unavailable(id: string, label: string, basis: string): TokenMetric {
  return metric({ id, label, value: null, status: "unavailable", basis });
}

function freshnessObject(f: MarketInputRow["freshness"]): DiscoveryFreshness | null {
  return f && typeof f === "object" ? f : null;
}

function observationOf(m: MarketInputRow, candles: readonly CandleInputRow[], nowMs: number): PriceObservation {
  const lastSwap = freshnessObject(m.freshness)?.lastSwapAt ?? m.lastSwapAt ?? null;
  const build = (at: string | null, source: PriceObservation["source"]): PriceObservation => {
    const age = ageSeconds(at, nowMs);
    return { at, ageSeconds: age, source, stale: age == null || age > TOKEN_STALE_AFTER_SECONDS };
  };
  if (lastSwap) return build(lastSwap, "swap");
  const lastCandle = candles.at(-1);
  if (lastCandle) return build(lastCandle.t, "candle");
  if (m.priceQuote) return build(m.createdAt, "initialize");
  return { at: null, ageSeconds: null, source: null, stale: true };
}

function quoteUsdOf(m: MarketInputRow, quoteSymbol: string): TokenMetricsModel["quoteUsd"] {
  if (isUsdPegQuote(m.quote.address)) {
    return { rate: "1", kind: "peg", basis: `${quoteSymbol} is treated as a 1:1 USD stable. No oracle checks the peg.` };
  }
  const usd = parsePlain(m.priceUsd);
  const quote = parsePlain(m.priceQuote);
  if (isEthQuote(m.quote.address) && usd && quote && quote.unscaled !== 0n) {
    const rate = plain(divPlain(usd, quote, 8), 2);
    if (rate) {
      return {
        rate,
        kind: "implied",
        basis: `Discovery converted ${quoteSymbol} at about $${Number(rate).toLocaleString("en-US", { maximumFractionDigits: 2 })} using an indexed WETH/USDG pool price, not an oracle.`,
      };
    }
  }
  return { rate: null, kind: null, basis: `No trusted USD rate is indexed for ${quoteSymbol}.` };
}

function candleCoverage(m: MarketInputRow, candles: readonly CandleInputRow[]): CandleCoverage | null {
  if (candles.length === 0) return null;
  const trades = candles.reduce((sum, c) => sum + (Number.isInteger(c.n) && c.n > 0 ? c.n : 0), 0);
  return {
    count: candles.length,
    trades,
    firstAt: candles[0]!.t,
    lastAt: candles.at(-1)!.t,
    matchesSwapTape: m.tradeCount > 0 && trades === m.tradeCount,
    tapeMissing: m.tradeCount === 0 && trades > 0,
    truncated: candles.length >= CANDLE_PAGE_LIMIT,
  };
}

function coverageNote(cov: CandleCoverage, tradeCount: number): string {
  if (cov.truncated) return `Latest ${cov.count} 5m candles only; older history is not loaded.`;
  if (cov.matchesSwapTape) return `Candle trade counts match all ${formatCount(tradeCount)} indexed swaps.`;
  if (cov.tapeMissing) return "Raw swaps are not retained for this pool; candles are the only record.";
  return `Candles hold ${formatCount(cov.trades)} trades; the swap tape holds ${formatCount(tradeCount)}. Totals may be partial.`;
}

function windowChange(id: string, label: string, w: DiscoveryWindowMetrics | undefined, fallbackReason: string): TokenMetric {
  if (!w) return unavailable(id, label, fallbackReason);
  if (w.priceChangePct != null) {
    return metric({
      id,
      label,
      value: formatPct(w.priceChangePct),
      tone: signTone(w.priceChangePct),
      status: "verified",
      basis: `Closed ${label} window ending ${utc(w.end)}, from 5m candles (${w.priceBasis === "first-open" ? "first open" : "previous close"} as anchor).`,
    });
  }
  if (w.coverage === "complete" && w.trades === 0) {
    return metric({ id, label, value: "No trades", status: "verified", basis: `Certified ${label} window ending ${utc(w.end)} recorded no trades.` });
  }
  // An uncertified window's "no candles" would read as "no trades"; the coverage reason comes first.
  const reason = w.coverage !== "complete" ? w.reason ?? w.priceChangeReason : w.priceChangeReason ?? w.reason;
  return unavailable(id, label, capitalise(reason ?? fallbackReason));
}

function capitalise(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) + (/[.!?]$/.test(text) ? "" : ".") : text;
}

function sumCandleVolume(candles: readonly CandleInputRow[]): { quote: string; usd: string | null } | null {
  let quote: PlainDec = { neg: false, unscaled: 0n, scale: 0 };
  let usd: PlainDec | null = { neg: false, unscaled: 0n, scale: 0 };
  for (const c of candles) {
    const v = parsePlain(c.volumeQuote ?? null);
    if (!v || v.neg) return null;
    quote = addPlain(quote, v);
    const close = parsePlain(c.c);
    const closeUsd = parsePlain(c.cUsd ?? null);
    if (usd && close && closeUsd && close.unscaled !== 0n) {
      const rate = divPlain(closeUsd, close, 12);
      usd = rate ? addPlain(usd, mulPlain(v, rate)) : null;
    } else {
      usd = null;
    }
  }
  return { quote: plain(quote, 18)!, usd: plain(usd, 6) };
}

export function buildTokenMetrics(m: MarketInputRow, candleInput: CandleInput, nowMs: number): TokenMetricsModel {
  const quoteSymbol = m.quote.symbol || "quote";
  const candles = candleInput.state === "ready" ? candleInput.candles.filter((c) => Number.isFinite(Date.parse(c.t))) : [];
  const sorted = [...candles].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const observation = observationOf(m, sorted, nowMs);
  const fresh = freshnessObject(m.freshness);
  const certifiedThrough = fresh?.metricsAsOf ?? null;
  const indexerAge = ageSeconds(certifiedThrough, nowMs);
  const indexer = { certifiedThrough, ageSeconds: indexerAge, stale: indexerAge == null || indexerAge > TOKEN_STALE_AFTER_SECONDS };
  const quoteUsd = quoteUsdOf(m, quoteSymbol);
  const cov = candleCoverage(m, sorted);
  const obsAge = formatDuration(observation.ageSeconds);
  const staleTail = indexer.stale
    ? certifiedThrough
      ? `Discovery metrics are certified only through ${utc(certifiedThrough)}.`
      : "Discovery metrics have no certified coverage for this venue."
    : "";

  // Price
  const priceBasis =
    observation.source === "swap"
      ? `Last indexed swap price, observed ${utc(observation.at)}${obsAge ? ` (${obsAge} ago)` : ""}. Not a live executable quote.`
      : observation.source === "candle"
        ? `Close of the last indexed 5m candle (${utc(observation.at)}). Not a live executable quote.`
        : "Pool initialization price from sqrtPriceX96. No indexed trade has moved it.";
  const price = m.priceQuote
    ? metric({
        id: "price",
        label: "Price",
        value: null,
        price: { value: m.priceQuote, unit: "quote", symbol: quoteSymbol },
        status: observation.source === "initialize" ? "derived" : "verified",
        stale: observation.stale,
        basis: priceBasis,
      })
    : unavailable("price", "Price", "No swap, candle or initialization price is indexed for this pool.");
  const priceUsd =
    m.priceUsd && quoteUsd.kind
      ? metric({
          id: "priceUsd",
          label: "Price USD",
          value: null,
          price: { value: m.priceUsd, unit: "usd" },
          status: quoteUsd.kind === "peg" ? "derived" : "estimate",
          stale: observation.stale,
          basis: `${quoteUsd.basis} ${priceBasis}`,
        })
      : unavailable("priceUsd", "Price USD", m.priceQuote ? quoteUsd.basis : "No price is indexed for this pool.");

  // Windows
  const noWindows = indexer.stale && staleTail ? staleTail : "Window metrics were not sent for this market.";
  const change5m = windowChange("change5m", "5m", m.windows?.m5, noWindows);
  const change1h = windowChange("change1h", "1h", m.windows?.h1, noWindows);
  const apiChange = (id: string, label: string, value: string | null | undefined) =>
    value != null && String(value).trim() !== ""
      ? metric({ id, label, value: formatPct(String(value)), tone: signTone(String(value)), status: "derived", stale: observation.stale, basis: `Current indexed price against the indexed candle ${label} earlier, as reported by Discovery.` })
      : unavailable(id, label, staleTail || `${label} change is not reported for this pool.`);
  const change6h = apiChange("change6h", "6h", m.change6hPct);
  const change24h = apiChange("change24h", "24h", m.change24hPct);

  // Indexed range (first indexed candle to last), clearly not a rolling window.
  let rangeChange = unavailable(
    "rangeChange",
    "Indexed range",
    candleInput.state === "loading" ? "Loading indexed candles." : candleInput.state === "error" ? "Candles could not be loaded." : "No indexed candles for this pool.",
  );
  if (cov && sorted.length > 0) {
    const first = sorted[0]!;
    const last = sorted.at(-1)!;
    const pct = precisePercentChange(first.o, last.c);
    const created = Date.parse(m.createdAt);
    const firstAt = Date.parse(first.t);
    const sinceLaunch = Number.isFinite(created) && created >= firstAt && created < firstAt + FIVE_MINUTES_MS && !cov.truncated;
    const span = formatDuration((Date.parse(last.t) + FIVE_MINUTES_MS - firstAt) / 1000);
    if (pct != null) {
      rangeChange = metric({
        id: "rangeChange",
        label: sinceLaunch ? "Since launch" : "Indexed range",
        value: formatPct(pct),
        sub: span ? `over ${span} of trading` : null,
        tone: signTone(pct),
        status: "derived",
        stale: observation.stale,
        basis: `First indexed 5m open (${utc(first.t)}) to last close (${utc(last.t)}). ${coverageNote(cov, m.tradeCount)} This is not a rolling 24h change.`,
      });
    }
  }

  // Liquidity
  let liquidity: TokenMetric;
  if (m.liquidityUsd != null && String(m.liquidityUsd).trim() !== "") {
    liquidity = metric({ id: "liquidity", label: "Liquidity", value: formatUsd(m.liquidityUsd), status: "derived", stale: observation.stale, basis: "Both sides of the indexed V2 Sync reserves valued at the indexed quote USD price." });
  } else if (m.liquidityBase != null && m.liquidityQuote != null) {
    liquidity = metric({ id: "liquidity", label: "Liquidity", value: `${formatDecimalString(m.liquidityQuote)} ${quoteSymbol}`, sub: "token amounts, not USD", status: "derived", stale: observation.stale, basis: "Indexed reserve amounts. Not valued in USD." });
  } else if (m.venueId === "uniswap-v4") {
    liquidity = unavailable("liquidity", "Liquidity", "Uniswap V4 pool liquidity (L) is not a USD value, and position-level TVL is not indexed.");
  } else if (m.venueId === "uniswap-v3") {
    liquidity = unavailable("liquidity", "Liquidity", "USD liquidity is not indexed for Uniswap V3 pools.");
  } else {
    liquidity = unavailable("liquidity", "Liquidity", `No V2 Sync reserve snapshot is indexed for this pair${quoteUsd.kind === "implied" ? `, and ${quoteSymbol}/USD has no oracle` : ""}, so depth cannot be valued.`);
  }

  // Volume
  const h1 = m.windows?.h1;
  let volume: TokenMetric;
  const vol24 = m.metricsCoverage === "complete" ? m.volume24hUsd ?? null : null;
  if (vol24 != null && String(vol24).trim() !== "") {
    volume = metric({ id: "volume", label: "Volume", value: formatUsd(vol24), sub: "24h", status: "verified", basis: "Certified 24h window of indexed swaps." });
  } else if (h1?.coverage === "complete" && (h1.volumeUsd != null || h1.volumeQuote != null)) {
    volume = metric({
      id: "volume",
      label: "Volume",
      value: h1.volumeUsd != null ? formatUsd(h1.volumeUsd) : `${formatDecimalString(h1.volumeQuote!)} ${quoteSymbol}`,
      sub: "1h",
      status: "verified",
      basis: `Certified 1h window ending ${utc(h1.end)}.`,
    });
  } else if (cov && sorted.length > 0) {
    const sum = sumCandleVolume(sorted);
    volume = sum
      ? metric({
          id: "volume",
          label: "Volume",
          value: `${formatDecimalString(sum.quote)} ${quoteSymbol}`,
          sub: `indexed life${sum.usd ? ` · ≈${formatUsd(sum.usd)} est.` : ""}`,
          status: "derived",
          stale: observation.stale,
          basis: `Sum of quote volume across ${cov.count} indexed 5m candles. ${coverageNote(cov, m.tradeCount)}${sum.usd ? " USD uses each candle's indexed conversion and is an estimate." : ""} No 24h window is certified.`,
        })
      : unavailable("volume", "Volume", "Indexed candles are missing quote volume, so no total is shown.");
  } else {
    volume = unavailable("volume", "Volume", staleTail || "No certified window and no indexed candles for this pool.");
  }

  // Transactions
  let txns: TokenMetric;
  let buySell: TokenMetricsModel["buySell"] = null;
  if (m.metricsCoverage === "complete" && m.trades24h != null) {
    txns = metric({ id: "txns", label: "Txns", value: formatCount(m.trades24h), sub: "24h", status: "verified", basis: "Certified 24h window of indexed swaps." });
    if (m.buys24h != null && m.sells24h != null) buySell = { buys: m.buys24h, sells: m.sells24h, window: "24h" };
  } else if (h1?.coverage === "complete" && h1.trades != null) {
    txns = metric({ id: "txns", label: "Txns", value: formatCount(h1.trades), sub: "1h", status: "verified", basis: `Certified 1h window ending ${utc(h1.end)}.` });
    if (h1.buys != null && h1.sells != null) buySell = { buys: h1.buys, sells: h1.sells, window: "1h" };
  } else if (m.tradeCount > 0) {
    txns = metric({ id: "txns", label: "Txns", value: formatCount(m.tradeCount), sub: "all indexed", status: "verified", stale: observation.stale, basis: `Every swap Discovery indexed for this pool.${cov ? ` ${coverageNote(cov, m.tradeCount)}` : ""} Not a 24h count.` });
    if (m.buyCount != null && m.sellCount != null) buySell = { buys: m.buyCount, sells: m.sellCount, window: "all indexed" };
  } else if (cov && cov.trades > 0) {
    txns = metric({ id: "txns", label: "Txns", value: formatCount(cov.trades), sub: "in candles", status: "derived", stale: observation.stale, basis: "Counted in indexed candles. Raw swaps are not retained for this pool, so buys and sells cannot be split." });
  } else if (candleInput.state === "ready") {
    txns = metric({ id: "txns", label: "Txns", value: "None indexed", status: "derived", basis: "DEXOMO has no indexed swap or candle for this pool. That is not proof that no trade happened on-chain." });
  } else {
    txns = unavailable("txns", "Txns", candleInput.state === "loading" ? "Loading indexed candles." : "Candles could not be loaded.");
  }

  // Pool age
  const age = ageSeconds(m.createdAt, nowMs);
  const poolAge =
    age != null
      ? metric({ id: "poolAge", label: "Pool age", value: formatDuration(age), sub: m.createdBlock ? `block ${m.createdBlock}` : null, status: "verified", basis: `On-chain creation time ${utc(m.createdAt)}.` })
      : unavailable("poolAge", "Pool age", "Pool creation time is not readable.");

  // FDV: numeric only for a verified, timestamped USD price and a supported total supply (decideFdv).
  const provenance = readPriceProvenance(m.priceProvenance);
  const fdvDecision = decideFdv({
    provenance,
    priceUsd: m.priceUsd,
    totalSupply: m.base.totalSupply,
    decimals: m.base.decimals,
  });
  let fdv: TokenMetric;
  if (!fdvDecision.show) {
    fdv = unavailable("fdv", "FDV", fdvDecision.reason);
  } else if (!quoteUsd.kind) {
    fdv = unavailable("fdv", "FDV", FDV_UNAVAILABLE.noUsdRate);
  } else {
    const supply = parsePlain(fdvDecision.supplyRaw);
    const usd = parsePlain(fdvDecision.priceUsd);
    const value = supply && usd ? plain(mulPlain({ ...supply, scale: supply.scale + fdvDecision.decimals }, usd), 6) : null;
    const evidenceAgeSeconds = (nowMs - Date.parse(fdvDecision.observedAt)) / 1000;
    // Old evidence is labelled historical, never presented as current.
    const evidenceStale = !(evidenceAgeSeconds <= TOKEN_STALE_AFTER_SECONDS);
    const at = utcMinuteLabel(fdvDecision.observedAt);
    fdv = value
      ? metric({
          id: "fdv",
          label: "FDV",
          value: formatUsd(value),
          sub: `est. · price ${at}`,
          status: "estimate",
          stale: observation.stale || evidenceStale,
          basis: `Total supply × verified USD price (evidence ${at}${evidenceStale ? ", historical, not live" : ""}). ${quoteUsd.basis}`,
        })
      : unavailable("fdv", "FDV", FDV_UNAVAILABLE.supplyUnsupported);
  }

  const fee = m.feeTier != null
    ? metric({ id: "fee", label: "Fee", value: feeLabel(m.feeTier, m.venueId), status: "verified", basis: "Pool fee from the indexed pool creation event." })
    : unavailable("fee", "Fee", "Fee tier is not indexed.");

  const model: TokenMetricsModel = {
    quoteSymbol,
    observation,
    indexer,
    quoteUsd,
    usdReliability: provenance.grade,
    candles: cov,
    price,
    priceUsd,
    change5m,
    change1h,
    change6h,
    change24h,
    rangeChange,
    liquidity,
    volume,
    txns,
    buySell,
    poolAge,
    fdv,
    fee,
    brief: [],
  };
  model.brief = buildBrief(m, model, nowMs);
  return model;
}

function feeFraction(m: MarketInputRow): number | null {
  if (m.feeTier == null) return null;
  if (m.venueId === "uniswap-v2") return m.feeTier / 10_000;
  if (m.feeTier === 0x800000) return null;
  return m.feeTier / 1_000_000;
}

/** Deterministic, evidence-grounded notes. No forecast, no advice, no AI. */
export function buildBrief(m: MarketInputRow, model: TokenMetricsModel, nowMs: number): BriefItem[] {
  const items: BriefItem[] = [];
  const obs = model.observation;
  if (obs.source === null) {
    items.push({ id: "no-price", tone: "limit", text: "No price is indexed for this pool yet." });
  } else if (obs.source === "initialize") {
    items.push({ id: "init-price", tone: "limit", text: "The only price is the pool's initialization price. No indexed trade has confirmed it." });
  } else if (obs.stale) {
    items.push({ id: "stale-price", tone: "limit", text: `Last indexed trade was ${formatDuration(obs.ageSeconds) ?? "a while"} ago. Treat the price as historical, not live.` });
  }
  if (model.indexer.stale) {
    items.push({
      id: "indexer",
      tone: "limit",
      text: model.indexer.certifiedThrough
        ? `Discovery coverage for this venue ends ${utc(model.indexer.certifiedThrough)}. Activity after that is not recorded here.`
        : "Discovery has no certified metrics coverage for this venue.",
    });
  }
  const range = model.rangeChange;
  if (range.status !== "unavailable" && range.value) {
    const n = Number(range.value.replace("−", "-").replace(/[+%,]/g, ""));
    if (Number.isFinite(n) && n <= -90) items.push({ id: "crash", tone: "risk", text: `Price fell ${range.value.replace("−", "")} from the first indexed candle to the last.` });
    else if (Number.isFinite(n) && n >= 200) items.push({ id: "pump", tone: "risk", text: `Price rose ${range.value} across indexed history. Extreme moves are common on thin pools.` });
  }
  if (model.candles?.tapeMissing) {
    items.push({ id: "tape", tone: "limit", text: `${formatCount(model.candles.trades)} trades are counted in candles, but raw swaps are not retained, so trade rows and the buy/sell split are unavailable.` });
  }
  const bs = model.buySell;
  if (bs && bs.buys + bs.sells >= 10 && bs.sells / (bs.buys + bs.sells) < 0.05) {
    items.push({ id: "one-sided", tone: "risk", text: `${formatCount(bs.buys)} buys vs ${formatCount(bs.sells)} sells (${bs.window}). Very few sells can mean holders cannot sell; check with Token Research.` });
  }
  if (m.tradeCount === 0 && !model.candles && obs.source !== "swap") {
    items.push({ id: "no-trades", tone: "info", text: "No indexed swaps or candles for this pool. That alone does not prove it never traded." });
  }
  if (model.liquidity.status === "unavailable") {
    items.push({ id: "liquidity", tone: "limit", text: "Liquidity is not verified in USD, so slippage cannot be estimated here." });
  }
  if (model.quoteUsd.kind === "implied") {
    items.push({ id: "usd", tone: "info", text: `USD figures are estimates. ${model.quoteUsd.basis}` });
  }
  const fee = feeFraction(m);
  if (fee != null && fee >= 0.1) {
    items.push({ id: "fee", tone: "risk", text: `Pool fee is ${feeLabel(m.feeTier, m.venueId)}, far above common 0.05–1% tiers.` });
  }
  const age = ageSeconds(m.createdAt, nowMs);
  if (age != null && age < 86_400) items.push({ id: "young", tone: "info", text: "Pool is less than 24 hours old." });
  return items;
}
