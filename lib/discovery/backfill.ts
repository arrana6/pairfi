import type { PublicClient } from "viem";
import {
  AdaptiveRange,
  catalogScanImpractical,
  estimateRpcCalls,
  historyInitialRange,
} from "./adaptive-logs";
import type { DiscoveryEngine, MemoryDiscoveryStore } from "./engine";
import { V2_FACTORY_ABI } from "./events";
import { checkpointId } from "./identity";
import { ingestV2CatalogRange, ingestV4CatalogRange, nextCheckpoint } from "./live";
import { historyCheckpointVenueId, historyResumeFrom, provenVenueStartBlock } from "./start-blocks";
import type { DiscoveryCheckpoint } from "./types";
import { ROBINHOOD_V2_VENUE } from "./constants";
import { discoveryConfirmations, discoveryEndBlock } from "./venues";

export type HistoryVenueId = "uniswap-v4" | "uniswap-v2";

export const CATALOG_TARGET_VENUE = "catalog-target";

export { historyResumeFrom } from "./start-blocks";

/** Frozen catalog cap: safe head at first run, persisted so restarts do not chase. */
export async function freezeHistoryCap(client: PublicClient): Promise<bigint> {
  const head = await client.getBlockNumber();
  const confirmations = discoveryConfirmations();
  const safe = head > confirmations ? head - confirmations : head;
  const configured = discoveryEndBlock();
  if (configured != null && configured < safe) return configured;
  return safe;
}

export async function resolveFrozenCatalogCap(
  client: PublicClient,
  chainId: number,
): Promise<{ cap: bigint; persisted: boolean }> {
  const { loadCheckpoint } = await import("./persist");
  const existing = await loadCheckpoint(chainId, CATALOG_TARGET_VENUE);
  if (existing && existing.lastBlock > 0n) {
    return { cap: existing.lastBlock, persisted: true };
  }
  const cap = await freezeHistoryCap(client);
  return { cap, persisted: false };
}

export function catalogTargetCheckpoint(chainId: number, cap: bigint, startBlock: bigint): DiscoveryCheckpoint {
  return {
    id: checkpointId(chainId, CATALOG_TARGET_VENUE),
    chainId,
    venueId: CATALOG_TARGET_VENUE,
    lastBlock: cap,
    safeBlock: cap,
    startBlock,
  };
}

export function historyScanComplete(checkpoint: { lastBlock: bigint } | undefined, cap: bigint): boolean {
  if (!checkpoint) return false;
  return checkpoint.lastBlock + 1n >= cap;
}

/**
 * @deprecated Live-lookback cap left a 1.5M-block gap and skipped the catalog.
 * Kept for tests that assert the old helper is no longer used as the history end.
 */
export async function resolveHistoryCap(
  client: PublicClient,
  chainId: number,
  venueId: HistoryVenueId,
): Promise<bigint> {
  void chainId;
  void venueId;
  return freezeHistoryCap(client);
}

export async function nextHistoryRange(input: {
  chainId: number;
  venueId: HistoryVenueId;
  cap: bigint;
  range: AdaptiveRange;
}): Promise<{ from: bigint; to: bigint; startBlock: bigint; cap: bigint; done: boolean }> {
  const startBlock = provenVenueStartBlock(input.venueId);
  const historyVenue = historyCheckpointVenueId(input.venueId);
  const { loadCheckpoint } = await import("./persist");
  const cp = await loadCheckpoint(input.chainId, historyVenue);
  const from = historyResumeFrom(cp, startBlock);
  if (from >= input.cap) {
    return { from, to: input.cap, startBlock, cap: input.cap, done: true };
  }
  const window = input.range.next(from, input.cap);
  if (!window) return { from, to: input.cap, startBlock, cap: input.cap, done: true };
  return { from: window.from, to: window.to, startBlock, cap: input.cap, done: false };
}

export async function ingestHistoryCatalogRange(
  engine: DiscoveryEngine,
  client: PublicClient,
  venueId: HistoryVenueId,
  from: bigint,
  to: bigint,
): Promise<number> {
  return venueId === "uniswap-v4"
    ? ingestV4CatalogRange(engine, client, from, to)
    : ingestV2CatalogRange(engine, client, from, to);
}

export function historyCheckpoint(input: {
  chainId: number;
  venueId: HistoryVenueId;
  startBlock: bigint;
  toBlock: bigint;
}): DiscoveryCheckpoint {
  const venueId = historyCheckpointVenueId(input.venueId);
  return {
    ...nextCheckpoint({
      chainId: input.chainId,
      venueId,
      startBlock: input.startBlock,
      toBlock: input.toBlock,
    }),
    id: checkpointId(input.chainId, venueId),
    venueId,
  };
}

export function isHistoryCheckpointVenue(venueId: string): boolean {
  return (
    venueId.endsWith("-history") ||
    /-history-s\d+$/.test(venueId) ||
    venueId === CATALOG_TARGET_VENUE
  );
}

export function seedHistoryReady(store: MemoryDiscoveryStore): boolean {
  return store.listVenues().length > 0;
}

export function catalogPlan(span: bigint, batch = historyInitialRange()) {
  const calls = estimateRpcCalls(span, batch);
  return {
    span: span.toString(),
    batch: batch.toString(),
    estimatedLogCalls: calls,
    impractical: catalogScanImpractical(span, batch),
  };
}

export async function readV2FactoryPairCount(client: PublicClient): Promise<bigint> {
  return client.readContract({
    address: ROBINHOOD_V2_VENUE.factory,
    abi: V2_FACTORY_ABI,
    functionName: "allPairsLength",
  });
}
