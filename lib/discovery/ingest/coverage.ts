/**
 * Historical coverage and freshness reporting.
 *
 * Cursor advancement is not proof of complete coverage. Historical and
 * near-head checkpoints stay independent. Gaps are recorded, never skipped.
 */
import { discoveryVenueRegistry } from "../venue-registry";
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

export type CoverageWindowKind = "historical" | "near-head";

export type CoverageReport = {
  historical: CoverageCheckpoint | null;
  nearHead: CoverageCheckpoint | null;
  completeRanges: CoverageRange[];
  incompleteRanges: CoverageRange[];
  gaps: CoverageRange[];
  cursorAdvanced: boolean;
  completeCoverage: boolean;
  freshness: CoverageStatus;
  reason: string;
};

export type VenueWindowCoverageReport = CoverageReport & {
  venueId: string;
  window: CoverageWindowKind;
  startBlock: bigint | null;
};

export type VenueCoverageRegistration = {
  venueId: string;
  startBlock: bigint | null;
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
    if (to < from) return false;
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
    const inverted = input.requiredTo < input.requiredFrom;
    const completeCoverage = !inverted && this.covers(input.requiredFrom, input.requiredTo);
    const cursorAdvanced = this.historical != null || this.nearHead != null;
    let freshness: CoverageStatus = "unavailable";
    let reason = "No indexed observation is available.";
    if (inverted) {
      freshness = "incomplete";
      reason = "Required coverage range is empty or inverted. Empty ranges are not complete.";
    } else if (input.lastObservedMs != null) {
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
      incompleteRanges: this.incompleteRanges(),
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

  incompleteRanges(): CoverageRange[] {
    return this.ranges.filter((range) => range.status === "incomplete");
  }

  gaps(): CoverageRange[] {
    return this.ranges.filter((range) => range.status === "gap");
  }
}

function unavailableVenueReport(input: {
  venueId: string;
  window: CoverageWindowKind;
  startBlock: bigint | null;
  reason: string;
}): VenueWindowCoverageReport {
  return {
    venueId: input.venueId,
    window: input.window,
    startBlock: input.startBlock,
    historical: null,
    nearHead: null,
    completeRanges: [],
    incompleteRanges: [],
    gaps: [],
    cursorAdvanced: false,
    completeCoverage: false,
    freshness: "unavailable",
    reason: input.reason,
  };
}

/** Per-venue historical and near-head ledgers. A null start block stays unavailable. */
export class VenueCoverageBook {
  private readonly historical = new Map<string, HistoricalCoverageLedger>();
  private readonly nearHead = new Map<string, HistoricalCoverageLedger>();
  private readonly startBlocks = new Map<string, bigint | null>();

  constructor(venues: readonly VenueCoverageRegistration[]) {
    for (const venue of venues) {
      this.startBlocks.set(venue.venueId, venue.startBlock);
      this.historical.set(venue.venueId, new HistoricalCoverageLedger());
      this.nearHead.set(venue.venueId, new HistoricalCoverageLedger());
    }
  }

  ledger(venueId: string, window: CoverageWindowKind): HistoricalCoverageLedger {
    const ledgers = window === "historical" ? this.historical : this.nearHead;
    const ledger = ledgers.get(venueId);
    if (!ledger) {
      throw new DiscoveryIngestError("unknown-venue", `Coverage book has no ledger for ${venueId}.`);
    }
    return ledger;
  }

  report(input: {
    venueId: string;
    window: CoverageWindowKind;
    nowMs: number;
    lastObservedMs: number | null;
    staleAfterMs: number;
    requiredFrom: bigint;
    requiredTo: bigint;
  }): VenueWindowCoverageReport {
    if (!this.startBlocks.has(input.venueId)) {
      return unavailableVenueReport({
        venueId: input.venueId,
        window: input.window,
        startBlock: null,
        reason: `Venue ${input.venueId} is not registered for coverage.`,
      });
    }
    const startBlock = this.startBlocks.get(input.venueId) ?? null;
    if (startBlock == null) {
      return unavailableVenueReport({
        venueId: input.venueId,
        window: input.window,
        startBlock: null,
        reason: `${input.venueId} coverage is missing because startBlock is null.`,
      });
    }
    const ledger = this.ledger(input.venueId, input.window);
    const report = ledger.report(input);
    return { ...report, venueId: input.venueId, window: input.window, startBlock };
  }
}

/** Read-only registry view. V3 stays missing while startBlock is null. */
export function venueCoverageBookFromRegistry(): VenueCoverageBook {
  return new VenueCoverageBook(
    discoveryVenueRegistry().map((venue) => ({ venueId: venue.venueId, startBlock: venue.startBlock })),
  );
}

export function failClosedIfCoverageUnavailable(report: CoverageReport, operation: string): void {
  if (report.freshness === "unavailable" || report.freshness === "stale" || report.freshness === "gap" || !report.completeCoverage) {
    throw new DiscoveryIngestError(
      "coverage-unavailable",
      `${operation} fails closed because discovery coverage is ${report.freshness}.`,
    );
  }
}
