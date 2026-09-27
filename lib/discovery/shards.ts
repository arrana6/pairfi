import type { HistoryVenueId } from "./backfill";
import { DISCOVERY_CONFIRMATIONS } from "./constants";
import { checkpointId } from "./identity";
import { historyCheckpointVenueId, historyResumeFrom, provenVenueStartBlock } from "./start-blocks";
import type { DiscoveryCheckpoint } from "./types";

export const DEFAULT_CATALOG_SHARD_COUNT = 4;
export const MIN_CATALOG_SHARD_COUNT = 2;
export const MAX_CATALOG_SHARD_COUNT = 8;
export const DEFAULT_SHARD_CONCURRENCY = 2;

export type CatalogShard = {
  venueId: HistoryVenueId;
  shardId: number;
  start: bigint;
  end: bigint;
  checkpointVenueId: string;
};

export type CoveredRange = {
  start: bigint;
  end: bigint;
};

export function shardCheckpointVenueId(venueId: HistoryVenueId, shardId: number): string {
  return `${historyCheckpointVenueId(venueId)}-s${shardId}`;
}

export function catalogShardCount(remaining: bigint, requested = DEFAULT_CATALOG_SHARD_COUNT): number {
  if (remaining <= 0n) return 0;
  const wanted = Math.min(MAX_CATALOG_SHARD_COUNT, Math.max(MIN_CATALOG_SHARD_COUNT, requested));
  if (remaining < BigInt(wanted)) return Number(remaining);
  return wanted;
}

/**
 * Split [from, cap) into contiguous inclusive shards.
 * `from` is the first uncovered block. `cap` is exclusive (catalog-target lastBlock).
 */
export function planCatalogShards(input: {
  venueId: HistoryVenueId;
  from: bigint;
  cap: bigint;
  shardCount?: number;
}): CatalogShard[] {
  if (input.from >= input.cap) return [];
  const remaining = input.cap - input.from;
  const count = catalogShardCount(remaining, input.shardCount ?? DEFAULT_CATALOG_SHARD_COUNT);
  if (count === 0) return [];
  const size = remaining / BigInt(count);
  const extra = remaining % BigInt(count);
  const shards: CatalogShard[] = [];
  let cursor = input.from;
  for (let shardId = 0; shardId < count; shardId += 1) {
    const len = size + (shardId < Number(extra) ? 1n : 0n);
    const start = cursor;
    const end = cursor + len - 1n;
    shards.push({
      venueId: input.venueId,
      shardId,
      start,
      end,
      checkpointVenueId: shardCheckpointVenueId(input.venueId, shardId),
    });
    cursor = end + 1n;
  }
  return shards;
}

export function shardResumeFrom(shard: CatalogShard, checkpoint: { lastBlock: bigint } | undefined): bigint {
  if (!checkpoint) return shard.start;
  const resume = checkpoint.lastBlock + 1n;
  if (resume < shard.start) return shard.start;
  return resume;
}

export function shardComplete(shard: CatalogShard, checkpoint: { lastBlock: bigint } | undefined): boolean {
  if (!checkpoint) return false;
  return checkpoint.lastBlock >= shard.end;
}

export function shardCheckpoint(input: {
  chainId: number;
  shard: CatalogShard;
  toBlock: bigint;
}): DiscoveryCheckpoint {
  const venueId = input.shard.checkpointVenueId;
  const last = input.toBlock > input.shard.end ? input.shard.end : input.toBlock;
  const confirmations = BigInt(DISCOVERY_CONFIRMATIONS);
  const safe = last > confirmations ? last - confirmations : 0n;
  return {
    id: checkpointId(input.chainId, venueId),
    chainId: input.chainId,
    venueId,
    lastBlock: last,
    safeBlock: safe,
    startBlock: input.shard.start,
  };
}

export function prefixCoverage(venueStart: bigint, prefixLast: bigint | undefined): CoveredRange[] {
  if (prefixLast == null || prefixLast < venueStart) return [];
  return [{ start: venueStart, end: prefixLast }];
}

export function shardCoverage(shard: CatalogShard, checkpoint: { lastBlock: bigint } | undefined): CoveredRange[] {
  if (!checkpoint) return [];
  const end = checkpoint.lastBlock < shard.start ? shard.start - 1n : checkpoint.lastBlock > shard.end ? shard.end : checkpoint.lastBlock;
  if (end < shard.start) return [];
  return [{ start: shard.start, end }];
}

export function mergeCoverage(ranges: CoveredRange[]): CoveredRange[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  const out: CoveredRange[] = [{ ...sorted[0]! }];
  for (const range of sorted.slice(1)) {
    const last = out[out.length - 1]!;
    if (range.start <= last.end + 1n) {
      if (range.end > last.end) last.end = range.end;
    } else {
      out.push({ ...range });
    }
  }
  return out;
}

/** Inclusive [start, end] coverage gaps. */
export function coverageGaps(start: bigint, end: bigint, covered: CoveredRange[]): CoveredRange[] {
  if (end < start) return [];
  const merged = mergeCoverage(covered);
  const gaps: CoveredRange[] = [];
  let cursor = start;
  for (const range of merged) {
    if (range.end < cursor) continue;
    if (range.start > cursor) gaps.push({ start: cursor, end: range.start - 1n });
    if (range.end + 1n > cursor) cursor = range.end + 1n;
    if (cursor > end) break;
  }
  if (cursor <= end) gaps.push({ start: cursor, end });
  return gaps;
}

export function historicalCatalogGaps(input: {
  venueId: HistoryVenueId;
  cap: bigint;
  prefixLast: bigint | undefined;
  shards: { shard: CatalogShard; lastBlock?: bigint }[];
}): CoveredRange[] {
  const venueStart = provenVenueStartBlock(input.venueId);
  const covered = [
    ...prefixCoverage(venueStart, input.prefixLast),
    ...input.shards.flatMap(({ shard, lastBlock }) => shardCoverage(shard, lastBlock == null ? undefined : { lastBlock })),
  ];
  return coverageGaps(venueStart, input.cap - 1n, covered);
}

export function adjacentShardBoundaries(shards: CatalogShard[]): boolean {
  for (let i = 1; i < shards.length; i += 1) {
    if (shards[i]!.start !== shards[i - 1]!.end + 1n) return false;
    if (shards[i]!.start <= shards[i - 1]!.end) return false;
  }
  return true;
}

export function remainingFromPrefix(prefixLast: bigint | undefined, venueStart: bigint, cap: bigint): bigint {
  const from = historyResumeFrom(prefixLast == null ? undefined : { lastBlock: prefixLast }, venueStart);
  return from >= cap ? 0n : cap - from;
}

export { provenVenueStartBlock, historyResumeFrom };
