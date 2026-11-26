import { classifyFreshness, type Freshness } from "@/lib/markets/integration";

/** Checkpoint updatedAt older than 15 minutes is stale. A closed database is never fresh. */
export function classifyDiscoveryFreshness(input: {
  databaseOpened: boolean;
  updatedAt: Array<Date | string | null | undefined>;
  nowMs?: number;
}): Freshness {
  if (!input.databaseOpened) return "unavailable";
  if (input.updatedAt.length === 0) return "unknown";
  const now = input.nowMs ?? Date.now();
  let missing = false;
  let fresh = false;
  for (const value of input.updatedAt) {
    if (value == null) {
      missing = true;
      continue;
    }
    const status = classifyFreshness(value instanceof Date ? value.toISOString() : value, true, now);
    if (status === "stale") return "stale";
    if (status !== "fresh") return status;
    fresh = true;
  }
  return missing || !fresh ? "unknown" : "fresh";
}

/** Compare worker catch-up to chain production. Backlog shrinks only when worker > chain. */
export function catchUpHealth(input: {
  workerBlocks: number | bigint;
  chainBlocks: number | bigint;
  elapsedMs: number;
}): {
  hours: number;
  workerBlocksPerHour: number;
  chainBlocksPerHour: number;
  backlogShrinking: boolean;
} {
  const hours = Math.max(input.elapsedMs, 1) / 3_600_000;
  const worker = Number(input.workerBlocks);
  const chain = Number(input.chainBlocks);
  const workerBlocksPerHour = worker / hours;
  const chainBlocksPerHour = chain / hours;
  return {
    hours,
    workerBlocksPerHour,
    chainBlocksPerHour,
    backlogShrinking: workerBlocksPerHour > chainBlocksPerHour,
  };
}

/**
 * Blocks a caught-up tail may sit behind head between polls (one max live range
 * plus confirmations). A larger gap is not a current price.
 */
export const DISCOVERY_CURRENT_LAG_BLOCKS = 2_008n;

/**
 * A price is current only when the database is open, the checkpoint is inside
 * the 15-minute freshness window, chain head was read, and the checkpoint is
 * within the live lag of that head. A missing head is unverified, never current.
 */
export function discoveryPriceCoverage(input: {
  databaseOpened: boolean;
  updatedAt: Date | string | null | undefined;
  lastBlock: bigint | null;
  headBlock: bigint | null;
  nowMs?: number;
  maxLagBlocks?: bigint;
}): {
  freshness: Freshness;
  current: boolean;
  verifiedAt: string | null;
  lastBlock: string | null;
  headBlock: string | null;
  behindBlocks: string | null;
} {
  const checkpoint = classifyDiscoveryFreshness({
    databaseOpened: input.databaseOpened,
    updatedAt: input.databaseOpened ? [input.updatedAt ?? null] : [],
    nowMs: input.nowMs,
  });
  const verifiedAt =
    input.updatedAt instanceof Date
      ? input.updatedAt.toISOString()
      : typeof input.updatedAt === "string" && Number.isFinite(Date.parse(input.updatedAt))
        ? new Date(Date.parse(input.updatedAt)).toISOString()
        : null;
  const behind =
    input.headBlock != null && input.lastBlock != null
      ? input.headBlock > input.lastBlock
        ? input.headBlock - input.lastBlock
        : 0n
      : null;
  const maxLag = input.maxLagBlocks ?? DISCOVERY_CURRENT_LAG_BLOCKS;
  const nearHead = behind != null && behind <= maxLag;
  let freshness = checkpoint;
  if (checkpoint === "fresh" && input.headBlock == null) freshness = "unknown";
  else if (checkpoint === "fresh" && !nearHead) freshness = "stale";
  return {
    freshness,
    current: freshness === "fresh" && nearHead,
    verifiedAt,
    lastBlock: input.lastBlock?.toString() ?? null,
    headBlock: input.headBlock?.toString() ?? null,
    behindBlocks: behind?.toString() ?? null,
  };
}

/** Hours for the worker to reach head at the current net rate. Null if not shrinking. */
export function hoursToCatchHead(input: {
  backlog: number | bigint;
  workerBlocksPerHour: number;
  chainBlocksPerHour: number;
}): number | null {
  const net = input.workerBlocksPerHour - input.chainBlocksPerHour;
  if (!(net > 0)) return null;
  return Number(input.backlog) / net;
}
