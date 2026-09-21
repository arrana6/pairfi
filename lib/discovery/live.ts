import { createPublicClient, defineChain, fallback, http, type Log, type PublicClient, type Transport } from "viem";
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
import {
  CATCH_UP_BEHIND_BLOCKS,
  clampLiveRange,
  getLogsSafe,
  LIVE_DEFAULT_RANGE,
  LIVE_MIN_RANGE,
} from "./adaptive-logs";
import { withRpcRetry } from "./rpc";
import {
  discoveryBatchSize,
  discoveryChainId,
  discoveryConfirmations,
  discoveryLookbackBlocks,
  discoveryStartBlock,
  robinhoodMainnetRpcUrls,
  robinhoodMainnetWsUrl,
  seedVenueRecords,
} from "./venues";
import { checkpointId } from "./identity";
import type { DiscoveryAssetRecord, DiscoveryCheckpoint, ResolvedTokenMetadata } from "./types";

export function createDiscoveryClient(rpcUrl?: string): PublicClient {
  const urls = rpcUrl ? [rpcUrl] : robinhoodMainnetRpcUrls();
  const list = urls.length ? urls : [PUBLIC_RH_RPC];
  void robinhoodMainnetWsUrl;
  const chain = defineChain({
    id: ROBINHOOD_CHAIN_ID,
    name: "Robinhood Chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: list } },
  });
  const transports: Transport[] = list.map((url) => http(url, { timeout: 45_000, batch: false }));
  return createPublicClient({
    chain,
    transport: transports.length === 1 ? transports[0] : fallback(transports),
  });
}

export function resolvedMetaFromAsset(asset: DiscoveryAssetRecord): ResolvedTokenMetadata | null {
  if (asset.metadataStatus === "FAILED") return null;
  return {
    name: asset.name,
    symbol: asset.symbol,
    decimals: asset.decimals,
    totalSupply: asset.totalSupply,
    status: asset.metadataStatus,
    error: asset.metadataError,
  };
}

export function createCachedMetadataResolver(
  store: DiscoveryStore,
  fetchMeta: (address: `0x${string}`) => Promise<ResolvedTokenMetadata>,
): (address: string) => Promise<ResolvedTokenMetadata> {
  const cache = new Map<string, ResolvedTokenMetadata>();
  for (const asset of store.listAssets()) {
    const meta = resolvedMetaFromAsset(asset);
    if (meta) cache.set(asset.normalizedAddress, meta);
  }
  return async (address) => {
    const key = address.toLowerCase();
    const hit = cache.get(key);
    if (hit) return hit;
    const existing = store.getAsset(`${discoveryChainId()}:${key}`);
    if (existing) {
      const cached = resolvedMetaFromAsset(existing);
      if (cached) {
        cache.set(key, cached);
        return cached;
      }
    }
    const meta = await fetchMeta(address as `0x${string}`);
    cache.set(key, meta);
    return meta;
  };
}

export function createDiscoveryEngine(store: DiscoveryStore, client: PublicClient): DiscoveryEngine {
  return new DiscoveryEngine(
    store,
    createCachedMetadataResolver(store, (address) => withRpcRetry(() => readErc20Metadata(client, address))),
  );
}

export type LiveIngestOptions = {
  catchUp?: boolean;
  timings?: IngestTimings;
};

export type IngestTimings = {
  getLogsMs: number;
  timestampsMs: number;
  txFromMs: number;
  ingestMs: number;
};

export function isLiveCatchUp(behind: bigint): boolean {
  return behind > CATCH_UP_BEHIND_BLOCKS;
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
  opts: LiveIngestOptions = {},
): Promise<number> {
  const chainId = discoveryChainId();
  const catchUp = Boolean(opts.catchUp);
  const tLogs = Date.now();
  const logs = await getLogsSafe(client, {
    address: ROBINHOOD_V4_VENUE.poolManager,
    events: catchUp
      ? [V4_INITIALIZE_EVENT, V4_SWAP_EVENT]
      : [V4_INITIALIZE_EVENT, V4_SWAP_EVENT, V4_MODIFY_LIQUIDITY_EVENT],
    fromBlock,
    toBlock,
  });
  const getLogsMs = Date.now() - tLogs;
  logs.sort(compareLogs);
  const timestamps = new Map<bigint, Date>();
  const tTs = Date.now();
  await prefetchLogTimestamps(client, timestamps, logs);
  const timestampsMs = Date.now() - tTs;
  const txFrom = new Map<string, `0x${string}` | null>();
  const tIngest = Date.now();
  let txFromMs = 0;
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
      let from: `0x${string}` | null = null;
      if (!catchUp) {
        const tTx = Date.now();
        from = await txSender(client, txFrom, log.transactionHash);
        txFromMs += Date.now() - tTx;
      }
      await engine.ingestV4Swap(chainId, swap, {
        timestamp: ts,
        txHash: log.transactionHash,
        logIndex: log.logIndex,
        blockNumber: log.blockNumber,
        txFrom: from,
      });
      continue;
    }
    if (catchUp) continue;
    const liq = decodeV4ModifyLiquidity(log);
    if (liq) {
      engine.ingestV4Liquidity(chainId, liq, { timestamp: ts, blockNumber: log.blockNumber });
    }
  }
  if (opts.timings) {
    opts.timings.getLogsMs = getLogsMs;
    opts.timings.timestampsMs = timestampsMs;
    opts.timings.txFromMs = txFromMs;
    opts.timings.ingestMs = Date.now() - tIngest;
  }
  return logs.length;
}

export async function ingestV2Range(
  engine: DiscoveryEngine,
  client: PublicClient,
  fromBlock: bigint,
  toBlock: bigint,
  opts: LiveIngestOptions = {},
): Promise<number> {
  const chainId = discoveryChainId();
  const catchUp = Boolean(opts.catchUp);
  const tLogs = Date.now();
  const created = await getLogsSafe(client, {
    address: ROBINHOOD_V2_VENUE.factory,
    events: [V2_PAIR_CREATED_EVENT],
    fromBlock,
    toBlock,
  });
  created.sort(compareLogs);
  const timestamps = new Map<bigint, Date>();
  await prefetchLogTimestamps(client, timestamps, created);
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
  if (pairs.size === 0) {
    if (opts.timings) {
      opts.timings.getLogsMs = Date.now() - tLogs;
      opts.timings.timestampsMs = 0;
      opts.timings.txFromMs = 0;
      opts.timings.ingestMs = 0;
    }
    return created.length;
  }
  const pairLogs = await getV2PairLogs(client, [...pairs], fromBlock, toBlock, { skipSync: catchUp });
  const getLogsMs = Date.now() - tLogs;
  pairLogs.sort(compareLogs);
  const tTs = Date.now();
  await prefetchLogTimestamps(client, timestamps, pairLogs);
  const timestampsMs = Date.now() - tTs;
  const tIngest = Date.now();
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
    if (catchUp) continue;
    const sync = decodeV2Sync(log);
    if (sync) engine.ingestV2Sync(chainId, log.address, sync, { timestamp: ts, blockNumber: log.blockNumber });
  }
  if (opts.timings) {
    opts.timings.getLogsMs = getLogsMs;
    opts.timings.timestampsMs = timestampsMs;
    opts.timings.txFromMs = 0;
    opts.timings.ingestMs = Date.now() - tIngest;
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
  opts: { skipSync?: boolean } = {},
): Promise<Log[]> {
  if (pairs.length === 0) return [];
  const out: Log[] = [];
  const events = opts.skipSync ? [V2_SWAP_EVENT] : [V2_SWAP_EVENT, V2_SYNC_EVENT];
  for (let i = 0; i < pairs.length; i += V2_PAIR_LOG_CHUNK) {
    const chunk = pairs.slice(i, i + V2_PAIR_LOG_CHUNK);
    out.push(
      ...(await getLogsSafe(client, {
        address: chunk,
        events,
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
  await prefetchLogTimestamps(client, timestamps, logs);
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
  await prefetchLogTimestamps(client, timestamps, logs);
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

/**
 * Far behind head: use the adaptive preferred window (starts at 800, grows to 2_000).
 * Near head: use the configured poll batch. Failures shrink temporarily; successes grow again.
 */
export function liveCatchUpBatch(behind: bigint, failureStreak = 0, preferred = LIVE_DEFAULT_RANGE): bigint {
  const configured = discoveryBatchSize();
  const catchingUp = isLiveCatchUp(behind);
  let batch = catchingUp ? (preferred < LIVE_DEFAULT_RANGE ? LIVE_DEFAULT_RANGE : preferred) : configured;
  if (failureStreak > 0) {
    const shrunk = batch / 2n ** BigInt(Math.min(failureStreak, 4));
    batch = shrunk < LIVE_MIN_RANGE ? LIVE_MIN_RANGE : shrunk;
  }
  return clampLiveRange(batch);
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

function timestampFromLog(log: Log): Date | null {
  const raw = (log as { blockTimestamp?: bigint | number }).blockTimestamp;
  if (raw == null) return null;
  const sec = typeof raw === "bigint" ? Number(raw) : raw;
  if (!Number.isFinite(sec) || sec <= 0) return null;
  return new Date(sec * 1000);
}

const BLOCK_TS_CACHE_MAX = 20_000;
const blockTimestampCache = new Map<bigint, Date>();

function rememberBlockTimestamp(block: bigint, ts: Date) {
  blockTimestampCache.set(block, ts);
  if (blockTimestampCache.size <= BLOCK_TS_CACHE_MAX) return;
  const first = blockTimestampCache.keys().next().value;
  if (first !== undefined) blockTimestampCache.delete(first);
}

export async function prefetchBlockTimestamps(
  client: PublicClient,
  cache: Map<bigint, Date>,
  blocks: bigint[],
  concurrency = 4,
): Promise<void> {
  const missing: bigint[] = [];
  const seen = new Set<bigint>();
  for (const block of blocks) {
    if (seen.has(block)) continue;
    seen.add(block);
    const local = cache.get(block);
    if (local) {
      rememberBlockTimestamp(block, local);
      continue;
    }
    const global = blockTimestampCache.get(block);
    if (global) {
      cache.set(block, global);
      continue;
    }
    missing.push(block);
  }
  if (missing.length === 0) return;
  let i = 0;
  async function worker() {
    while (i < missing.length) {
      const idx = i;
      i += 1;
      const block = missing[idx]!;
      const ts = await withRpcRetry(() => getBlockTimestamp(client, block), {
        retries: 8,
        baseDelayMs: 500,
        maxDelayMs: 20_000,
      });
      cache.set(block, ts);
      rememberBlockTimestamp(block, ts);
    }
  }
  const n = Math.min(concurrency, missing.length);
  await Promise.all(Array.from({ length: n }, () => worker()));
}

async function prefetchLogTimestamps(client: PublicClient, cache: Map<bigint, Date>, logs: Log[]) {
  const missing: bigint[] = [];
  for (const log of logs) {
    if (log.blockNumber == null) continue;
    const fromLog = timestampFromLog(log);
    if (fromLog) {
      cache.set(log.blockNumber, fromLog);
      continue;
    }
    if (!cache.has(log.blockNumber)) missing.push(log.blockNumber);
  }
  await prefetchBlockTimestamps(client, cache, missing);
}

async function blockTime(client: PublicClient, cache: Map<bigint, Date>, block: bigint): Promise<Date> {
  const hit = cache.get(block);
  if (hit) return hit;
  const global = blockTimestampCache.get(block);
  if (global) {
    cache.set(block, global);
    return global;
  }
  const ts = await withRpcRetry(() => getBlockTimestamp(client, block), {
    retries: 8,
    baseDelayMs: 500,
    maxDelayMs: 20_000,
  });
  cache.set(block, ts);
  rememberBlockTimestamp(block, ts);
  return ts;
}

async function txSender(client: PublicClient, cache: Map<string, `0x${string}` | null>, hash: string) {
  if (cache.has(hash)) return cache.get(hash) ?? null;
  const from = await withRpcRetry(() => getTxFrom(client, hash as `0x${string}`));
  cache.set(hash, from);
  return from;
}
