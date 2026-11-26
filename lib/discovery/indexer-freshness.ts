import { prisma } from "@/lib/db";
import { checkpointId } from "./identity";
import { classifyDiscoveryFreshness, discoveryPriceCoverage } from "./health";
import type { Freshness } from "@/lib/markets/integration";

const LIVE_VENUES = ["uniswap-v2", "uniswap-v4"] as const;
/** Written by the discovery indexer. Not a venue checkpoint. */
export const DISCOVERY_CHAIN_HEAD_VENUE = "chain-head";
/** A head older than this is unavailable. Missing head is never fresh. */
export const DISCOVERY_HEAD_MAX_AGE_MS = 45_000;

export type DiscoveryCoverage = ReturnType<typeof discoveryPriceCoverage> & {
  venueId: string | null;
};

let headCache: { at: number; block: bigint | null } = { at: 0, block: null };

/**
 * Safe head last published by the indexer. The API does not call the public RPC.
 * A missing or expired row stays unverified and is not treated as fresh.
 */
let headPublishedAt = 0;

/** Indexer-only. lastBlock is the confirmed safe head. safeBlock is the raw chain tip. */
export async function publishDiscoveryHead(chainId: number, safeHead: bigint, rawHead: bigint): Promise<void> {
  if (chainId !== 4663) return;
  const now = Date.now();
  if (now - headPublishedAt < 5_000) return;
  headPublishedAt = now;
  const id = checkpointId(chainId, DISCOVERY_CHAIN_HEAD_VENUE);
  try {
    await prisma.discoveryIndexerState.upsert({
      where: { id },
      create: {
        id,
        chainId,
        venueId: DISCOVERY_CHAIN_HEAD_VENUE,
        lastBlock: safeHead,
        safeBlock: rawHead,
        startBlock: safeHead,
      },
      update: { lastBlock: safeHead, safeBlock: rawHead },
    });
  } catch (err) {
    console.warn(`[discovery] chain head not recorded ${(err as Error).message?.split("\n")[0] ?? "unavailable"}`);
  }
}

export async function readDiscoveryHeadBlock(nowMs = Date.now()): Promise<bigint | null> {
  if (headCache.at !== 0 && nowMs - headCache.at < 5_000) return headCache.block;
  try {
    const row = await prisma.discoveryIndexerState.findUnique({
      where: { id: checkpointId(4663, DISCOVERY_CHAIN_HEAD_VENUE) },
      select: { chainId: true, lastBlock: true, updatedAt: true },
    });
    const fresh = row != null && row.chainId === 4663 && nowMs - row.updatedAt.getTime() <= DISCOVERY_HEAD_MAX_AGE_MS;
    const block = fresh ? row.lastBlock : null;
    headCache = { at: nowMs, block };
    return block;
  } catch {
    headCache = { at: nowMs, block: null };
    return null;
  }
}

/** Read discovery checkpoints. A database that cannot be opened is unavailable, never fresh. */
export async function discoveryIndexerFreshness(chainId: number, nowMs = Date.now()): Promise<Freshness> {
  try {
    const rows = await prisma.discoveryIndexerState.findMany({
      where: { chainId, venueId: { in: [...LIVE_VENUES] } },
      select: { venueId: true, updatedAt: true },
    });
    const byVenue = new Map(rows.map((row) => [row.venueId, row.updatedAt]));
    return classifyDiscoveryFreshness({
      databaseOpened: true,
      updatedAt: LIVE_VENUES.map((venue) => byVenue.get(venue) ?? null),
      nowMs,
    });
  } catch {
    return classifyDiscoveryFreshness({ databaseOpened: false, updatedAt: [], nowMs });
  }
}

function worseFreshness(left: Freshness, right: Freshness): Freshness {
  const rank: Record<Freshness, number> = { unavailable: 3, unknown: 2, stale: 1, fresh: 0 };
  return rank[left] >= rank[right] ? left : right;
}

/**
 * Venue checkpoint versus chain head. Either a stale checkpoint timestamp or a
 * head the indexer has not reached means the displayed price is not current.
 * A database that cannot be opened is unavailable, never fresh.
 */
export async function discoveryMarketCoverage(chainId: number, venueId: string, nowMs = Date.now()): Promise<DiscoveryCoverage> {
  try {
    const rows = await prisma.discoveryIndexerState.findMany({
      where: { chainId, venueId: { in: [...LIVE_VENUES] } },
      select: { venueId: true, updatedAt: true, lastBlock: true },
    });
    const overall = classifyDiscoveryFreshness({
      databaseOpened: true,
      updatedAt: LIVE_VENUES.map((venue) => rows.find((row) => row.venueId === venue)?.updatedAt ?? null),
      nowMs,
    });
    const venue = rows.find((row) => row.venueId === venueId) ?? null;
    const head = chainId === 4663 ? await readDiscoveryHeadBlock(nowMs) : null;
    const coverage = discoveryPriceCoverage({
      databaseOpened: true,
      updatedAt: venue?.updatedAt ?? null,
      lastBlock: venue?.lastBlock ?? null,
      headBlock: head,
      nowMs,
    });
    const freshness = worseFreshness(overall, coverage.freshness);
    return { ...coverage, freshness, current: freshness === "fresh" && coverage.current, venueId };
  } catch {
    return {
      freshness: "unavailable",
      current: false,
      verifiedAt: null,
      lastBlock: null,
      headBlock: null,
      behindBlocks: null,
      venueId,
    };
  }
}
