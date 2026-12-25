/**
 * Ingest provider health and availability tracking.
 *
 * Health is local observation of fixture or later authorized probes.
 * It never fabricates availability and never writes canonical tables.
 */
import { INGEST_PROVIDER_IDS, type IngestProviderId } from "./types";

export function defaultIngestHealthTracker(): IngestProviderHealthTracker {
  return new IngestProviderHealthTracker(INGEST_PROVIDER_IDS);
}

export type ProviderHealthStatus = "unknown" | "healthy" | "degraded" | "disconnected" | "exhausted" | "disabled";

export type ProviderHealthRecord = {
  provider: IngestProviderId;
  status: ProviderHealthStatus;
  consecutiveFailures: number;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
  reason: string;
};

const DISCONNECT_AFTER = 3;

export class IngestProviderHealthTracker {
  private readonly rows = new Map<IngestProviderId, ProviderHealthRecord>();

  constructor(providers: readonly IngestProviderId[]) {
    for (const provider of providers) {
      this.rows.set(provider, {
        provider,
        status: "unknown",
        consecutiveFailures: 0,
        lastSuccessAt: null,
        lastErrorAt: null,
        lastErrorCode: null,
        reason: "No authorized observation yet.",
      });
    }
  }

  recordSuccess(provider: IngestProviderId, observedAt: string): ProviderHealthRecord {
    const current = this.require(provider);
    const next: ProviderHealthRecord = {
      ...current,
      status: "healthy",
      consecutiveFailures: 0,
      lastSuccessAt: observedAt,
      reason: "Last authorized observation succeeded.",
    };
    this.rows.set(provider, next);
    return next;
  }

  recordFailure(provider: IngestProviderId, observedAt: string, code: string, reason: string): ProviderHealthRecord {
    const current = this.require(provider);
    const consecutiveFailures = current.consecutiveFailures + 1;
    const status: ProviderHealthStatus =
      code === "budget-exhausted" || code === "credit-expired" || code === "hard-limit-unestablished"
        ? code === "hard-limit-unestablished"
          ? "disabled"
          : "exhausted"
        : consecutiveFailures >= DISCONNECT_AFTER
          ? "disconnected"
          : "degraded";
    const next: ProviderHealthRecord = {
      ...current,
      status,
      consecutiveFailures,
      lastErrorAt: observedAt,
      lastErrorCode: code,
      reason,
    };
    this.rows.set(provider, next);
    return next;
  }

  markDisabled(provider: IngestProviderId, reason: string): ProviderHealthRecord {
    const current = this.require(provider);
    const next: ProviderHealthRecord = {
      ...current,
      status: "disabled",
      reason,
    };
    this.rows.set(provider, next);
    return next;
  }

  get(provider: IngestProviderId): ProviderHealthRecord {
    return this.require(provider);
  }

  eligible(provider: IngestProviderId): boolean {
    const status = this.require(provider).status;
    return status === "healthy" || status === "degraded";
  }

  snapshot(): ProviderHealthRecord[] {
    return [...this.rows.values()];
  }

  private require(provider: IngestProviderId): ProviderHealthRecord {
    const row = this.rows.get(provider);
    if (!row) {
      throw new Error(`Health tracker has no record for ${provider}.`);
    }
    return row;
  }
}
