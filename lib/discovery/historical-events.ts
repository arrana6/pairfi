/**
 * Historical V2 Swap/Sync/Mint/Burn coverage.
 *
 * `uniswap-v2` and `uniswap-v2-history` record how far factory PairCreated
 * was scanned. They do not mean trades were indexed. Trade coverage is
 * `uniswap-v2-events`, and it advances only after a complete address-filtered
 * read has been persisted.
 */
import type { Log, PublicClient } from "viem";

import { CacheCapacityError } from "./lru";
import { LIVE_CACHE_LIMITS } from "./live-catalog";
import { decodeV2Burn, decodeV2Mint, decodeV2Swap, decodeV2Sync } from "./events";
import { checkpointId } from "./identity";
import { dedupeV2PairAddresses, getV2PairLogs, V2PairAddressInvalid } from "./live";
import type { DiscoveryCheckpoint } from "./types";

export const V2_EVENT_VENUE_ID = "uniswap-v2-events";
export const HISTORICAL_EVENT_BATCH = 200n;

export const CURSOR_INVARIANTS = [
  "uniswap-v2 and uniswap-v4: live resume cursor. Catch-up reads pool creation and does not index historical Swap/Sync.",
  "uniswap-v2-history and uniswap-v4-history: factory or pool-manager backfill. Completion means pool discovery reached the frozen cap, not trades.",
  "catalog-target: frozen scan cap. It is not progress and not trade history.",
  "uniswap-v2-events: address-filtered Swap/Sync persistence in HistoricalV2Event. It cannot pass pool discovery, it does not move on RPC or decode failure, and it is not DiscoveryMetricCursor.",
  "DiscoveryMetricCursor.lastBlock: last window whose events were indexed. An incomplete window clears since and does not move lastBlock.",
  "CanonicalBlock: hash-linked blocks for one projector. A block number without a stored hash is not synchronized history. A tail-linked catch-up span is not parent-linked history of every block in the window and does not prove Swap/Sync coverage.",
  "ContractDiscoveryCursor: contract observation. exhaustive only when that row says so. It is not a market.",
  "uniswap-v2-history-sN: catalog shard. It does not share the live cursor and does not store swaps.",
] as const;

export type CoverageKind = "pool-discovery" | "historical-events" | "catalog-cap" | "catalog-shard" | "other";

export function classifyDiscoveryCursor(venueId: string): CoverageKind {
  if (venueId === "catalog-target") return "catalog-cap";
  if (venueId === V2_EVENT_VENUE_ID) return "historical-events";
  if (venueId === "uniswap-v2" || venueId === "uniswap-v4" || venueId.endsWith("-history")) return "pool-discovery";
  if (/-history-s\d+$/.test(venueId)) return "catalog-shard";
  return "other";
}

export function poolDiscoveryProvesEvents(_venueId: string): false {
  return false;
}

/** Catch-up reads PairCreated only. It must not be reported as indexed trades. */
export function liveWindowIndexesEvents(catchUp: boolean): boolean {
  return !catchUp;
}

export type MetricCursor = { lastBlock: bigint; since: Date | null; through: Date };

/** Live canonical samples, including a fully linked live span, are not the event cursor. */
export function sparseLiveCanonicalProvesEvents(_coverage: "full" | "tail"): false {
  return false;
}

export function historicalEventsComplete(input: {
  poolDiscoveryBlock: bigint | null;
  eventBlock: bigint | null;
  target: bigint;
  unresolved: boolean;
  liveCanonicalCoverage?: "full" | "tail";
}): boolean {
  if (input.liveCanonicalCoverage != null && !sparseLiveCanonicalProvesEvents(input.liveCanonicalCoverage)) return false;
  if (input.unresolved) return false;
  if (input.poolDiscoveryBlock == null || input.eventBlock == null) return false;
  if (input.poolDiscoveryBlock < input.target || input.eventBlock < input.target) return false;
  return input.eventBlock <= input.poolDiscoveryBlock;
}

export type EventPlan = {
  venueId: typeof V2_EVENT_VENUE_ID;
  from: bigint;
  to: bigint;
  blocked: "pool-discovery-behind" | null;
  done: boolean;
};

/** The event window cannot run past blocks whose pairs have been discovered. */
export function planV2HistoricalEvents(input: {
  poolDiscoveryBlock: bigint | null;
  eventCheckpoint?: { lastBlock: bigint } | null;
  startBlock: bigint;
  requestedTarget: bigint;
  batch?: bigint;
}): EventPlan {
  const batch = input.batch && input.batch > 0n ? input.batch : HISTORICAL_EVENT_BATCH;
  const base = {
    venueId: V2_EVENT_VENUE_ID,
    from: input.startBlock,
    to: input.startBlock,
  } as const;
  if (input.poolDiscoveryBlock == null) {
    return { ...base, blocked: "pool-discovery-behind", done: false };
  }
  const target = input.poolDiscoveryBlock < input.requestedTarget ? input.poolDiscoveryBlock : input.requestedTarget;
  const resume = input.eventCheckpoint ? input.eventCheckpoint.lastBlock + 1n : input.startBlock;
  const from = resume < input.startBlock ? input.startBlock : resume;
  if (from > target) return { venueId: V2_EVENT_VENUE_ID, from, to: target, blocked: null, done: true };
  const last = from + batch - 1n;
  const to = last > target ? target : last;
  return { venueId: V2_EVENT_VENUE_ID, from, to, blocked: null, done: false };
}

export function historicalEventCheckpoint(input: {
  chainId: number;
  startBlock: bigint;
  toBlock: bigint;
}): DiscoveryCheckpoint {
  return {
    id: checkpointId(input.chainId, V2_EVENT_VENUE_ID),
    chainId: input.chainId,
    venueId: V2_EVENT_VENUE_ID,
    lastBlock: input.toBlock,
    safeBlock: input.toBlock,
    startBlock: input.startBlock,
  };
}

export function rewindEventCheckpoint<T extends { lastBlock: bigint; safeBlock: bigint }>(
  checkpoint: T,
  ancestorBlock: bigint,
): T {
  if (checkpoint.lastBlock <= ancestorBlock && checkpoint.safeBlock <= ancestorBlock) return checkpoint;
  const block = checkpoint.lastBlock < ancestorBlock ? checkpoint.lastBlock : ancestorBlock;
  return { ...checkpoint, lastBlock: block, safeBlock: block };
}

export function historicalEventId(chainId: number, txHash: string, logIndex: number): string {
  return `${chainId}:${txHash.toLowerCase()}:${logIndex}`;
}

export type HistoricalScan = {
  status: "complete" | "incomplete";
  reason: "no-pairs" | "indexed" | "catalog-not-scanned" | "rpc" | "undecodable" | "capacity" | "invalid-pair";
  logs: Log[];
  ids: string[];
};

function ordered(logs: Log[]): Log[] {
  return [...logs].sort((a, b) => {
    const ab = a.blockNumber ?? 0n;
    const bb = b.blockNumber ?? 0n;
    if (ab !== bb) return ab < bb ? -1 : 1;
    return (a.logIndex ?? 0) - (b.logIndex ?? 0);
  });
}

/**
 * Address-filtered Swap, Sync, Mint, and Burn. An empty pair list is complete
 * only when the caller has already scanned pool discovery for this window.
 * Failures and undecodable logs do not look like an empty range. Mint and Burn
 * are accepted only from the requested factory-created pair list.
 */
export async function scanV2HistoricalEvents(input: {
  client: PublicClient;
  chainId: number;
  pairs: readonly string[];
  fromBlock: bigint;
  toBlock: bigint;
  catalogScanned: boolean;
  maxLogs?: number;
}): Promise<HistoricalScan> {
  if (!input.catalogScanned) {
    return { status: "incomplete", reason: "catalog-not-scanned", logs: [], ids: [] };
  }
  let pairs: `0x${string}`[];
  try {
    pairs = dedupeV2PairAddresses(input.pairs);
  } catch (error) {
    if (error instanceof V2PairAddressInvalid) {
      return { status: "incomplete", reason: "invalid-pair", logs: [], ids: [] };
    }
    throw error;
  }
  if (pairs.length === 0) return { status: "complete", reason: "no-pairs", logs: [], ids: [] };
  let logs: Log[];
  try {
    logs = await getV2PairLogs(input.client, pairs, input.fromBlock, input.toBlock, {
      maxLogs: input.maxLogs ?? LIVE_CACHE_LIMITS.logs,
      includeLiquidity: true,
    });
  } catch (error) {
    return {
      status: "incomplete",
      reason: error instanceof CacheCapacityError ? "capacity" : "rpc",
      logs: [],
      ids: [],
    };
  }
  const sorted = ordered(logs);
  const ids: string[] = [];
  for (const log of sorted) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null || typeof log.data !== "string" || !log.topics) {
      return { status: "incomplete", reason: "undecodable", logs: [], ids: [] };
    }
    if (log.blockNumber < input.fromBlock || log.blockNumber > input.toBlock) {
      return { status: "incomplete", reason: "undecodable", logs: [], ids: [] };
    }
    const body = { data: log.data as `0x${string}`, topics: log.topics as readonly `0x${string}`[] };
    const swap = decodeV2Swap(body);
    const sync = swap ? null : decodeV2Sync(body);
    const mint = swap || sync ? null : decodeV2Mint(body);
    const burn = swap || sync || mint ? null : decodeV2Burn(body);
    if (!swap && !sync && !mint && !burn) return { status: "incomplete", reason: "undecodable", logs: [], ids: [] };
    const pair = typeof log.address === "string" ? log.address.toLowerCase() : "";
    if ((mint || burn) && !pairs.some((known) => known.toLowerCase() === pair)) {
      return { status: "incomplete", reason: "undecodable", logs: [], ids: [] };
    }
    ids.push(historicalEventId(input.chainId, log.transactionHash, log.logIndex));
  }
  return { status: "complete", reason: "indexed", logs: sorted, ids };
}

export function unseenEventIds(ids: readonly string[], already: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const seen = new Set(already);
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Persist first. The checkpoint write runs only after that promise resolves.
 * A thrown persist or an incomplete scan leaves the previous cursor in place.
 */
export async function finishHistoricalEventWindow(input: {
  scan: HistoricalScan;
  checkpoint: DiscoveryCheckpoint;
  persistEvents: () => Promise<void>;
  persistCheckpoint: (row: DiscoveryCheckpoint) => Promise<void>;
}): Promise<"advanced" | "held"> {
  if (input.scan.status !== "complete") return "held";
  await input.persistEvents();
  await input.persistCheckpoint(input.checkpoint);
  return "advanced";
}

/** Writer mutation files. Each one takes the fence row lock before it writes. */
export const FENCED_WRITER_FILES = [
  "lib/discovery/persist.ts",
  "lib/discovery/live-storage.ts",
  "lib/discovery/storage.ts",
  "lib/discovery/canonical-store.ts",
  "lib/discovery/canonical-rebuild.ts",
  "lib/discovery/canonical-rewind.ts",
  "lib/discovery/canonical-recovery.ts",
  "lib/discovery/liquidity-evidence.ts",
  "lib/discovery/contract-pg.ts",
  "lib/discovery/historical-liquidity-store.ts",
] as const;
