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
import { LiveCatalogStore, LIVE_CACHE_LIMITS } from "./live-catalog";
import { BoundedLru } from "./lru";
import { DiscoveryEngine, type DiscoveryStore } from "./engine";
import { readErc20Metadata, getBlockTimestamp, getTxFrom } from "./erc20";
import {
  CATCH_UP_BEHIND_BLOCKS,
  clampLiveRange,
  getLogsSafe,
  LIVE_DEFAULT_RANGE,
  LIVE_MIN_RANGE,
} from "./adaptive-logs";
import { canonicalHash, type CanonicalHeader } from "@/lib/indexer/canonical";
import { noteRpcRateLimit, scheduledDiscoveryFetch, withRpcRetry } from "./rpc";
import {
  discoveryBatchSize,
  discoveryChainId,
  discoveryConfirmations,
  discoveryLookbackBlocks,
  discoveryStartBlock,
  robinhoodMainnetRpcUrl,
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
  const transports: Transport[] = list.map((url) => http(url, {
    timeout: 45_000,
    batch: false,
    retryCount: 0,
    fetchFn: scheduledDiscoveryFetch,
  }));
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
  const cache = new BoundedLru<string, ResolvedTokenMetadata>(LIVE_CACHE_LIMITS.metadata);
  return async (address) => {
    const key = address.toLowerCase();
    const existing = store.getAsset(`${discoveryChainId()}:${key}`);
    if (existing) {
      const cached = resolvedMetaFromAsset(existing);
      if (cached) {
        cache.set(key, cached);
        return cached;
      }
    }
    const hit = cache.get(key);
    if (hit) return hit;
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
  prefetched?: PrefetchedRange;
};

export type IngestTimings = {
  getLogsMs: number;
  timestampsMs: number;
  txFromMs: number;
  ingestMs: number;
};

export type PrefetchedRange = {
  from: bigint;
  to: bigint;
  logs: Log[];
  pairLogs?: Log[];
  timestamps: Map<bigint, Date>;
  getLogsMs: number;
  timestampsMs: number;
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

export async function fetchV4RangeLogs(
  client: PublicClient,
  fromBlock: bigint,
  toBlock: bigint,
  catchUp: boolean,
): Promise<PrefetchedRange> {
  const tLogs = Date.now();
  const logs = await getLogsSafe(client, {
    maxLogs: LIVE_CACHE_LIMITS.logs,
    address: ROBINHOOD_V4_VENUE.poolManager,
    events: catchUp
      ? [V4_INITIALIZE_EVENT, V4_SWAP_EVENT]
      : [V4_INITIALIZE_EVENT, V4_SWAP_EVENT, V4_MODIFY_LIQUIDITY_EVENT],
    fromBlock,
    toBlock,
  });
  logs.sort(compareLogs);
  const getLogsMs = Date.now() - tLogs;
  const timestamps = new Map<bigint, Date>();
  const tTs = Date.now();
  await fillRangeTimestamps(client, timestamps, logs, fromBlock, toBlock, catchUp);
  return { from: fromBlock, to: toBlock, logs, timestamps, getLogsMs, timestampsMs: Date.now() - tTs };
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
  const fetched = opts.prefetched ?? (await fetchV4RangeLogs(client, fromBlock, toBlock, catchUp));
  const logs = fetched.logs;
  const getLogsMs = fetched.getLogsMs;
  const timestampsMs = fetched.timestampsMs;
  const timestamps = fetched.timestamps;
  const txFrom = new Map<string, `0x${string}` | null>();
  const tIngest = Date.now();
  let txFromMs = 0;
  for (const log of logs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) {
      engine.stats.skippedMalformedLogs += 1;
      continue;
    }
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
    } else {
      engine.stats.skippedMalformedLogs += 1;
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

export async function fetchV2RangeLogs(
  client: PublicClient,
  store: DiscoveryStore,
  fromBlock: bigint,
  toBlock: bigint,
  catchUp: boolean,
): Promise<PrefetchedRange> {
  const tLogs = Date.now();
  const created = await getLogsSafe(client, {
    maxLogs: store instanceof LiveCatalogStore ? LIVE_CACHE_LIMITS.logs : undefined,
    address: ROBINHOOD_V2_VENUE.factory,
    events: [V2_PAIR_CREATED_EVENT],
    fromBlock,
    toBlock,
  });
  created.sort(compareLogs);
  // Live catalog uses one Swap+Sync scan, including catch-up. Skipping those logs would advance the
  // checkpoint over trades and leave the market with no price. Per-pair fan-out stays near head only.
  let pairLogs: Log[] = [];
  if (store instanceof LiveCatalogStore) {
    const all = await getLogsSafe(client, { events: [V2_SWAP_EVENT, V2_SYNC_EVENT], fromBlock, toBlock, maxLogs: LIVE_CACHE_LIMITS.logs });
    pairLogs = await store.filterV2Logs(created, all);
    pairLogs.sort(compareLogs);
  } else if (!catchUp) {
    const pairs = new Set<`0x${string}`>();
    for (const log of created) {
      const decoded = decodeV2PairCreated(log);
      if (decoded) pairs.add(decoded.pair);
    }
    for (const market of store.listMarkets()) {
      if (market.venueId === "uniswap-v2" && market.poolAddress) {
        pairs.add(market.poolAddress as `0x${string}`);
      }
    }
    pairLogs = pairs.size === 0 ? [] : await getV2PairLogs(client, [...pairs], fromBlock, toBlock, { skipSync: catchUp });
    pairLogs.sort(compareLogs);
  }
  const getLogsMs = Date.now() - tLogs;
  const timestamps = new Map<bigint, Date>();
  const tTs = Date.now();
  await fillRangeTimestamps(client, timestamps, [...created, ...pairLogs], fromBlock, toBlock, catchUp);
  return {
    from: fromBlock,
    to: toBlock,
    logs: created,
    pairLogs,
    timestamps,
    getLogsMs,
    timestampsMs: Date.now() - tTs,
  };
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
  const fetched = opts.prefetched ?? (await fetchV2RangeLogs(client, engine.store, fromBlock, toBlock, catchUp));
  const created = fetched.logs;
  const timestamps = fetched.timestamps;
  for (const log of created) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) {
      engine.stats.skippedMalformedLogs += 1;
      continue;
    }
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
  const pairLogs = fetched.pairLogs ?? [];
  const tIngest = Date.now();
  for (const log of pairLogs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) {
      engine.stats.skippedMalformedLogs += 1;
      continue;
    }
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
    // Sync is the pool spot after the swap. Catch-up must apply it or the last
    // execution price is left behind as if it were the reserve price.
    const sync = decodeV2Sync(log);
    if (sync) engine.ingestV2Sync(chainId, log.address, sync, { timestamp: ts, blockNumber: log.blockNumber });
    else engine.stats.skippedMalformedLogs += 1;
  }
  if (opts.timings) {
    opts.timings.getLogsMs = fetched.getLogsMs;
    opts.timings.timestampsMs = fetched.timestampsMs;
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

export function canIngestPrefetchedNext(input: { persisted: boolean; checkpointWritten: boolean }): boolean {
  return input.persisted && input.checkpointWritten;
}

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

/**
 * A catch-up range is not live coverage. A malformed log may have been a missed swap.
 * Swaps for pools that are not in the catalog do not erase candles for pools that are.
 */
export function liveWindowIsComplete(input: {
  catchUp: boolean;
  malformedBefore: number;
  malformedAfter: number;
}): boolean {
  return !input.catchUp && input.malformedAfter === input.malformedBefore;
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

const blockTimestampCache = new BoundedLru<bigint, Date>(LIVE_CACHE_LIMITS.timestamps);

/**
 * Header identity from the same eth_getBlockByNumber response as the timestamp.
 * A later canonical read reuses this instead of fetching the block again.
 * The newest block of each verification is always read again.
 */
const HEADER_BATCH = 20;
const observedBlockHeaders = new BoundedLru<bigint, ObservedBlockHeader>(8_192);

export type ObservedBlockHeader = {
  number: bigint;
  hash: `0x${string}`;
  parentHash: `0x${string}`;
  timestamp: Date;
};

export type HeaderLoadStats = {
  ms: number;
  cacheHits: number;
  batchBlocks: number;
  singleBlocks: number;
};

export const discoveryRangeLoadStats = {
  timestampBatchBlocks: 0,
  timestampSingleBlocks: 0,
  headerCacheHits: 0,
  headerBatchBlocks: 0,
  headerSingleBlocks: 0,
};

function batchUrlForClient(client: PublicClient): string | null {
  const urls = client.chain?.rpcUrls?.default?.http ?? [];
  const allowed = new Set(robinhoodMainnetRpcUrls());
  for (const url of urls) {
    if (allowed.has(url)) return url;
  }
  return null;
}

function rateLimitedError(message: string): Error {
  const err = new Error(message) as Error & { status?: number };
  err.status = 429;
  return err;
}

function parseObservedHeader(block: bigint, result: unknown): ObservedBlockHeader | null {
  if (!result || typeof result !== "object") return null;
  const row = result as { number?: string | bigint; hash?: string | null; parentHash?: string | null; timestamp?: string | bigint };
  if (row.hash == null || row.parentHash == null || row.timestamp == null || row.number == null) return null;
  let number: bigint;
  let sec: bigint;
  try {
    number = typeof row.number === "bigint" ? row.number : BigInt(row.number);
    sec = typeof row.timestamp === "bigint" ? row.timestamp : BigInt(row.timestamp);
  } catch {
    return null;
  }
  if (number !== block || !canonicalHash(row.hash) || !canonicalHash(row.parentHash)) return null;
  const ms = Number(sec) * 1000;
  if (!Number.isFinite(ms) || sec <= 0n) return null;
  return {
    number,
    hash: row.hash as `0x${string}`,
    parentHash: row.parentHash as `0x${string}`,
    timestamp: new Date(ms),
  };
}

function rememberObservedHeader(header: ObservedBlockHeader) {
  observedBlockHeaders.set(header.number, header);
  rememberBlockTimestamp(header.number, header.timestamp);
}

export function dropObservedBlockHeaders(numbers: readonly bigint[]) {
  for (const number of numbers) observedBlockHeaders.delete(number);
}

function takeObservedHeader(number: bigint): ObservedBlockHeader | undefined {
  const hit = observedBlockHeaders.get(number);
  if (!hit || hit.number !== number) return undefined;
  if (!canonicalHash(hit.hash) || !canonicalHash(hit.parentHash)) return undefined;
  return hit;
}

let headerBatchGate: Promise<void> = Promise.resolve();
let nextHeaderBatchAt = 0;
const HEADER_BATCH_GAP_MS = 800;

/** One header batch at a time. Two venues each batching 40 blocks tripped HTTP 429. */
function withHeaderBatchGate<T>(fn: () => Promise<T>): Promise<T> {
  const previous = headerBatchGate;
  let release: () => void = () => undefined;
  headerBatchGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return previous.then(fn).finally(release);
}

async function fetchHeaderBatch(url: string, slice: bigint[]): Promise<{ headers: Map<bigint, ObservedBlockHeader> | null; rateLimited: boolean }> {
  return withHeaderBatchGate(() => fetchHeaderBatchNow(url, slice));
}

async function fetchHeaderBatchNow(url: string, slice: bigint[]): Promise<{ headers: Map<bigint, ObservedBlockHeader> | null; rateLimited: boolean }> {
  const wait = nextHeaderBatchAt - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  nextHeaderBatchAt = Date.now() + HEADER_BATCH_GAP_MS;
  const response = await scheduledDiscoveryFetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(slice.map((block, id) => ({
      jsonrpc: "2.0",
      id,
      method: "eth_getBlockByNumber",
      params: [`0x${block.toString(16)}`, false],
    }))),
  }, { rateLimitPauseMs: 1_000 });
  if (response.status === 429) return { headers: null, rateLimited: true };
  if (!response.ok) return { headers: null, rateLimited: false };
  const payload = await response.json() as unknown;
  if (!Array.isArray(payload)) {
    const code = (payload as { error?: { code?: number } } | null)?.error?.code;
    if (code === 429) {
      noteRpcRateLimit(1_000);
      return { headers: null, rateLimited: true };
    }
    return { headers: null, rateLimited: false };
  }
  const headers = new Map<bigint, ObservedBlockHeader>();
  for (const item of payload) {
    const row = item as { id?: number; result?: unknown };
    if (typeof row.id !== "number") return { headers: null, rateLimited: false };
    const block = slice[row.id];
    if (block == null) return { headers: null, rateLimited: false };
    const header = parseObservedHeader(block, row.result);
    if (!header) return { headers: null, rateLimited: false };
    headers.set(block, header);
  }
  return headers.size === slice.length ? { headers, rateLimited: false } : { headers: null, rateLimited: false };
}

/** One batch of 20 at a time, 800ms apart. Faster bursts returned HTTP 429. */
async function loadHeaderSlice(client: PublicClient, url: string | null, slice: bigint[], count: { batch: number; single: number }) {
  if (url && slice.length >= 2) {
    let loaded = await fetchHeaderBatch(url, slice);
    for (let attempt = 0; !loaded.headers && loaded.rateLimited && attempt < 4; attempt += 1) {
      loaded = await fetchHeaderBatch(url, slice);
    }
    if (loaded.headers) {
      for (const header of loaded.headers.values()) rememberObservedHeader(header);
      count.batch += slice.length;
      return;
    }
    if (loaded.rateLimited) throw rateLimitedError("Discovery header batch was rate limited.");
  }
  for (const block of slice) {
    const raw = await withRpcRetry(() => client.getBlock({ blockNumber: block }));
    const header = parseObservedHeader(block, raw);
    if (!header) throw new Error("RPC returned a malformed canonical header.");
    rememberObservedHeader(header);
    count.single += 1;
  }
}

/**
 * Canonical headers for a planned set. Cache hits keep the hash that was stored
 * with the timestamp. The tip is dropped by the caller before a normal read so
 * a reorg still changes the parent link. Pass fresh to ignore the cache.
 */
export async function readCanonicalHeaders(
  client: PublicClient,
  numbers: readonly bigint[],
  opts: { fresh?: boolean } = {},
): Promise<{ headers: CanonicalHeader[]; stats: HeaderLoadStats }> {
  const started = Date.now();
  const stats: HeaderLoadStats = { ms: 0, cacheHits: 0, batchBlocks: 0, singleBlocks: 0 };
  if (numbers.length === 0) return { headers: [], stats };
  if (opts.fresh) dropObservedBlockHeaders(numbers);
  const missing: bigint[] = [];
  for (const number of numbers) {
    if (takeObservedHeader(number)) stats.cacheHits += 1;
    else missing.push(number);
  }
  const url = batchUrlForClient(client);
  const count = { batch: 0, single: 0 };
  for (let offset = 0; offset < missing.length; offset += HEADER_BATCH) {
    await loadHeaderSlice(client, url, missing.slice(offset, offset + HEADER_BATCH), count);
  }
  stats.batchBlocks = count.batch;
  stats.singleBlocks = count.single;
  discoveryRangeLoadStats.headerCacheHits += stats.cacheHits;
  discoveryRangeLoadStats.headerBatchBlocks += stats.batchBlocks;
  discoveryRangeLoadStats.headerSingleBlocks += stats.singleBlocks;
  const headers: CanonicalHeader[] = [];
  for (const number of numbers) {
    const hit = takeObservedHeader(number);
    if (!hit) throw new Error("RPC returned a malformed canonical header.");
    headers.push({ number: hit.number, hash: hit.hash, parentHash: hit.parentHash });
  }
  stats.ms = Date.now() - started;
  return { headers, stats };
}

/** Copy timestamps that belong to the verified header hash. Does not invent times. */
export function applyVerifiedHeaderTimestamps(cache: Map<bigint, Date>, headers: readonly CanonicalHeader[]) {
  for (const header of headers) {
    const observed = takeObservedHeader(header.number);
    if (!observed || observed.hash.toLowerCase() !== header.hash.toLowerCase()) continue;
    cache.set(header.number, observed.timestamp);
    rememberBlockTimestamp(header.number, observed.timestamp);
  }
}

function rememberBlockTimestamp(block: bigint, ts: Date) {
  blockTimestampCache.set(block, ts);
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
    const observed = takeObservedHeader(block);
    if (observed) {
      cache.set(block, observed.timestamp);
      rememberBlockTimestamp(block, observed.timestamp);
      continue;
    }
    missing.push(block);
  }
  if (missing.length === 0) return;
  const url = batchUrlForClient(client);
  const still: bigint[] = [];
  if (url) {
    for (let offset = 0; offset < missing.length; offset += HEADER_BATCH) {
      const slice = missing.slice(offset, offset + HEADER_BATCH);
      let loaded = await fetchHeaderBatch(url, slice);
      for (let attempt = 0; !loaded.headers && loaded.rateLimited && attempt < 4; attempt += 1) {
        loaded = await fetchHeaderBatch(url, slice);
      }
      if (loaded.rateLimited && !loaded.headers) throw rateLimitedError("Discovery header batch was rate limited.");
      if (loaded.headers) {
        for (const header of loaded.headers.values()) {
          rememberObservedHeader(header);
          cache.set(header.number, header.timestamp);
        }
        discoveryRangeLoadStats.timestampBatchBlocks += slice.length;
        continue;
      }
      still.push(...slice);
    }
  } else {
    still.push(...missing);
  }
  let i = 0;
  async function worker() {
    while (i < still.length) {
      const idx = i;
      i += 1;
      const block = still[idx]!;
      const observed = takeObservedHeader(block);
      if (observed) {
        cache.set(block, observed.timestamp);
        continue;
      }
      const ts = await withRpcRetry(() => getBlockTimestamp(client, block), {
        retries: 8,
        baseDelayMs: 500,
        maxDelayMs: 20_000,
      });
      cache.set(block, ts);
      rememberBlockTimestamp(block, ts);
      discoveryRangeLoadStats.timestampSingleBlocks += 1;
    }
  }
  if (still.length === 0) return;
  const n = Math.min(concurrency, still.length);
  await Promise.all(Array.from({ length: n }, () => worker()));
}

/** Exact at range endpoints, monotonic linear in between. Used only for live catch-up. */
export function interpolateRangeTimestamps(fromBlock: bigint, toBlock: bigint, fromTs: Date, toTs: Date): Map<bigint, Date> {
  const out = new Map<bigint, Date>();
  if (toBlock < fromBlock) return out;
  out.set(fromBlock, fromTs);
  if (toBlock === fromBlock) return out;
  const span = Number(toBlock - fromBlock);
  const t0 = fromTs.getTime();
  const t1 = Math.max(toTs.getTime(), t0);
  for (let block = fromBlock + 1n; block < toBlock; block += 1n) {
    const frac = Number(block - fromBlock) / span;
    out.set(block, new Date(Math.round(t0 + (t1 - t0) * frac)));
  }
  out.set(toBlock, new Date(t1));
  return out;
}

export async function prefetchCatchUpTimestamps(
  client: PublicClient,
  cache: Map<bigint, Date>,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<void> {
  const start = await blockTime(client, cache, fromBlock);
  const end = toBlock === fromBlock ? start : await blockTime(client, cache, toBlock);
  const interpolated = interpolateRangeTimestamps(fromBlock, toBlock, start, end);
  for (const [block, ts] of interpolated) {
    if (!cache.has(block)) cache.set(block, ts);
    rememberBlockTimestamp(block, ts);
  }
}

async function overlayLogTimestamps(cache: Map<bigint, Date>, logs: Log[]) {
  for (const log of logs) {
    if (log.blockNumber == null) continue;
    const fromLog = timestampFromLog(log);
    if (!fromLog) continue;
    cache.set(log.blockNumber, fromLog);
    rememberBlockTimestamp(log.blockNumber, fromLog);
  }
}

async function fillRangeTimestamps(
  client: PublicClient,
  cache: Map<bigint, Date>,
  logs: Log[],
  fromBlock: bigint,
  toBlock: bigint,
  catchUp: boolean,
) {
  await overlayLogTimestamps(cache, logs);
  const missing: bigint[] = [];
  for (const log of logs) {
    if (log.blockNumber == null || cache.has(log.blockNumber)) continue;
    missing.push(log.blockNumber);
  }
  // Candle buckets need the block time of each log. Interpolation is only for blocks with no log.
  await prefetchBlockTimestamps(client, cache, missing);
  if (catchUp) await prefetchCatchUpTimestamps(client, cache, fromBlock, toBlock);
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
  const observed = takeObservedHeader(block);
  if (observed) {
    cache.set(block, observed.timestamp);
    rememberBlockTimestamp(block, observed.timestamp);
    return observed.timestamp;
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
