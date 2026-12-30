/**
 * Layer 1 terminal chart helpers (pure, client-safe).
 *
 * Maps Discovery candle API rows into CandleChart rows, guards primary intervals to
 * TERMINAL_CHART_INTERVALS (5m / 1h), and exposes extra stored intervals from the candle
 * pipeline (DISCOVERY_CHART_INTERVALS) without inventing series. No database.
 */
import type { Candle } from "@/lib/api/types";
import { DISCOVERY_CHART_INTERVALS } from "@/lib/discovery/storage-policy";
import {
  TERMINAL_CHART_INTERVALS,
  isTerminalChartInterval,
  type TerminalChartInterval,
} from "@/lib/discovery/terminal-metrics";

export type DiscoveryCandleApiRow = {
  t: string;
  o: string | null;
  h: string | null;
  l: string | null;
  c: string | null;
  oUsd?: string | null;
  hUsd?: string | null;
  lUsd?: string | null;
  cUsd?: string | null;
  volumeQuote?: string | null;
  v?: string | null;
  n: number;
};

export type TerminalChartRows = {
  candles: Candle[];
  hasUsd: boolean;
  /** False when any plotted candle is missing quote volume. The chart must not draw that as zero. */
  hasVolume: boolean;
  /** Null when candles are present; otherwise a short honest reason (never invents rows). */
  emptyReason: string | null;
};

/** Re-export the contract intervals so chart UI never imports DISCOVERY_CHART_INTERVALS directly. */
export { TERMINAL_CHART_INTERVALS, isTerminalChartInterval };
export type { TerminalChartInterval };

/** Intervals the Discovery candle pipeline already persists (storage-policy). */
export const STORED_DISCOVERY_CHART_INTERVALS = DISCOVERY_CHART_INTERVALS;
export type StoredDiscoveryChartInterval = (typeof DISCOVERY_CHART_INTERVALS)[number];

/**
 * Common chart resolutions traders expect that are NOT in the Discovery candle pipeline.
 * The UI may list these as unavailable — never fetch or invent candles for them.
 */
export const UNAVAILABLE_DISCOVERY_CHART_INTERVALS = ["15m", "4h"] as const;
export type UnavailableDiscoveryChartInterval = (typeof UNAVAILABLE_DISCOVERY_CHART_INTERVALS)[number];

/** Any interval the Discovery chart may select when backed by stored candles. */
export type DiscoveryChartSelectableInterval = StoredDiscoveryChartInterval;

const EMPTY_NO_ROWS = "No indexed candles for this interval in retained DEXOMO history.";
const EMPTY_INVALID = "Indexed candle rows were present but none had a usable OHLC for this chart.";

function presentVolume(row: { volumeQuote?: string | null; v?: string | null }): string | null {
  const raw = row.volumeQuote ?? row.v;
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? raw : null;
}

function positiveFinite(value: string | null | undefined): value is string {
  if (value == null || value === "") return false;
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}

/** True when the candle pipeline stores this interval. */
export function isStoredDiscoveryChartInterval(value: unknown): value is StoredDiscoveryChartInterval {
  return typeof value === "string" && (STORED_DISCOVERY_CHART_INTERVALS as readonly string[]).includes(value);
}

/**
 * Extra stored intervals beyond the primary terminal contract (5m/1h).
 * Today that is only "1d" when DISCOVERY_CHART_INTERVALS includes it.
 */
export function extraStoredChartIntervals(): StoredDiscoveryChartInterval[] {
  return STORED_DISCOVERY_CHART_INTERVALS.filter((i) => !isTerminalChartInterval(i));
}

/**
 * Coerce an unknown interval into a selectable Discovery chart interval.
 * Accepts primary terminal intervals and stored extras (e.g. 1d). Anything else → 5m.
 * Does not invent series for unstored resolutions.
 */
export function coerceTerminalChartInterval(value: unknown): DiscoveryChartSelectableInterval {
  if (isStoredDiscoveryChartInterval(value)) return value;
  return "5m";
}

/** True only for the two terminal intervals. */
export function isDiscoveryTerminalChartInterval(value: unknown): value is TerminalChartInterval {
  return isTerminalChartInterval(value);
}

export function chartIntervalUnavailableReason(interval: string): string {
  return `${interval} candles are not stored by the DEXOMO Discovery candle pipeline. DEXOMO does not invent this series.`;
}

/**
 * Map Discovery candle API rows → CandleChart rows.
 * Drops invalid / non-positive OHLC; never synthesizes missing bars. Empty input → empty candles + reason.
 */
export function mapDiscoveryCandlesToChart(rows: readonly DiscoveryCandleApiRow[] | null | undefined): TerminalChartRows {
  if (!rows || rows.length === 0) {
    return { candles: [], hasUsd: false, hasVolume: false, emptyReason: EMPTY_NO_ROWS };
  }

  const valid = [
    ...new Map(
      rows
        .filter(
          (c) =>
            Number.isFinite(Date.parse(c.t)) &&
            positiveFinite(c.o) &&
            positiveFinite(c.h) &&
            positiveFinite(c.l) &&
            positiveFinite(c.c),
        )
        .map((c) => [c.t, c] as const),
    ).values(),
  ].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));

  if (valid.length === 0) {
    return { candles: [], hasUsd: false, hasVolume: false, emptyReason: EMPTY_INVALID };
  }

  const hasUsd = valid.every(
    (c) => positiveFinite(c.oUsd) && positiveFinite(c.hUsd) && positiveFinite(c.lUsd) && positiveFinite(c.cUsd),
  );

  const hasVolume = valid.every((c) => presentVolume(c) != null);
  const candles: Candle[] = valid.map((c) => ({
    t: c.t,
    o: c.o!,
    h: c.h!,
    l: c.l!,
    c: c.c!,
    oUsd: hasUsd ? c.oUsd! : undefined,
    hUsd: hasUsd ? c.hUsd! : undefined,
    lUsd: hasUsd ? c.lUsd! : undefined,
    cUsd: hasUsd ? c.cUsd! : c.c!,
    quoteUsd: "0",
    v: presentVolume(c) ?? "",
    mcap: "0",
    liq: "0",
    n: Number.isFinite(c.n) ? c.n : 0,
  }));

  return { candles, hasUsd, hasVolume, emptyReason: null };
}

/**
 * Honest retained-history label. Never claims full-chain coverage.
 * Indexed + retained trades only; partial by design.
 */
export const RETAINED_HISTORY_LABEL =
  "Partial indexed history · DEXOMO retained trades only. Not full-chain coverage.";

function bucketLabel(interval: DiscoveryChartSelectableInterval): string {
  if (interval === "1h") return "1-hour";
  if (interval === "1d") return "1-day";
  return "5-minute";
}

export function retainedHistoryCopy(
  interval: DiscoveryChartSelectableInterval,
  quoteSymbol: string,
  hasVolume = true,
): string {
  const volume = hasVolume
    ? `Volume in ${quoteSymbol}. `
    : "Quote volume is missing on at least one candle, so the volume pane is omitted rather than drawn as zero. ";
  return `Partial ${bucketLabel(interval)} chart history · DEXOMO indexing and retained trades only. ${volume}Not full-chain coverage.`;
}

export function chartUnavailableReason(kind: "error" | "empty" | "loading"): string {
  if (kind === "error") return "Chart could not load. DEXOMO does not invent candles when the request fails.";
  if (kind === "loading") return "Loading indexed candles…";
  return EMPTY_NO_ROWS;
}
