import type { PublicClient } from "viem";
import type { DiscoveryEngine, MemoryDiscoveryStore } from "./engine";
import { checkpointId } from "./identity";
import { ingestV2Range, ingestV4Range, nextCheckpoint } from "./live";
import { loadCheckpoint } from "./persist";
import { historyCheckpointVenueId, historyResumeFrom, provenVenueStartBlock } from "./start-blocks";
import type { DiscoveryCheckpoint } from "./types";
import { discoveryEndBlock, discoveryLookbackBlocks } from "./venues";

export type HistoryVenueId = "uniswap-v4" | "uniswap-v2";

export { historyResumeFrom } from "./start-blocks";

export async function resolveHistoryCap(
  client: PublicClient,
  chainId: number,
  venueId: HistoryVenueId,
): Promise<bigint> {
  const head = await client.getBlockNumber();
  const lookback = discoveryLookbackBlocks();
  const live = await loadCheckpoint(chainId, venueId);
  const leaveForLive = head > lookback ? head - lookback : 0n;
  const liveStart = live?.startBlock ?? leaveForLive;
  const configured = discoveryEndBlock();
  let cap = liveStart < leaveForLive ? liveStart : leaveForLive;
  if (live && live.startBlock > 0n && live.startBlock < cap) cap = live.startBlock;
  if (configured != null && configured < cap) cap = configured;
  return cap;
}

export async function nextHistoryRange(input: {
  client: PublicClient;
  chainId: number;
  venueId: HistoryVenueId;
  batch: bigint;
}): Promise<{ from: bigint; to: bigint; startBlock: bigint; cap: bigint; done: boolean } | null> {
  const startBlock = provenVenueStartBlock(input.venueId);
  const historyVenue = historyCheckpointVenueId(input.venueId);
  const cp = await loadCheckpoint(input.chainId, historyVenue);
  const from = historyResumeFrom(cp, startBlock);
  const cap = await resolveHistoryCap(input.client, input.chainId, input.venueId);
  if (from >= cap) {
    return { from, to: cap, startBlock, cap, done: true };
  }
  const to = from + input.batch - 1n >= cap ? cap - 1n : from + input.batch - 1n;
  if (to < from) return { from, to, startBlock, cap, done: true };
  return { from, to, startBlock, cap, done: false };
}

export async function ingestHistoryRange(
  engine: DiscoveryEngine,
  client: PublicClient,
  venueId: HistoryVenueId,
  from: bigint,
  to: bigint,
): Promise<number> {
  return venueId === "uniswap-v4"
    ? ingestV4Range(engine, client, from, to)
    : ingestV2Range(engine, client, from, to);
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
  return venueId.endsWith("-history");
}

export function seedHistoryReady(store: MemoryDiscoveryStore): boolean {
  return store.listVenues().length > 0;
}
