import { bucketStartUtc } from "./candles";
import { DISCOVERY_STORED_INTERVALS } from "./storage-policy";

export type HistoryGap = { marketId: string; interval: string; openTime: Date; reason: string };

const INTERVAL_MS: Record<string, number> = { "5m": 300_000, "1h": 3_600_000, "1d": 86_400_000 };

/** Every chart bucket whose window overlaps [from, to]. */
export function affectedCandleOpens(from: Date, to: Date, interval: string): Date[] {
  const step = INTERVAL_MS[interval];
  const start = bucketStartUtc(from, interval);
  const end = bucketStartUtc(to, interval);
  if (!step || !start || !end) return [];
  const opens: Date[] = [];
  for (let time = start.getTime(); time <= end.getTime(); time += step) opens.push(new Date(time));
  return opens;
}

export function gapsForOrphan(marketId: string, from: Date, to: Date, reason: string): HistoryGap[] {
  const gaps: HistoryGap[] = [];
  for (const interval of DISCOVERY_STORED_INTERVALS) {
    for (const openTime of affectedCandleOpens(from, to, interval)) {
      gaps.push({ marketId, interval, openTime, reason });
    }
  }
  gaps.push({ marketId, interval: "state", openTime: from, reason });
  return gaps;
}

export function candleIsSuppressed(gaps: HistoryGap[], marketId: string, interval: string, openTime: Date): boolean {
  const open = openTime.getTime();
  return gaps.some((gap) => gap.marketId === marketId && (gap.interval === "state" || (gap.interval === interval && gap.openTime.getTime() === open)));
}

export type CandleReplay = "replace-from-retained" | "suppress";

/** Replay may replace a bucket only from retained raw swaps. A missing raw swap suppresses it. */
export function candleReplayPlan(rawMissing: boolean): CandleReplay {
  return rawMissing ? "suppress" : "replace-from-retained";
}
