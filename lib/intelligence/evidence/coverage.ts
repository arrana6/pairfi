import type { Coverage } from "./types";

export type HistoryIntervalKind =
  | "verified-empty"
  | "verified-activity"
  | "incomplete-or-expired"
  | "unverified-range"
  | "reorganized";

export interface HistoryInterval {
  startMs: number;
  endMs: number;
  kind: HistoryIntervalKind;
}

export interface HistoryCoverage {
  coverage: Coverage;
  intervals: HistoryInterval[];
  /** True only for expired or explicitly incomplete indexer history. Unknown is not a gap. */
  historyGap: boolean;
  verifiedEmptyOpenTimes: number[];
}

export interface IndexedCoverageInput {
  startMs: number;
  endMs: number;
  bucketMs: number;
  /** DiscoveryMetricCursor.since. Null means contiguous coverage was not established. */
  cursorSinceMs: number | null;
  /** DiscoveryMetricCursor.through. */
  cursorThroughMs: number | null;
  /** DiscoveredMarket.metricsSince. Null means this market has no proven metric start. */
  metricsSinceMs: number | null;
  /** Open times that contain indexed activity. An absent time is not, by itself, a chain gap. */
  activityOpenTimes: number[];
  /** Start of the retention window for this claim. Null means that claim cannot be proven. */
  retentionStartMs: number | null;
  unverifiedObservations: number;
  reorganized: boolean;
  /** Rows in DiscoveryHistoryGap. Null means the ledger was not read. Zero does not prove coverage. */
  recordedHistoryGaps?: number | null;
  /** Candles are not a chain-coverage ledger. A missing candle stays unknown. */
  claim: "metric-aggregate" | "raw-swaps" | "candles";
}

function span(startMs: number, endMs: number, kind: HistoryIntervalKind): HistoryInterval {
  return { startMs, endMs, kind };
}

/**
 * Coverage is proven only by the Discovery metric cursor and this market's metricsSince.
 * A missing metric or candle row inside an unproven range stays unknown.
 * A missing metric row inside a proven range is verified empty, not missing blockchain history.
 */
export function assessIndexedCoverage(input: IndexedCoverageInput): HistoryCoverage {
  const empty = (coverage: Coverage, intervals: HistoryInterval[] = [], historyGap = false): HistoryCoverage => ({
    coverage,
    intervals,
    historyGap,
    verifiedEmptyOpenTimes: [],
  });
  if (input.reorganized) return empty("unknown", [span(input.startMs, input.endMs, "reorganized")]);
  if ((input.recordedHistoryGaps ?? 0) > 0) {
    return empty("unknown", [span(input.startMs, input.endMs, "incomplete-or-expired")], true);
  }
  if (
    !Number.isSafeInteger(input.bucketMs) ||
    input.bucketMs <= 0 ||
    input.endMs <= input.startMs ||
    (input.endMs - input.startMs) % input.bucketMs !== 0
  ) {
    return empty("unknown", [span(input.startMs, input.endMs, "unverified-range")]);
  }
  if (input.unverifiedObservations > 0) return empty("unknown", [span(input.startMs, input.endMs, "unverified-range")]);
  if (input.retentionStartMs === null || input.cursorThroughMs === null) {
    return empty("unknown", [span(input.startMs, input.endMs, "unverified-range")]);
  }
  if (input.cursorSinceMs === null || input.metricsSinceMs === null) {
    return empty("unknown", [span(input.startMs, input.endMs, "incomplete-or-expired")], true);
  }

  const provenStart = Math.max(input.cursorSinceMs, input.metricsSinceMs, input.retentionStartMs);
  const provenEnd = input.cursorThroughMs;
  const activity = new Set(input.activityOpenTimes);
  const intervals: HistoryInterval[] = [];
  const verifiedEmptyOpenTimes: number[] = [];
  let open: { startMs: number; kind: HistoryIntervalKind } | null = null;
  const close = (endMs: number) => {
    if (!open || open.startMs === endMs) return;
    intervals.push(span(open.startMs, endMs, open.kind));
    open = null;
  };
  const mark = (time: number, kind: HistoryIntervalKind) => {
    if (!open || open.kind !== kind) {
      close(time);
      open = { startMs: time, kind };
    }
  };

  for (let time = input.startMs; time < input.endMs; time += input.bucketMs) {
    const proven = time >= provenStart && time + input.bucketMs <= provenEnd;
    if (!proven) {
      const expired = time < input.retentionStartMs || time < input.metricsSinceMs;
      mark(time, expired ? "incomplete-or-expired" : "unverified-range");
      continue;
    }
    if (activity.has(time)) {
      mark(time, "verified-activity");
      continue;
    }
    if (input.claim === "candles") {
      mark(time, "unverified-range");
      continue;
    }
    mark(time, "verified-empty");
    verifiedEmptyOpenTimes.push(time);
  }
  close(input.endMs);

  const kinds = new Set(intervals.map((interval) => interval.kind));
  const historyGap = kinds.has("incomplete-or-expired");
  if (input.claim === "candles" && (kinds.has("unverified-range") || kinds.has("incomplete-or-expired"))) {
    return { coverage: "unknown", intervals, historyGap, verifiedEmptyOpenTimes: [] };
  }
  if (kinds.has("unverified-range") || kinds.has("reorganized") || kinds.has("incomplete-or-expired")) {
    const provenKinds = intervals.filter((interval) => interval.kind === "verified-empty" || interval.kind === "verified-activity");
    const coverage = provenKinds.length > 0 ? "partial" : "unknown";
    return { coverage, intervals, historyGap, verifiedEmptyOpenTimes: [] };
  }
  return { coverage: "complete", intervals, historyGap: false, verifiedEmptyOpenTimes };
}
