/**
 * Historical coverage and freshness reporting.
 *
 * Cursor advancement is not proof of complete coverage. Historical and
 * near-head checkpoints stay independent. Gaps are recorded, never skipped.
 */
import { DiscoveryIngestError } from "./types";

export type CoverageStatus = "complete" | "incomplete" | "gap" | "stale" | "unavailable";

export type CoverageRange = {
  from: bigint;
  to: bigint;
  status: Exclude<CoverageStatus, "stale" | "unavailable">;
};

export type CoverageCheckpoint = {
  lastBlock: bigint;
  hash: string;
};

export type CoverageReport = {
  historical: CoverageCheckpoint | null;
  nearHead: CoverageCheckpoint | null;
  completeRanges: CoverageRange[];
  gaps: CoverageRange[];
  cursorAdvanced: boolean;
  completeCoverage: boolean;
  freshness: CoverageStatus;
  reason: string;
};

function overlaps(left: CoverageRange, right: CoverageRange): boolean {
  return left.from <= right.to && right.from <= left.to;
}

export class HistoricalCoverageLedger {
  historical: CoverageCheckpoint | null = null;
  nearHead: CoverageCheckpoint | null = null;
  private readonly ranges: CoverageRange[] = [];

  advanceHistoricalCursor(checkpoint: CoverageCheckpoint): void {
    this.historical = checkpoint;
  }

  advanceNearHeadCursor(checkpoint: CoverageCheckpoint): void {
    this.nearHead = checkpoint;
  }

  markComplete(from: bigint, to: bigint): void {
    if (to < from) {
      throw new DiscoveryIngestError("malformed-coverage", "Coverage range is inverted.");
    }
    const next: CoverageRange = { from, to, status: "complete" };
    if (this.ranges.some((range) => range.status === "gap" && overlaps(range, next))) {
      throw new DiscoveryIngestError("coverage-gap", "Complete coverage cannot hide a recorded gap.");
    }
    this.ranges.push(next);
  }

  recordGap(from: bigint, to: bigint): void {
    if (to < from) {
      throw new DiscoveryIngestError("malformed-coverage", "Coverage gap is inverted.");
    }
    this.ranges.push({ from, to, status: "gap" });
  }

  recordIncomplete(from: bigint, to: bigint): void {
    if (to < from) {
      throw new DiscoveryIngestError("malformed-coverage", "Incomplete coverage range is inverted.");
    }
    this.ranges.push({ from, to, status: "incomplete" });
  }

  /**
   * Recover a previously recorded gap after verified contiguous coverage.
   * A complete mark still cannot hide an unrecovered overlapping gap.
   */
  recoverGap(from: bigint, to: bigint): void {
    if (to < from) {
      throw new DiscoveryIngestError("malformed-coverage", "Recovered coverage range is inverted.");
    }
    const remaining: CoverageRange[] = [];
    for (const range of this.ranges) {
      if (range.status !== "gap" || !overlaps(range, { from, to, status: "gap" })) {
        remaining.push(range);
        continue;
      }
      if (range.from < from) remaining.push({ from: range.from, to: from - 1n, status: "gap" });
      if (range.to > to) remaining.push({ from: to + 1n, to: range.to, status: "gap" });
    }
    this.ranges.length = 0;
    this.ranges.push(...remaining);
    this.markComplete(from, to);
  }

  covers(from: bigint, to: bigint): boolean {
    if (this.gaps().some((gap) => overlaps(gap, { from, to, status: "gap" }))) return false;
    if (this.ranges.some((range) => range.status === "incomplete" && overlaps(range, { from, to, status: "incomplete" }))) {
      return false;
    }
    let cursor = from;
    const complete = this.completeRanges().sort((left, right) => (left.from < right.from ? -1 : 1));
    for (const range of complete) {
      if (range.to < cursor) continue;
      if (range.from > cursor) return false;
      if (range.to >= cursor) cursor = range.to + 1n;
      if (cursor > to) return true;
    }
    return cursor > to;
  }

  report(input: { nowMs: number; lastObservedMs: number | null; staleAfterMs: number; requiredFrom: bigint; requiredTo: bigint }): CoverageReport {
    const gaps = this.gaps();
    const completeCoverage = this.covers(input.requiredFrom, input.requiredTo);
    const cursorAdvanced = this.historical != null || this.nearHead != null;
    let freshness: CoverageStatus = "unavailable";
    let reason = "No indexed observation is available.";
    if (input.lastObservedMs != null) {
      const age = input.nowMs - input.lastObservedMs;
      if (age > input.staleAfterMs) {
        freshness = "stale";
        reason = "Indexed data is older than the freshness bound.";
      } else if (!completeCoverage) {
        freshness = gaps.length > 0 ? "gap" : "incomplete";
        reason = "Cursor advancement is not proof of complete coverage.";
      } else {
        freshness = "complete";
        reason = "Required range is complete and fresh.";
      }
    }
    return {
      historical: this.historical,
      nearHead: this.nearHead,
      completeRanges: this.completeRanges(),
      gaps,
      cursorAdvanced,
      completeCoverage,
      freshness,
      reason,
    };
  }

  completeRanges(): CoverageRange[] {
    return this.ranges.filter((range) => range.status === "complete");
  }

  gaps(): CoverageRange[] {
    return this.ranges.filter((range) => range.status === "gap");
  }
}

export function failClosedIfCoverageUnavailable(report: CoverageReport, operation: string): void {
  if (report.freshness === "unavailable" || report.freshness === "stale" || report.freshness === "gap" || !report.completeCoverage) {
    throw new DiscoveryIngestError(
      "coverage-unavailable",
      `${operation} fails closed because discovery coverage is ${report.freshness}.`,
    );
  }
}
