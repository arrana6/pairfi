import { bucketStart } from "@/lib/analytics/math";

export type HistoryGapStamp = { bucket: string; openTime: Date };

export type RecoveryReconciliation = "complete" | "incomplete";

export type RecoveryView = {
  status: string;
  proposedNumber: bigint | null;
  /** Absent on older rows. Only an explicit complete reconciliation lifts the ceiling. */
  reconciliation?: RecoveryReconciliation | null;
};

export function reconciliationOf(evidence: unknown): RecoveryReconciliation | null {
  if (!evidence || typeof evidence !== "object") return null;
  const value = (evidence as { reconciliation?: unknown }).reconciliation;
  return value === "complete" || value === "incomplete" ? value : null;
}

export function recoveryViewFromRow(row: { status: string; proposedNumber: bigint | null; evidenceJson?: unknown }): RecoveryView {
  return { status: row.status, proposedNumber: row.proposedNumber, reconciliation: reconciliationOf(row.evidenceJson) };
}

/**
 * A checkpoint move does not make fork facts canonical. The ceiling stays until reconciliation
 * is explicitly complete, including resumed and failed rows that never finished it.
 */
export function recoveryHidesPostAncestor(recovery: RecoveryView | null | undefined): boolean {
  if (!recovery || recovery.status === "refused" || recovery.reconciliation === "complete") return false;
  if (recovery.proposedNumber == null) return recovery.status === "open" || recovery.status === "verified";
  return recovery.status === "open"
    || recovery.status === "verified"
    || recovery.status === "applied"
    || recovery.status === "resumed"
    || recovery.status === "failed";
}

/** Lowest unfinished ancestor. A completed recovery does not keep hiding later canonical trades. */
export function combinedRecoveryView(views: RecoveryView[]): RecoveryView | null {
  const hiding = views.filter((view) => recoveryHidesPostAncestor(view));
  if (!hiding.length) return null;
  let selected = hiding[0]!;
  for (const view of hiding) {
    if (view.proposedNumber == null) return view;
    if (selected.proposedNumber == null || view.proposedNumber < selected.proposedNumber) selected = view;
  }
  return selected;
}

/**
 * A trade at or below the proposed ancestor stays. Without an ancestor, nothing above the
 * unknown fork point can be proven, so the public series is withheld.
 */
export function tradeIsCanonical(blockNumber: bigint, recovery: RecoveryView | null | undefined): boolean {
  if (!recoveryHidesPostAncestor(recovery)) return true;
  if (recovery?.proposedNumber == null) return false;
  return blockNumber <= recovery.proposedNumber;
}

export function candleIsGapped(bucket: string, openTime: Date, gaps: HistoryGapStamp[]): boolean {
  const open = openTime.getTime();
  return gaps.some((gap) => gap.bucket === bucket && gap.openTime.getTime() === open);
}

export function suppressGappedCandles<T extends { t: string }>(bucket: string, candles: T[], gaps: HistoryGapStamp[]): T[] {
  return candles.filter((candle) => !candleIsGapped(bucket, new Date(candle.t), gaps));
}

export function tradeFallsInGap(timestamp: Date, gaps: HistoryGapStamp[]): boolean {
  return gaps.some((gap) => {
    const open = bucketStart(timestamp, gap.bucket);
    return open.getTime() === gap.openTime.getTime();
  });
}

/** Snapshot and heartbeat writers skip a gapped bucket. They do not delete the gap. */
export function snapshotWritePlan(bucket: string, openTime: Date, gaps: HistoryGapStamp[]): "skip-gapped" | "write" {
  return candleIsGapped(bucket, openTime, gaps) ? "skip-gapped" : "write";
}

export function gapsAfterObservation(gaps: HistoryGapStamp[]): HistoryGapStamp[] {
  return gaps.slice();
}

export function chartHistoryAfterSuppression(input: { gaps: number; recoveryOpen: boolean; dropped: boolean }): "incomplete" | "unchanged" {
  return input.gaps > 0 || input.recoveryOpen || input.dropped ? "incomplete" : "unchanged";
}
