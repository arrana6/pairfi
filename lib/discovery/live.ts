import { createPublicClient, defineChain, http, type Log, type PublicClient } from "viem";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { PUBLIC_RH_RPC } from "@/lib/data/config";
import { ROBINHOOD_V2_VENUE, ROBINHOOD_V4_VENUE } from "./constants";
import {
  decodeV2PairCreated,
  decodeV2Swap,
  decodeV2Sync,
  decodeV4Initialize,
  decodeV4ModifyLiquidity,
  decodeV4Swap,
  v2PairCreatedSkipReason,
  V2_PAIR_CREATED_EVENT,
  V2_SWAP_EVENT,
  V2_SYNC_EVENT,
  V4_INITIALIZE_EVENT,
  V4_MODIFY_LIQUIDITY_EVENT,
  V4_SWAP_EVENT,
} from "./events";
import { DiscoveryEngine, type DiscoveryStore } from "./engine";
import { readErc20Metadata, getBlockTimestamp, getTxFrom } from "./erc20";
import { getLogsSafe } from "./adaptive-logs";
import { withRpcRetry } from "./rpc";
import {
  discoveryBatchSize,
  discoveryChainId,
  discoveryConfirmations,
  discoveryLookbackBlocks,
  discoveryStartBlock,
  robinhoodMainnetRpcUrl,
  robinhoodMainnetWsUrl,
  seedVenueRecords,
} from "./venues";
import { checkpointId } from "./identity";
import type { DiscoveryCheckpoint } from "./types";

export function createDiscoveryClient(rpcUrl = robinhoodMainnetRpcUrl()): PublicClient {
  const url = rpcUrl || PUBLIC_RH_RPC;
  // HTTP is the ingestion transport so catch-up works without a WebSocket.
  // ROBINHOOD_MAINNET_WS_URL is reserved for a later subscription path.
  void robinhoodMainnetWsUrl;
  const chain = defineChain({
    id: ROBINHOOD_CHAIN_ID,
    name: "Robinhood Chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [url] } },
  });
  return createPublicClient({
    chain,
    transport: http(url, { timeout: 45_000, batch: true }),
  });
}

export function createDiscoveryEngine(store: DiscoveryStore, client: PublicClient): DiscoveryEngine {
  const cache = new Map<string, Awaited<ReturnType<typeof readErc20Metadata>>>();
  return new DiscoveryEngine(store, async (address) => {
    const hit = cache.get(address.toLowerCase());
    if (hit) return hit;
    const meta = await withRpcRetry(() => readErc20Metadata(client, address as `0x${string}`));
    cache.set(address.toLowerCase(), meta);
    return meta;
  });
}

export function resumeFromCheckpoint(
  checkpoint: DiscoveryCheckpoint | undefined,
  configuredStart: bigint | null,
  lookbackStart: bigint,
): bigint {
  if (!checkpoint) return configuredStart ?? lookbackStart;
  const resume = checkpoint.safeBlock + 1n;
  if (configuredStart != null && resume < configuredStart) return configuredStart;
  return resume;
}

export async function resolveStartBlock(client: PublicClient, checkpoint: DiscoveryCheckpoint | undefined): Promise<bigint> {
  const latest = await withRpcRetry(() => client.getBlockNumber());
  const lookback = discoveryLookbackBlocks();
  const configured = discoveryStartBlock();
  const minByLookback = latest > lookback ? latest - lookback : 0n;
  const lookbackStart = configured != null ? configured : minByLookback;
  return resumeFromCheckpoint(checkpoint, configured, lookbackStart);
}

export async function ingestV4Range(
  engine: DiscoveryEngine,
  client: PublicClient,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<number> {
  const chainId = discoveryChainId();
  const logs = await getLogsSafe(client, {
    address: ROBINHOOD_V4_VENUE.poolManager,
    events: [V4_INITIALIZE_EVENT, V4_SWAP_EVENT, V4_MODIFY_LIQUIDITY_EVENT],
    fromBlock,
    toBlock,
  });
  logs.sort(compareLogs);
  const timestamps = new Map<bigint, Date>();
  const txFrom = new Map<string, `0x${string}` | null>();
  for (const log of logs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) continue;
    const ts = await blockTime(client, timestamps, log.blockNumber);
    const init = decodeV4Initialize(log);
    if (init) {
      await engine.ingestV4Initialize(chainId, init, {
        timestamp: ts,
        txHash: log.transactionHash,
        logIndex: log.logIndex,
        blockNumber: log.blockNumber,
      });
      continue;
    }
    const swap = decodeV4Swap(log);
    if (swap) {
      const known = engine.store.getMarketByPool(chainId, "uniswap-v4", swap.poolId);
      if (!known) {
        engine.stats.swapsUnknownPool += 1;
        continue;
      }
      const from = await txSender(client, txFrom, log.transactionHash);
      await engine.ingestV4Swap(chainId, swap, {
        timestamp: ts,
        txHash: log.transactionHash,
        logIndex: log.logIndex,
        blockNumber: log.blockNumber,
        txFrom: from,
      });
      continue;
    }
    const liq = decodeV4ModifyLiquidity(log);
    if (liq) {
      engine.ingestV4Liquidity(chainId, liq, { timestamp: ts, blockNumber: log.blockNumber });
    }
  }
  return logs.length;
}

export async function ingestV2Range(
  engine: DiscoveryEngine,
  client: PublicClient,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<number> {
  const chainId = discoveryChainId();
  const created = await getLogsSafe(client, {
    address: ROBINHOOD_V2_VENUE.factory,
    events: [V2_PAIR_CREATED_EVENT],
    fromBlock,
    toBlock,
  });
  created.sort(compareLogs);
  const timestamps = new Map<bigint, Date>();
  const pairs = new Set<`0x${string}`>();
  for (const log of created) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) continue;
    const decoded = decodeV2PairCreated(log);
    if (!decoded) {
      engine.stats.skippedMalformedLogs += 1;
      console.warn(
        JSON.stringify({
          source: "discovery",
          event: "skip_malformed_log",
          kind: "v2_pair_created",
          reason: v2PairCreatedSkipReason(log),
          tx: log.transactionHash,
          logIndex: log.logIndex,
          block: log.blockNumber?.toString(),
        }),
      );
      continue;
    }
    const ts = await blockTime(client, timestamps, log.blockNumber);
    try {
      await engine.ingestV2PairCreated(chainId, decoded, {
        timestamp: ts,
        txHash: log.transactionHash,
        logIndex: log.logIndex,
        blockNumber: log.blockNumber,
      });
      pairs.add(decoded.pair);
    } catch (err) {
      engine.stats.skippedMalformedLogs += 1;
      console.warn(
        JSON.stringify({
          source: "discovery",
          event: "skip_malformed_log",
          kind: "v2_pair_created_ingest",
          reason: (err as Error).message.split("\n")[0],
          tx: log.transactionHash,
          logIndex: log.logIndex,
          block: log.blockNumber?.toString(),
        }),
      );
    }
  }
  for (const market of engine.store.listMarkets()) {
    if (market.venueId === "uniswap-v2" && market.poolAddress) {
      pairs.add(market.poolAddress as `0x${string}`);
    }
  }
  if (pairs.size === 0) return created.length;
  const pairLogs = await getV2PairLogs(client, [...pairs], fromBlock, toBlock);
  pairLogs.sort(compareLogs);
  for (const log of pairLogs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) continue;
    const ts = await blockTime(client, timestamps, log.blockNumber);
    const swap = decodeV2Swap(log);
    if (swap) {
      engine.ingestV2Swap(chainId, log.address, swap, {
        timestamp: ts,
        txHash: log.transactionHash,
        logIndex: log.logIndex,
        blockNumber: log.blockNumber,
        txFrom: swap.to,
      });
      continue;
    }
    const sync = decodeV2Sync(log);
    if (sync) engine.ingestV2Sync(chainId, log.address, sync, { timestamp: ts, blockNumber: log.blockNumber });
  }
  return created.length + pairLogs.length;
}

export function nextCheckpoint(input: {
  chainId: number;
  venueId: string;
  startBlock: bigint;
  toBlock: bigint;
}): DiscoveryCheckpoint {
  const confirmations = discoveryConfirmations();
  const safe = input.toBlock > confirmations ? input.toBlock - confirmations : 0n;
  return {
    id: checkpointId(input.chainId, input.venueId),
    chainId: input.chainId,
    venueId: input.venueId,
    lastBlock: input.toBlock,
    safeBlock: safe,
    startBlock: input.startBlock,
  };
}

export function seedVenues(store: DiscoveryStore) {
  for (const venue of seedVenueRecords()) store.upsertVenue(venue);
}

export { discoveryBatchSize, getLogsSafe };

const V2_PAIR_LOG_CHUNK = 40;

async function getV2PairLogs(
  client: PublicClient,
  pairs: `0x${string}`[],
  fromBlock: bigint,
  toBlock: bigint,
): Promise<Log[]> {
  if (pairs.length === 0) return [];
  const out: Log[] = [];
  for (let i = 0; i < pairs.length; i += V2_PAIR_LOG_CHUNK) {
    const chunk = pairs.slice(i, i + V2_PAIR_LOG_CHUNK);
    out.push(
      ...(await getLogsSafe(client, {
        address: chunk,
        events: [V2_SWAP_EVENT, V2_SYNC_EVENT],
        fromBlock,
        toBlock,
      })),
    );
  }
  return out;
}

/**
 * Catalog-only V4 scan. Initialize events establish markets without requiring swaps.
 */
export async function ingestV4CatalogRange(
  engine: DiscoveryEngine,
  client: PublicClient,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<number> {
  const chainId = discoveryChainId();
  const logs = await getLogsSafe(client, {
    address: ROBINHOOD_V4_VENUE.poolManager,
    events: [V4_INITIALIZE_EVENT],
    fromBlock,
    toBlock,
  });
  logs.sort(compareLogs);
  const timestamps = new Map<bigint, Date>();
  for (const log of logs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) continue;
    const init = decodeV4Initialize(log);
    if (!init) continue;
    const ts = await blockTime(client, timestamps, log.blockNumber);
    await engine.ingestV4Initialize(chainId, init, {
      timestamp: ts,
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      blockNumber: log.blockNumber,
    });
  }
  return logs.length;
}

/**
 * Catalog-only V2 scan. PairCreated is enough to persist a market.
 */
export async function ingestV2CatalogRange(
  engine: DiscoveryEngine,
  client: PublicClient,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<number> {
  const chainId = discoveryChainId();
  const logs = await getLogsSafe(client, {
    address: ROBINHOOD_V2_VENUE.factory,
    events: [V2_PAIR_CREATED_EVENT],
    fromBlock,
    toBlock,
  });
  logs.sort(compareLogs);
  const timestamps = new Map<bigint, Date>();
  for (const log of logs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) continue;
    const decoded = decodeV2PairCreated(log);
    if (!decoded) {
      engine.stats.skippedMalformedLogs += 1;
      continue;
    }
    const ts = await blockTime(client, timestamps, log.blockNumber);
    try {
      await engine.ingestV2PairCreated(chainId, decoded, {
        timestamp: ts,
        txHash: log.transactionHash,
        logIndex: log.logIndex,
        blockNumber: log.blockNumber,
      });
    } catch {
      engine.stats.skippedMalformedLogs += 1;
    }
  }
  return logs.length;
}

const LIVE_MIN_BATCH = 50n;
const LIVE_MAX_CATCH_UP = 800n;

/**
 * Catch-up windows stay modest: at ~66.4M the V4 PoolManager exceeds the 10k
 * getLogs cap inside 2_000 blocks. getLogsSafe still splits; this avoids deep recursion.
 */
export function liveCatchUpBatch(behind: bigint, failureStreak = 0): bigint {
  const configured = discoveryBatchSize();
  let batch = configured;
  if (behind > 1_000_000n) batch = LIVE_MAX_CATCH_UP;
  else if (behind > 100_000n) batch = 400n;
  else if (behind > 10_000n) batch = 200n;
  if (failureStreak > 0) {
    const shrunk = batch / 2n ** BigInt(Math.min(failureStreak, 4));
    batch = shrunk < LIVE_MIN_BATCH ? LIVE_MIN_BATCH : shrunk;
  }
  return batch < LIVE_MIN_BATCH ? LIVE_MIN_BATCH : batch;
}

export function liveIndexerHealth(input: {
  head: bigint;
  lastBlock: bigint;
  updatedAtMs: number;
  nowMs: number;
  stallMs?: number;
}): { behind: bigint; ageMs: number; stalled: boolean } {
  const behind = input.head > input.lastBlock ? input.head - input.lastBlock : 0n;
  const ageMs = Math.max(0, input.nowMs - input.updatedAtMs);
  const stallMs = input.stallMs ?? 120_000;
  return {
    behind,
    ageMs,
    stalled: behind > 100n && ageMs >= stallMs,
  };
}

function compareLogs(a: Log, b: Log) {
  const ab = a.blockNumber ?? 0n;
  const bb = b.blockNumber ?? 0n;
  if (ab !== bb) return ab < bb ? -1 : 1;
  return (a.logIndex ?? 0) - (b.logIndex ?? 0);
}

async function blockTime(client: PublicClient, cache: Map<bigint, Date>, block: bigint): Promise<Date> {
  const hit = cache.get(block);
  if (hit) return hit;
  const ts = await withRpcRetry(() => getBlockTimestamp(client, block));
  cache.set(block, ts);
  return ts;
}

async function txSender(client: PublicClient, cache: Map<string, `0x${string}` | null>, hash: string) {
  if (cache.has(hash)) return cache.get(hash) ?? null;
  const from = await withRpcRetry(() => getTxFrom(client, hash as `0x${string}`));
  cache.set(hash, from);
  return from;
}
