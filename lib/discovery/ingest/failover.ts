/**
 * Capability-aware provider selection and checkpoint-preserving failover.
 *
 * Failover never skips a checkpoint, never lowers verification, and never
 * uses public RPC or key rotation to bypass quota. Stream and dataset
 * providers cannot be selected as verification RPC sources.
 */
import type { IngestProviderHealthTracker } from "./health";
import { priorityAllowed, type ProviderQuotaLedger, type RuntimePriority } from "./quota";
import { resolveCapabilityRoute } from "./routing";
import type { DiscoveryIngestEnv } from "./config";
import {
  DiscoveryIngestError,
  type DataCapability,
  type IngestCheckpoint,
  type IngestProviderId,
} from "./types";

export type FailoverCandidate = {
  provider: IngestProviderId;
  quota: ProviderQuotaLedger;
};

const VERIFICATION_CAPABILITIES: DataCapability[] = [
  "contractIdentification",
  "stateVerification",
  "tokenMetadata",
];

function isVerificationRpcProvider(provider: IngestProviderId): boolean {
  return provider !== "goldsky-raw-blocks-logs" && provider !== "graph-substreams" && provider !== "pinax-substreams";
}

export function selectEligibleProvider(input: {
  capability: DataCapability;
  priority: RuntimePriority;
  candidates: readonly FailoverCandidate[];
  health: IngestProviderHealthTracker;
  env: DiscoveryIngestEnv;
  now?: Date;
}): IngestProviderId {
  for (const candidate of input.candidates) {
    if (!input.health.eligible(candidate.provider)) continue;
    if (VERIFICATION_CAPABILITIES.includes(input.capability) && !isVerificationRpcProvider(candidate.provider)) {
      continue;
    }
    const snapshot = candidate.quota.snapshot(input.now);
    if (snapshot.band === "unestablished" || snapshot.band === "hard-cutoff" || snapshot.remaining === 0) continue;
    if (!priorityAllowed(input.priority, snapshot.band)) continue;
    let route;
    try {
      route = resolveCapabilityRoute(input.capability, {
        ...input.env,
        DISCOVERY_INGEST_HISTORICAL_PROVIDER: candidate.provider,
        DISCOVERY_INGEST_LIVE_PROVIDER: candidate.provider,
        DISCOVERY_INGEST_CONTRACT_PROVIDER: candidate.provider,
        DISCOVERY_INGEST_STATE_PROVIDER: candidate.provider,
        DISCOVERY_INGEST_METADATA_PROVIDER: candidate.provider,
      });
    } catch {
      continue;
    }
    if (route.status === "unavailable") continue;
    if (route.provider !== candidate.provider) continue;
    return candidate.provider;
  }
  throw new DiscoveryIngestError(
    "no-eligible-provider",
    `No eligible provider can serve ${input.capability}. Affected processing stays paused.`,
  );
}

export function preserveCheckpointOnFailover<T>(
  checkpoint: IngestCheckpoint,
  run: () => T,
): { checkpoint: IngestCheckpoint; result?: T; error?: unknown } {
  try {
    return { checkpoint, result: run() };
  } catch (error) {
    return { checkpoint, error };
  }
}
