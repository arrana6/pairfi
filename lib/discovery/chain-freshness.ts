import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "./head-publication";

/** A head older than this is not evidence. Missing head is never current. */
export const DISCOVERY_HEAD_MAX_AGE_MS = 45_000;

/** Blocks a caught-up tail may sit behind a confirmed head between polls. */
export const DISCOVERY_CURRENT_LAG_BLOCKS = 2_008n;

export const LIVE_FRESHNESS_VENUES = ["uniswap-v2", "uniswap-v4"] as const;

export type IndexingFreshness =
  | "unavailable"
  | "unverified"
  | "historical"
  | "incomplete"
  | "lagging"
  | "current";

export type FreshnessCheckpoint = {
  venueId: string;
  lastBlock: bigint | string | number | null;
  safeBlock: bigint | string | number | null;
  updatedAt: Date | string | null;
};

export type FreshnessReport = {
  classification: IndexingFreshness;
  reason: string;
  headPublicationEnabled: boolean;
  indexedBlock: string | null;
  safeBlock: string | null;
  checkpointUpdatedAt: string | null;
  observedHead: string | null;
  safeHead: string | null;
  lagBlocks: string | null;
  observedAt: string | null;
};

function asBigint(value: bigint | string | number | null | undefined): bigint | null {
  if (value == null || value === "") return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function asIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/**
 * Checkpoint time is not chain freshness. Head publication is disabled, so this
 * report does not invent a head, a lag, or a current classification.
 * A supplied head is ignored until publication is enabled.
 */
export function classifyIndexingFreshness(input: {
  checkpoints: FreshnessCheckpoint[];
  observedHead?: bigint | null;
  safeHead?: bigint | null;
  observedAt?: Date | string | null;
  headPublicationEnabled?: boolean;
  complete?: boolean;
  nowMs?: number;
  maxHeadAgeMs?: number;
  maxLagBlocks?: bigint;
}): FreshnessReport {
  const enabled = input.headPublicationEnabled ?? DISCOVERY_HEAD_PUBLICATION_ENABLED;
  const now = input.nowMs ?? Date.now();
  const live = input.checkpoints.filter((row) =>
    (LIVE_FRESHNESS_VENUES as readonly string[]).includes(row.venueId),
  );
  const indexed = live
    .map((row) => ({ row, block: asBigint(row.lastBlock), safe: asBigint(row.safeBlock) }))
    .filter((row): row is { row: FreshnessCheckpoint; block: bigint; safe: bigint } => row.block != null && row.safe != null);
  const oldest = indexed.reduce<(typeof indexed)[number] | null>((best, row) => {
    if (!best || row.block < best.block) return row;
    return best;
  }, null);
  const base = {
    headPublicationEnabled: enabled,
    indexedBlock: oldest?.block.toString() ?? null,
    safeBlock: oldest?.safe.toString() ?? null,
    checkpointUpdatedAt: oldest ? asIso(oldest.row.updatedAt) : null,
    observedHead: null as string | null,
    safeHead: null as string | null,
    lagBlocks: null as string | null,
    observedAt: null as string | null,
  };
  if (!oldest) {
    return { ...base, classification: "unavailable", reason: "checkpoint-missing" };
  }
  if (!enabled) {
    return { ...base, classification: "unverified", reason: "head-publication-disabled" };
  }
  const observedAt = asIso(input.observedAt);
  const observedMs = observedAt ? Date.parse(observedAt) : NaN;
  const ageLimit = input.maxHeadAgeMs ?? DISCOVERY_HEAD_MAX_AGE_MS;
  const head = input.observedHead ?? null;
  const safe = input.safeHead ?? null;
  if (head == null || safe == null || !Number.isFinite(observedMs)) {
    return { ...base, classification: "unverified", reason: "head-missing", observedAt };
  }
  if (now - observedMs > ageLimit) {
    return { ...base, classification: "unverified", reason: "head-stale", observedAt };
  }
  if (head < safe || oldest.block > head) {
    return {
      ...base,
      classification: "unverified",
      reason: "head-inconsistent",
      observedHead: head.toString(),
      safeHead: safe.toString(),
      observedAt,
    };
  }
  const lag = head - oldest.block;
  const withHead = {
    ...base,
    observedHead: head.toString(),
    safeHead: safe.toString(),
    lagBlocks: lag.toString(),
    observedAt,
  };
  if (input.complete === false) {
    return { ...withHead, classification: "incomplete", reason: "window-incomplete" };
  }
  const maxLag = input.maxLagBlocks ?? DISCOVERY_CURRENT_LAG_BLOCKS;
  if (lag > maxLag) return { ...withHead, classification: "historical", reason: "beyond-live-lag" };
  if (lag > 0n) return { ...withHead, classification: "lagging", reason: "behind-head" };
  return { ...withHead, classification: "current", reason: "at-head" };
}

export function freshnessFromCheckpoints(checkpoints: FreshnessCheckpoint[], nowMs = Date.now()): FreshnessReport {
  return classifyIndexingFreshness({
    checkpoints,
    headPublicationEnabled: DISCOVERY_HEAD_PUBLICATION_ENABLED,
    nowMs,
  });
}
