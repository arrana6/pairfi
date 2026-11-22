/**
 * PairFi Discovery - Layer 1 terminal window metrics: the data contract.
 *
 * PURE and client-safe. No Prisma, no database, no node-only imports. The server-side readers
 * (`terminal-metrics-sql.ts`) fetch plain rows and hand them to the builders in this file, so the
 * local read path and the hosted Discovery API produce byte-identical `windows` / `freshness`.
 *
 * Scope. Every number here describes what PairFi Discovery has INDEXED for one market (a Uniswap
 * V2 pair or V4 pool on Robinhood Chain 4663). Nothing in this contract is, or implies, a claim about
 * every market or every swap on the chain. Layer 3 (chain 46630) is never read or mixed in.
 *
 * ---------------------------------------------------------------------------------------------
 * WINDOWS (`windows.m5`, `windows.h1`)
 * ---------------------------------------------------------------------------------------------
 * `end`   = floor(now / 5 min) * 5 min. Only CLOSED, 5-minute-aligned buckets are ever counted;
 *           the bucket that is still open (end .. now) is never included. Same boundary as the
 *           24h metrics (`metricWindow` in rolling-metrics.ts) and as Layer 2
 *           (`INTELLIGENCE_WINDOWS` in lib/intel/terminal/types.ts).
 * `m5`    = [end - 5 min, end)  - exactly the most recent closed 5-minute bucket.
 * `h1`    = [end - 60 min, end) - the 12 most recent closed 5-minute buckets, ending at the same `end`.
 * Half-open: a bucket whose open time equals `start` is included; a bucket whose open time equals
 * `end` is not. `start`, `end` and `asOf` are ISO-8601 UTC strings. `start`/`end` are always present.
 *
 * COVERAGE (`coverage`, `asOf`, `coveredFrom`)
 * Volume, trades, buys and sells come from `DiscoveryMetricBucket` rows. A bucket row exists only
 * for a 5-minute period that had swaps, so an empty period is only a real zero when the stream is
 * certified over it. Certification is the predicate of the 24h metrics (`rolling-metrics.ts`,
 * untouched), with ONE refinement: a pool cannot have swaps before it exists, so a window is
 * measured from `measuredFrom = max(start, market.createdAt)` rather than from `start`:
 *   market.metricsSince <= measuredFrom  AND  cursor.since <= measuredFrom  AND  cursor.through >= end
 * where `cursor` is the metrics cursor of the market's venue. For a market older than the window
 * `measuredFrom === start` and this is exactly the 24h predicate. `createdAt` is the pool's
 * on-chain creation time (not `discoveredAt`), so coverage is never backdated: a market Discovery
 * first observed AFTER it was created (late discovery, replay) stays incomplete for every window
 * that reaches back before that observation. An unknown creation time is treated strictly
 * (`measuredFrom = start`).
 *   "complete"    the predicate holds: the whole measured period is certified. Counts and volume are
 *                 final. For a market created inside the window they cover its life so far, which
 *                 is the true volume for that window; `coveredFrom` then says when the measured
 *                 period began (the creation time) instead of `start`.
 *   "incomplete"  part of the window is certified (coverage starts inside it, or the metrics stream
 *                 has not yet reached `end`). Counts and volume are WITHHELD (null): a partial sum
 *                 would read as a total. `asOf` = how far certification reaches inside the window.
 *   "unavailable" none of the window is certified (no cursor, stream not certified, market never
 *                 observed by the live stream, or the certified range misses the window), or the
 *                 market did not exist yet (created at or after `end`). Everything is null and
 *                 `asOf` is null.
 * `coveredFrom` is `measuredFrom` (ISO) when coverage is "complete" and null otherwise.
 * Unavailable data is NEVER returned as 0.
 *
 * MEASURED ZERO
 * `coverage: "complete"` with no bucket rows is a measurement, not a gap: trades/buys/sells are 0,
 * volumeQuote is "0" (and volumeUsd "0" when the quote is a USD stable), priceChangePct is null and
 * `reason` is "no trades in this window". A 0 is only ever emitted under "complete".
 *
 * PRICE CHANGE (`priceChangePct`, `priceBasis`)
 * Computed from the 5-MINUTE `DiscoveredCandle` rows over the SAME boundaries (never from the
 * hour-aligned 1h candles, which do not share the window edges). It is the signed percent change
 * of the QUOTE-denominated price (candle `open`/`close`, i.e. quote asset per base token), not a
 * USD price; for a USD-stable quote the two coincide.
 *   reference = close of the latest 5m candle opened BEFORE `start`      -> priceBasis "previous-close"
 *               (of any age that retained history allows: a quiet market keeps its last price)
 *   fallback  = open of the first in-window candle, only when no earlier candle exists AND the
 *               market was created at or after the start of the examined candle history (the h1
 *               start), so it had no earlier trades                      -> priceBasis "first-open"
 *   else      = null, reason "no earlier candle in retained history to anchor the starting price"
 *   final     = close of the latest in-window candle.
 * Null with a reason also when the window has no candles, when coverage is "complete" with no
 * trades ("no trades in this window"), or when the reference price is not a usable decimal.
 * Price change is independent of volume coverage: a window can have a price change and
 * `coverage: "incomplete"`.
 *
 * USD VOLUME (`volumeUsd`)
 * Equals `volumeQuote` only when the quote asset is the USD stable (`isUsdPegQuote`), the existing
 * 24h rule; otherwise null with `volumeUsdReason`. No ETH/USD conversion is performed here.
 *
 * REASONS
 * Every null (and every measured zero) is explained. `priceChangeReason` explains priceChangePct,
 * `volumeUsdReason` explains volumeUsd, `reason` is the headline: the first applicable of
 * coverage -> volume (quote decimals) -> price -> USD. Invariant: `reason === null` if and only if
 * `coverage === "complete"` and every metric field is non-null.
 *
 * FRESHNESS (`freshness`)
 *   lastSwapAt   latest swap Discovery has indexed for the market, or null if none.
 *   metricsAsOf  how far the venue's metrics stream is certified, capped at `end`; earlier than
 *                `end` means the indexer is behind. null when the venue has no cursor. This is NOT
 *                the legacy top-level `metricsAsOf` (end of the 24h window).
 *   generatedAt  server instant the windows were built from.
 *
 * LAYER 2 MAPPING (`windowAvailability`): complete -> "available", incomplete -> "partial",
 * unavailable -> "unavailable". Layer 2 reads these fields through the Discovery API only.
 *
 * ADDITIVE ROLLOUT: `windows` and `freshness` are optional on `DiscoveryMarketView`: an older hosted
 * Discovery API does not send them. Consumers must treat a missing `windows` as "unavailable".
 */
import { INTELLIGENCE_WINDOWS, type Availability } from "@/lib/intel/terminal/types";
import { formatPlain, fromScaledInt } from "@/lib/decimal-plain";
import { percentChange } from "@/lib/home/change";

/* ------------------------------------------------------------------------------------------ */
/* Chart intervals                                                                            */
/* ------------------------------------------------------------------------------------------ */

/**
 * Candle intervals the Layer 1 terminal chart offers. Single source of truth: the candles route,
 * the chart and the market page import this. It is NOT `DISCOVERY_CHART_INTERVALS`, which decides
 * what the indexer persists and stays untouched.
 */
export const TERMINAL_CHART_INTERVALS = ["5m", "1h"] as const;
export type TerminalChartInterval = (typeof TERMINAL_CHART_INTERVALS)[number];
export function isTerminalChartInterval(value: unknown): value is TerminalChartInterval {
  return typeof value === "string" && (TERMINAL_CHART_INTERVALS as readonly string[]).includes(value);
}

/**
 * TEMPORARY compatibility, not part of the terminal contract. `components/discovery/discovery-chart.tsx`
 * still offers "1d" (via DISCOVERY_CHART_INTERVALS), so the candles route keeps answering it. Delete
 * this and the route's one use of it once that chart stops requesting "1d".
 */
export const LEGACY_CHART_INTERVALS = ["1d"] as const;
export type LegacyChartInterval = (typeof LEGACY_CHART_INTERVALS)[number];
export function isLegacyChartInterval(value: unknown): value is LegacyChartInterval {
  return typeof value === "string" && (LEGACY_CHART_INTERVALS as readonly string[]).includes(value);
}

/* ------------------------------------------------------------------------------------------ */
/* Contract types                                                                             */
/* ------------------------------------------------------------------------------------------ */

export type DiscoveryWindowCoverage = "complete" | "incomplete" | "unavailable";
export type DiscoveryPriceBasis = "previous-close" | "first-open";

/** One closed window of market activity. See the file docblock for every field's rule. */
export type DiscoveryWindowMetrics = {
  /** Window start, inclusive (ISO-8601 UTC). */
  start: string | null;
  /** Window end, exclusive (ISO-8601 UTC). Always a 5-minute boundary. */
  end: string | null;
  /** Signed percent change of the quote-denominated price, e.g. "-12.5". null with a reason. */
  priceChangePct: string | null;
  /** Traded volume in quote-asset units (decimal string). null unless coverage is "complete". */
  volumeQuote: string | null;
  /** Volume in USD, only for a USD-stable quote. null otherwise (see volumeUsdReason). */
  volumeUsd: string | null;
  trades: number | null;
  buys: number | null;
  sells: number | null;
  coverage: DiscoveryWindowCoverage;
  /** "complete": `end`. "incomplete": how far certification reaches. "unavailable": null. */
  asOf: string | null;
  /**
   * "complete" only: when the measured period began. Equals `start`, or the market's creation time
   * when the market is younger than the window. null otherwise. Additive.
   */
  coveredFrom?: string | null;
  /** Headline reason; null only when every field is populated and coverage is "complete". */
  reason: string | null;
  /** Why priceChangePct is null (null when it is populated). Additive. */
  priceChangeReason?: string | null;
  /** Why volumeUsd is null (null when it is populated). Additive. */
  volumeUsdReason?: string | null;
  /** Which reference priceChangePct used. null when priceChangePct is null. Additive. */
  priceBasis?: DiscoveryPriceBasis | null;
};

export type DiscoveryTerminalWindows = { m5: DiscoveryWindowMetrics; h1: DiscoveryWindowMetrics };

export type DiscoveryFreshness = {
  /** Latest swap PairFi Discovery has indexed for this market, or null if none. */
  lastSwapAt: string | null;
  /** How far the venue's metrics stream is certified, capped at the latest window end. */
  metricsAsOf: string | null;
  /** Server instant the windows were built from (ISO). Additive. */
  generatedAt?: string;
};

/** What a market carries on `DiscoveryMarketView` / `DiscoveryMarketRow`. */
export type DiscoveryMarketWindowMetrics = { windows: DiscoveryTerminalWindows; freshness: DiscoveryFreshness };

export function windowAvailability(coverage: DiscoveryWindowCoverage): Availability {
  return coverage === "complete" ? "available" : coverage === "incomplete" ? "partial" : "unavailable";
}

/* ------------------------------------------------------------------------------------------ */
/* Window math                                                                                */
/* ------------------------------------------------------------------------------------------ */

/** Width of one metric bucket / one 5m candle. Equal to the m5 window by construction. */
export const TERMINAL_BUCKET_MS = 300_000;
export const TERMINAL_WINDOW_KEYS = ["m5", "h1"] as const;
export type TerminalWindowKey = (typeof TERMINAL_WINDOW_KEYS)[number];
/** Durations come from Layer 2's window table so both layers cut windows identically. */
export const TERMINAL_WINDOW_MS: Readonly<Record<TerminalWindowKey, number>> = {
  m5: INTELLIGENCE_WINDOWS["5m"],
  h1: INTELLIGENCE_WINDOWS["1h"],
};

export type TerminalWindowBounds = { key: TerminalWindowKey; startMs: number; endMs: number };

function nowMs(now: Date | number): number {
  const ms = typeof now === "number" ? now : now.getTime();
  if (!Number.isFinite(ms)) throw new TypeError("terminal windows need a finite `now`");
  return ms;
}

/** End of the latest closed 5-minute bucket: floor(now / 5 min) * 5 min. */
export function terminalWindowEndMs(now: Date | number): number {
  return Math.floor(nowMs(now) / TERMINAL_BUCKET_MS) * TERMINAL_BUCKET_MS;
}

export function terminalWindowBounds(now: Date | number): Record<TerminalWindowKey, TerminalWindowBounds> {
  const endMs = terminalWindowEndMs(now);
  return {
    m5: { key: "m5", startMs: endMs - TERMINAL_WINDOW_MS.m5, endMs },
    h1: { key: "h1", startMs: endMs - TERMINAL_WINDOW_MS.h1, endMs },
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Reasons (stable strings; UI may show them verbatim)                                        */
/* ------------------------------------------------------------------------------------------ */

export const TERMINAL_WINDOW_REASONS = {
  noCursor: "metrics stream has no coverage record for this venue",
  streamUncertified: "metrics stream coverage is not currently certified for this venue",
  marketUnobserved: "market has not been observed by the live metrics stream yet",
  beginsInside: "metrics coverage begins inside this window",
  streamBehind: "metrics stream has not yet reached the end of this window",
  beginsInsideAndBehind: "metrics coverage begins inside this window and the stream has not yet reached its end",
  streamBehindWindow: "metrics stream has not yet reached this window",
  beginsAfter: "metrics coverage begins after this window",
  readFailed: "window metrics could not be read (temporarily unavailable)",
  invalidRows: "indexed rows for this window are not readable",
  quoteDecimalsUnknown: "quote asset decimals are unknown",
  noTrades: "no trades in this window",
  noCandles: "no candles in this window",
  candlesMissing: "trades in this window have no candle data",
  candleConflict: "candle data conflicts with a window certified as having no trades",
  marketNotCreated: "market did not exist in this window",
  noReference: "no earlier candle in retained history to anchor the starting price",
  badPrice: "candle prices are not usable decimals",
  usdNotStable: "USD volume unavailable: quote asset is not a recognised USD stable",
} as const;

/* ------------------------------------------------------------------------------------------ */
/* Builder inputs (plain rows; times are epoch milliseconds)                                  */
/* ------------------------------------------------------------------------------------------ */

/** One `DiscoveryMetricBucket` row. `quoteAmount` is the raw integer amount as text. */
export type TerminalBucketRow = { openTimeMs: number; quoteAmount: string; trades: number; buys: number; sells: number };
/** One 5-minute `DiscoveredCandle` row. Prices are quote-denominated decimal strings. */
export type TerminalCandleRow = { openTimeMs: number; open: string; close: string };
export type TerminalCoverageInput = {
  /** DiscoveredMarket.metricsSince */
  metricsSinceMs: number | null;
  /** DiscoveryMetricCursor.since of the market's venue (null = not certified). */
  cursorSinceMs: number | null;
  /** DiscoveryMetricCursor.through of the market's venue (null = no cursor row). */
  cursorThroughMs: number | null;
};
export type TerminalWindowInput = {
  createdAtMs: number | null;
  lastSwapAtMs: number | null;
  quote: { decimals: number | null; isUsdStable: boolean };
  coverage: TerminalCoverageInput;
  /** Buckets in [h1 start, end). Rows outside the window being built are ignored. */
  buckets: readonly TerminalBucketRow[];
  /** 5m candles in [h1 start, end) plus, optionally, the latest candle opened before h1 start. */
  candles: readonly TerminalCandleRow[];
};

/* ------------------------------------------------------------------------------------------ */
/* Builders                                                                                   */
/* ------------------------------------------------------------------------------------------ */

const QUOTE_DECIMALS_MAX = 36; // same bound as the 24h SQL (`a.decimals BETWEEN 0 AND 36`)
const isoOrNull = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

function byOpenTime<T extends { openTimeMs: number }>(rows: readonly T[]): T[] {
  const unique = new Map<number, T>();
  for (const row of rows) if (Number.isFinite(row.openTimeMs) && !unique.has(row.openTimeMs)) unique.set(row.openTimeMs, row);
  return [...unique.values()].sort((a, b) => a.openTimeMs - b.openTimeMs);
}

export type WindowCoverageResult = {
  coverage: DiscoveryWindowCoverage;
  asOfMs: number | null;
  reason: string | null;
  /** "complete" only: where the measured period begins (`start`, or the market's creation time). */
  coveredFromMs: number | null;
};

/**
 * The certification predicate of the 24h metrics, evaluated per window and measured from
 * `max(start, createdAt)` (see COVERAGE in the file docblock). With `createdAtMs` omitted or null
 * (creation time unknown) it is exactly `metricsSince <= start && since <= start && through >= end`,
 * i.e. the 24h predicate. "complete" is that predicate; the other two states split the remainder
 * into "part of the measured period is certified" and "none of it is".
 */
export function evaluateWindowCoverage(startMs: number, endMs: number, input: TerminalCoverageInput, createdAtMs: number | null = null): WindowCoverageResult {
  const unavailable = (reason: string): WindowCoverageResult => ({ coverage: "unavailable", asOfMs: null, reason, coveredFromMs: null });
  const { metricsSinceMs, cursorSinceMs, cursorThroughMs } = input;
  const created = createdAtMs !== null && Number.isFinite(createdAtMs) ? createdAtMs : null;
  // A pool created at or after the window's end cannot have traded in it, whatever the stream state.
  if (created !== null && created >= endMs) return unavailable(TERMINAL_WINDOW_REASONS.marketNotCreated);
  if (cursorThroughMs === null) return unavailable(TERMINAL_WINDOW_REASONS.noCursor);
  if (cursorSinceMs === null) return unavailable(TERMINAL_WINDOW_REASONS.streamUncertified);
  if (metricsSinceMs === null) return unavailable(TERMINAL_WINDOW_REASONS.marketUnobserved);
  // Before it existed a pool has no swaps, so a younger-than-the-window market is measured from birth.
  const measuredFrom = created !== null && created > startMs ? created : startMs;
  const certifiedFrom = Math.max(metricsSinceMs, cursorSinceMs);
  if (certifiedFrom <= measuredFrom && cursorThroughMs >= endMs) return { coverage: "complete", asOfMs: endMs, reason: null, coveredFromMs: measuredFrom };
  const overlapFrom = Math.max(certifiedFrom, measuredFrom);
  const overlapTo = Math.min(cursorThroughMs, endMs);
  if (overlapFrom < overlapTo) {
    const beginsInside = certifiedFrom > measuredFrom;
    const behind = cursorThroughMs < endMs;
    const reason = beginsInside && behind ? TERMINAL_WINDOW_REASONS.beginsInsideAndBehind
      : beginsInside ? TERMINAL_WINDOW_REASONS.beginsInside : TERMINAL_WINDOW_REASONS.streamBehind;
    return { coverage: "incomplete", asOfMs: overlapTo, reason, coveredFromMs: null };
  }
  return unavailable(cursorThroughMs <= measuredFrom ? TERMINAL_WINDOW_REASONS.streamBehindWindow : TERMINAL_WINDOW_REASONS.beginsAfter);
}

function parseRawAmount(value: string): bigint | null {
  return typeof value === "string" && /^\d+$/.test(value.trim()) ? BigInt(value.trim()) : null;
}

function formatRawQuote(raw: bigint, decimals: number): string {
  return formatPlain(fromScaledInt(raw, decimals), { maxFrac: decimals, minFrac: 0, grouping: false, stripTrailing: true });
}

type VolumeSums = { trades: number; buys: number; sells: number; raw: bigint };

/** Sums the buckets whose open time is in [startMs, endMs). null when any row is unreadable. */
function sumBuckets(buckets: readonly TerminalBucketRow[], startMs: number, endMs: number): VolumeSums | null {
  const sums: VolumeSums = { trades: 0, buys: 0, sells: 0, raw: 0n };
  for (const bucket of byOpenTime(buckets)) {
    if (bucket.openTimeMs < startMs || bucket.openTimeMs >= endMs) continue;
    const raw = parseRawAmount(bucket.quoteAmount);
    const counts = [bucket.trades, bucket.buys, bucket.sells];
    if (raw === null || counts.some((n) => !Number.isInteger(n) || n < 0)) return null;
    sums.trades += bucket.trades;
    sums.buys += bucket.buys;
    sums.sells += bucket.sells;
    sums.raw += raw;
  }
  return sums;
}

type PriceResult = { pct: string | null; reason: string | null; basis: DiscoveryPriceBasis | null };

function windowPriceChange(input: TerminalWindowInput, startMs: number, endMs: number, horizonStartMs: number, certifiedTrades: number | null): PriceResult {
  const fail = (reason: string): PriceResult => ({ pct: null, reason, basis: null });
  const candles = byOpenTime(input.candles);
  const inWindow = candles.filter((c) => c.openTimeMs >= startMs && c.openTimeMs < endMs);
  if (certifiedTrades === 0) return fail(inWindow.length ? TERMINAL_WINDOW_REASONS.candleConflict : TERMINAL_WINDOW_REASONS.noTrades);
  if (!inWindow.length) {
    if (input.createdAtMs !== null && input.createdAtMs >= endMs) return fail(TERMINAL_WINDOW_REASONS.marketNotCreated);
    return fail(certifiedTrades !== null && certifiedTrades > 0 ? TERMINAL_WINDOW_REASONS.candlesMissing : TERMINAL_WINDOW_REASONS.noCandles);
  }
  const first = inWindow[0];
  const last = inWindow[inWindow.length - 1];
  let prior: TerminalCandleRow | undefined;
  for (const candle of candles) if (candle.openTimeMs < startMs) prior = candle;
  let reference: string;
  let basis: DiscoveryPriceBasis;
  if (prior) {
    reference = prior.close;
    basis = "previous-close";
  } else if (input.createdAtMs !== null && input.createdAtMs >= horizonStartMs) {
    // No candle precedes the window and the market did not exist before the examined history began.
    reference = first.open;
    basis = "first-open";
  } else {
    return fail(TERMINAL_WINDOW_REASONS.noReference);
  }
  const pct = percentChange(reference, last.close);
  return pct === null ? fail(TERMINAL_WINDOW_REASONS.badPrice) : { pct, reason: null, basis };
}

/**
 * One window. `horizonStartMs` is the start of the candle history the caller fetched exhaustively
 * (the h1 start); it only decides whether a market counts as "younger than the examined history".
 */
export function buildDiscoveryWindowMetrics(input: TerminalWindowInput, bounds: TerminalWindowBounds, horizonStartMs = bounds.startMs): DiscoveryWindowMetrics {
  const { startMs, endMs } = bounds;
  const covered = evaluateWindowCoverage(startMs, endMs, input.coverage, input.createdAtMs);
  let sums: VolumeSums | null = null;
  let coverage = covered.coverage;
  let coverageReason = covered.reason;
  let asOfMs = covered.asOfMs;
  let coveredFromMs = covered.coveredFromMs;
  if (coverage === "complete") {
    sums = sumBuckets(input.buckets, startMs, endMs);
    if (!sums) {
      coverage = "unavailable";
      coverageReason = TERMINAL_WINDOW_REASONS.invalidRows;
      asOfMs = null;
      coveredFromMs = null;
    }
  }
  const decimals = input.quote.decimals;
  const usableDecimals = decimals !== null && Number.isInteger(decimals) && decimals >= 0 && decimals <= QUOTE_DECIMALS_MAX ? decimals : null;
  let volumeQuote: string | null = null;
  let volumeReason: string | null = null;
  if (sums) {
    if (usableDecimals !== null) volumeQuote = formatRawQuote(sums.raw, usableDecimals);
    else volumeReason = TERMINAL_WINDOW_REASONS.quoteDecimalsUnknown;
  }
  let volumeUsd: string | null = null;
  let volumeUsdReason: string | null = null;
  if (volumeQuote === null) volumeUsdReason = coverageReason ?? volumeReason;
  else if (input.quote.isUsdStable) volumeUsd = volumeQuote;
  else volumeUsdReason = TERMINAL_WINDOW_REASONS.usdNotStable;
  const price = windowPriceChange(input, startMs, endMs, horizonStartMs, sums ? sums.trades : null);
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    priceChangePct: price.pct,
    volumeQuote,
    volumeUsd,
    trades: sums ? sums.trades : null,
    buys: sums ? sums.buys : null,
    sells: sums ? sums.sells : null,
    coverage,
    asOf: isoOrNull(asOfMs),
    coveredFrom: isoOrNull(coveredFromMs),
    reason: coverageReason ?? volumeReason ?? price.reason ?? volumeUsdReason,
    priceChangeReason: price.reason,
    volumeUsdReason,
    priceBasis: price.basis,
  };
}

export function buildDiscoveryFreshness(input: Pick<TerminalWindowInput, "lastSwapAtMs"> & { cursorThroughMs: number | null }, now: Date | number): DiscoveryFreshness {
  const endMs = terminalWindowEndMs(now);
  return {
    lastSwapAt: isoOrNull(input.lastSwapAtMs),
    metricsAsOf: input.cursorThroughMs === null ? null : new Date(Math.min(input.cursorThroughMs, endMs)).toISOString(),
    generatedAt: new Date(nowMs(now)).toISOString(),
  };
}

/** `windows` + `freshness` for one market. The only place both windows are assembled. */
export function buildDiscoveryTerminalWindows(input: TerminalWindowInput, now: Date | number): DiscoveryMarketWindowMetrics {
  const bounds = terminalWindowBounds(now);
  return {
    windows: {
      m5: buildDiscoveryWindowMetrics(input, bounds.m5, bounds.h1.startMs),
      h1: buildDiscoveryWindowMetrics(input, bounds.h1, bounds.h1.startMs),
    },
    freshness: buildDiscoveryFreshness({ lastSwapAtMs: input.lastSwapAtMs, cursorThroughMs: input.coverage.cursorThroughMs }, now),
  };
}

/** Both windows "unavailable" with one reason: used when the rows could not be read. Never zeros. */
export function unavailableDiscoveryTerminalWindows(now: Date | number, reason: string, lastSwapAtMs: number | null = null): DiscoveryMarketWindowMetrics {
  const bounds = terminalWindowBounds(now);
  const window = (b: TerminalWindowBounds): DiscoveryWindowMetrics => ({
    start: new Date(b.startMs).toISOString(),
    end: new Date(b.endMs).toISOString(),
    priceChangePct: null,
    volumeQuote: null,
    volumeUsd: null,
    trades: null,
    buys: null,
    sells: null,
    coverage: "unavailable",
    asOf: null,
    coveredFrom: null,
    reason,
    priceChangeReason: reason,
    volumeUsdReason: reason,
    priceBasis: null,
  });
  return {
    windows: { m5: window(bounds.m5), h1: window(bounds.h1) },
    freshness: { lastSwapAt: isoOrNull(lastSwapAtMs), metricsAsOf: null, generatedAt: new Date(nowMs(now)).toISOString() },
  };
}
