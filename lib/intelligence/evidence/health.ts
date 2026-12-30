import type { GatePolicy, HealthAssessment, IndexerCheckpoint, MarketKey } from "./types";

export const DEFAULT_POLICY: Readonly<GatePolicy> = {
  maxCheckpointAgeMs: 2 * 60 * 1000,
  maxHeadSampleAgeMs: 2 * 60 * 1000,
  maxWindowEndAgeMs: 5 * 60 * 1000,
  maxSafeBlockLag: 32,
  maxFutureTimestampSkewMs: 30 * 1000,
  maxRecords: 10_000,
};

const isValidBlock = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

export function assessIndexerHealth(
  key: MarketKey,
  checkpoint: IndexerCheckpoint | null,
  nowMs: number,
  policy: Readonly<GatePolicy> = DEFAULT_POLICY,
): HealthAssessment {
  const base = { evaluatedAtMs: nowMs };
  if (!checkpoint) return { ...base, status: "UNKNOWN", lagBlocks: null, checkpointAgeMs: null, reasons: ["No checkpoint available"] };
  if (checkpoint.chainId !== key.chainId || checkpoint.venueId !== key.venueId) {
    return { ...base, status: "UNKNOWN", lagBlocks: null, checkpointAgeMs: null, reasons: ["Checkpoint market/chain mismatch"] };
  }
  if (!Number.isFinite(nowMs) || !isValidBlock(checkpoint.lastIndexedBlock) || !Number.isFinite(checkpoint.checkpointUpdatedAtMs)) {
    return { ...base, status: "UNKNOWN", lagBlocks: null, checkpointAgeMs: null, reasons: ["Invalid checkpoint metadata"] };
  }
  const age = nowMs - checkpoint.checkpointUpdatedAtMs;
  if (age < -policy.maxFutureTimestampSkewMs || age < 0) {
    return { ...base, status: "UNKNOWN", lagBlocks: null, checkpointAgeMs: null, reasons: ["Checkpoint timestamp is in the future"] };
  }
  if (age > policy.maxCheckpointAgeMs) {
    return { ...base, status: "STALE", lagBlocks: null, checkpointAgeMs: age, reasons: ["Indexer checkpoint is too old"] };
  }
  const { safeHeadBlock, safeHeadObservedAtMs } = checkpoint;
  if (safeHeadBlock === null || safeHeadObservedAtMs === null || !isValidBlock(safeHeadBlock) || !Number.isFinite(safeHeadObservedAtMs)) {
    return { ...base, status: "UNKNOWN", lagBlocks: null, checkpointAgeMs: age, reasons: ["Safe chain head unavailable"] };
  }
  const headAge = nowMs - safeHeadObservedAtMs;
  if (headAge < 0 || headAge > policy.maxHeadSampleAgeMs) {
    return { ...base, status: "UNKNOWN", lagBlocks: null, checkpointAgeMs: age, reasons: ["Safe chain head sample is not current"] };
  }
  const lag = safeHeadBlock - checkpoint.lastIndexedBlock;
  if (lag < 0) {
    return { ...base, status: "UNKNOWN", lagBlocks: lag, checkpointAgeMs: age, reasons: ["Checkpoint is ahead of sampled safe head"] };
  }
  if (lag > policy.maxSafeBlockLag) {
    return { ...base, status: "LAGGING", lagBlocks: lag, checkpointAgeMs: age, reasons: ["Indexed block is behind the safe chain head"] };
  }
  return { ...base, status: "HEALTHY", lagBlocks: lag, checkpointAgeMs: age, reasons: [] };
}
