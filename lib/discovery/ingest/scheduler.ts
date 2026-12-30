/**
 * Historical and near-head scheduling.
 *
 * P0-P4 are runtime priorities. They do not reorder the engineering ledger.
 * Exhausted providers pause work, preserve checkpoints, and record gaps.
 */
import type { HistoricalCoverageLedger } from "./coverage";
import type { IngestProviderHealthTracker } from "./health";
import { priorityAllowed, type ProviderQuotaLedger, type RuntimePriority } from "./quota";
import { DiscoveryIngestError, type IngestCheckpoint, type IngestProviderId } from "./types";

export type ScheduledIngestWork = {
  kind: "historical" | "near-head" | "verification";
  priority: RuntimePriority;
  from: bigint;
  to: bigint;
};

export type ScheduleDecision =
  | { status: "run"; work: ScheduledIngestWork; provider: IngestProviderId }
  | { status: "paused"; work: ScheduledIngestWork; reason: string; checkpoint: IngestCheckpoint };

export function scheduleIngestWork(input: {
  work: ScheduledIngestWork;
  provider: IngestProviderId;
  quota: ProviderQuotaLedger;
  health: IngestProviderHealthTracker;
  checkpoint: IngestCheckpoint;
  coverage: HistoricalCoverageLedger;
  now?: Date;
}): ScheduleDecision {
  const snapshot = input.quota.snapshot(input.now);
  const band = snapshot.band === "unestablished" ? "hard-cutoff" : snapshot.band;
  const blocked =
    !input.health.eligible(input.provider) ||
    snapshot.band === "unestablished" ||
    snapshot.band === "hard-cutoff" ||
    snapshot.remaining === 0 ||
    !priorityAllowed(input.work.priority, band);
  if (blocked) {
    if (input.work.kind === "historical" || input.work.kind === "near-head") {
      input.coverage.recordGap(input.work.from, input.work.to);
    }
    return {
      status: "paused",
      work: input.work,
      reason: `${input.provider} cannot run ${input.work.priority} ${input.work.kind} work.`,
      checkpoint: input.checkpoint,
    };
  }
  return { status: "run", work: input.work, provider: input.provider };
}

export function requireRunnableSchedule(decision: ScheduleDecision): ScheduledIngestWork {
  if (decision.status === "paused") {
    throw new DiscoveryIngestError("ingest-paused", `${decision.reason} Checkpoint was not moved.`);
  }
  return decision.work;
}
