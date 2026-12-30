import { createPublicClient, defineChain, fallback, getAddress, http, type Log, type PublicClient, type Transport } from "viem";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { ROBINHOOD_V2_VENUE, ROBINHOOD_V3_FACTORY_DOCUMENTED, ROBINHOOD_V4_VENUE } from "./constants";
import {
  decodeV2PairCreated,
  decodeV2Swap,
  decodeV2Mint,
  decodeV2Burn,
  decodeV2Sync,
  decodeV3Burn,
  decodeV3Mint,
  decodeV3PoolCreated,
  decodeV3Swap,
  decodeV4Initialize,
  decodeV4ModifyLiquidity,
  decodeV4Swap,
  v2PairCreatedSkipReason,
  V2_PAIR_CREATED_EVENT,
  V2_BURN_EVENT,
  V2_MINT_EVENT,
  V2_SWAP_EVENT,
  V2_SYNC_EVENT,
  V3_BURN_EVENT,
  V3_MINT_EVENT,
  V3_POOL_CREATED_EVENT,
  V3_SWAP_EVENT,
  V4_INITIALIZE_EVENT,
  V4_MODIFY_LIQUIDITY_EVENT,
  V4_SWAP_EVENT,
} from "./events";
import { MemoryDiscoveryStore } from "./engine";
import { liquidityDraftFromLog, verifiedPairsFromEngine } from "./v2";
import { v3PoolCreatedFromKnownFactory } from "./v3";
import { LiveCatalogStore, LIVE_CACHE_LIMITS } from "./live-catalog";
import { BoundedLru, CacheCapacityError } from "./lru";
import { DiscoveryEngine, type DiscoveryStore } from "./engine";
import { readErc20Metadata, getBlockTimestamp, getTxFrom } from "./erc20";
import {
  CATCH_UP_BEHIND_BLOCKS,
  clampLiveRange,
  getLogsSafe,
  IncompleteGetLogsError,
  LIVE_DEFAULT_RANGE,
  LIVE_MIN_RANGE,
} from "./adaptive-logs";
import { isAddressFilterTooLarge, withRpcRetry } from "./rpc";
import { discoveryGetLogsBlockLimit } from "./writer-rpc";
import {
  discoveryBatchSize,
  discoveryChainId,
  discoveryConfirmations,
  discoveryLookbackBlocks,
  discoveryStartBlock,
  robinhoodMainnetWsUrl,
  seedVenueRecords,
} from "./venues";
import { approvedWriterTransportUrls, discoveryWriterFetch } from "./writer-rpc";
import { checkpointId, normalizeDiscoveryAddress } from "./identity";
import type { DiscoveryAssetRecord, DiscoveryCheckpoint, ResolvedTokenMetadata } from "./types";

export function createDiscoveryClient(rpcUrl?: string): PublicClient {
  const list = approvedWriterTransportUrls(process.env, rpcUrl);
  if (list.length === 0) {
    throw new Error("Discovery writer transport has no DISCOVERY_RPC_URL. Refusing trading RPC inheritance and public fallback.");
  }
  void robinhoodMainnetWsUrl;
  const chain = defineChain({
    id: ROBINHOOD_CHAIN_ID,
    name: "Robinhood Chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: list } },
  });
  const transports: Transport[] = list.map((url) =>
    http(url, { timeout: 45_000, batch: false, fetchFn: discoveryWriterFetch(url) }),
  );
  return createPublicClient({
    chain,
    transport: transports.length === 1 ? transports[0] : fallback(transports),
  });
}

/** Fail closed unless the writer RPC reports Robinhood mainnet 4663. */
export async function assertDiscoveryWriterRpcChain(
  client: Pick<PublicClient, "getChainId">,
): Promise<number> {
  const rpcChain = await withRpcRetry(() => client.getChainId());
  if (rpcChain !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`DISCOVERY_RPC_URL returned chain ${rpcChain}, expected ${ROBINHOOD_CHAIN_ID}.`);
  }
  return rpcChain;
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
      engine.ingestV4Liquidity(chainId, liq, {
        timestamp: ts,
        blockNumber: log.blockNumber,
        blockHash: log.blockHash ?? undefined,
        txHash: log.transactionHash ?? undefined,
        logIndex: log.logIndex ?? undefined,
      });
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
  // Catch-up (more than 10_000 blocks behind the clamped head) reads factory PairCreated only.
  // A nearer window reads Swap and Sync for known pair contracts. Wide provider ranges keep
  // the 40-address chunks. A provider-capped range with more than one chunk uses one
  // topic-bounded Swap/Sync read, then drops every log whose pair is not already known.
  let pairLogs: Log[] = [];
  if (!catchUp) {
    const pairs = dedupeV2PairAddresses(await collectV2PairAddresses(store, created));
    pairLogs = pairs.length === 0
      ? []
      : await getV2NearHeadPairLogs(client, pairs, fromBlock, toBlock, {
          maxLogs: LIVE_CACHE_LIMITS.logs,
          includeLiquidity: true,
        });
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
  const verifiedV2Pairs = verifiedPairsFromEngine(engine, chainId);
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
    const sync = decodeV2Sync(log);
    if (sync) {
      engine.ingestV2Sync(chainId, log.address, sync, {
        timestamp: ts,
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
      });
      continue;
    }
    const mint = decodeV2Mint(log);
    const burn = mint ? null : decodeV2Burn(log);
    if (mint || burn) {
      if (log.blockHash == null) {
        engine.stats.skippedMalformedLogs += 1;
        continue;
      }
      if (verifiedV2Pairs.has(log.address.toLowerCase())) {
        const ZERO_HASH = "0x0000000000000000000000000000000000000000000000000000000000000000";
        const draft = liquidityDraftFromLog({
          chainId,
          log: {
            address: log.address,
            data: log.data,
            topics: log.topics,
            blockNumber: log.blockNumber,
            blockHash: log.blockHash,
            parentHash: ZERO_HASH,
            logIndex: log.logIndex,
            transactionHash: log.transactionHash,
            timestamp: ts,
          },
          parentHash: ZERO_HASH,
          verifiedPairs: verifiedV2Pairs,
        });
        if (draft && engine.store instanceof MemoryDiscoveryStore) {
          engine.store.v2LiquidityEvents.push(draft);
        }
      }
      continue;
    }
    if (catchUp) continue;
    engine.stats.skippedMalformedLogs += 1;
  }
  if (opts.timings) {
    opts.timings.getLogsMs = fetched.getLogsMs;
    opts.timings.timestampsMs = fetched.timestampsMs;
    opts.timings.txFromMs = 0;
    opts.timings.ingestMs = Date.now() - tIngest;
  }
  return created.length + pairLogs.length;
}

export const V3_POOL_LOG_CHUNK = 40;

async function collectV3PoolAddresses(store: DiscoveryStore, created: Log[]): Promise<string[]> {
  const found: string[] = [];
  for (const market of store.listMarkets()) {
    if (market.venueId === "uniswap-v3" && market.poolAddress != null) found.push(market.poolAddress);
  }
  for (const log of created) {
    const decoded = decodeV3PoolCreated(log);
    if (decoded && v3PoolCreatedFromKnownFactory(log.address)) found.push(decoded.pool);
  }
  return found;
}

export async function getV3PoolLogs(
  client: PublicClient,
  pools: `0x${string}`[],
  fromBlock: bigint,
  toBlock: bigint,
  opts: { includeLiquidity?: boolean; maxLogs?: number } = {},
): Promise<Log[]> {
  if (pools.length === 0) return [];
  const events: unknown[] = [V3_SWAP_EVENT];
  if (opts.includeLiquidity !== false) events.push(V3_MINT_EVENT, V3_BURN_EVENT);
  const out: Log[] = [];
  for (let i = 0; i < pools.length; i += V3_POOL_LOG_CHUNK) {
    const chunk = pools.slice(i, i + V3_POOL_LOG_CHUNK);
    const chunkLogs = await getLogsSafe(client, {
      address: chunk,
      events,
      fromBlock,
      toBlock,
      ...(opts.maxLogs != null ? { maxLogs: opts.maxLogs } : {}),
    });
    out.push(...chunkLogs);
    if (opts.maxLogs != null && out.length > opts.maxLogs) throw new CacheCapacityError();
  }
  return out;
}

export async function fetchV3RangeLogs(
  client: PublicClient,
  store: DiscoveryStore,
  fromBlock: bigint,
  toBlock: bigint,
  catchUp: boolean,
): Promise<PrefetchedRange> {
  const tLogs = Date.now();
  const created = await getLogsSafe(client, {
    maxLogs: store instanceof LiveCatalogStore ? LIVE_CACHE_LIMITS.logs : undefined,
    address: ROBINHOOD_V3_FACTORY_DOCUMENTED,
    events: [V3_POOL_CREATED_EVENT],
    fromBlock,
    toBlock,
  });
  created.sort(compareLogs);
  let pairLogs: Log[] = [];
  if (!catchUp) {
    const pools = dedupeV2PairAddresses(await collectV3PoolAddresses(store, created));
    pairLogs = pools.length === 0
      ? []
      : await getV3PoolLogs(client, pools, fromBlock, toBlock, { maxLogs: LIVE_CACHE_LIMITS.logs });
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

export async function ingestV3Range(
  engine: DiscoveryEngine,
  client: PublicClient,
  fromBlock: bigint,
  toBlock: bigint,
  opts: LiveIngestOptions = {},
): Promise<number> {
  const chainId = discoveryChainId();
  const catchUp = Boolean(opts.catchUp);
  const fetched = opts.prefetched ?? (await fetchV3RangeLogs(client, engine.store, fromBlock, toBlock, catchUp));
  const timestamps = fetched.timestamps;
  for (const log of fetched.logs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) {
      engine.stats.skippedMalformedLogs += 1;
      continue;
    }
    if (!v3PoolCreatedFromKnownFactory(log.address)) continue;
    const decoded = decodeV3PoolCreated(log);
    if (!decoded) {
      engine.stats.skippedMalformedLogs += 1;
      continue;
    }
    const ts = await blockTime(client, timestamps, log.blockNumber);
    await engine.ingestV3PoolCreated(chainId, decoded, {
      timestamp: ts,
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      blockNumber: log.blockNumber,
    });
  }
  const poolLogs = fetched.pairLogs ?? [];
  const tIngest = Date.now();
  for (const log of poolLogs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) {
      engine.stats.skippedMalformedLogs += 1;
      continue;
    }
    const ts = await blockTime(client, timestamps, log.blockNumber);
    const swap = decodeV3Swap(log);
    if (swap) {
      engine.ingestV3Swap(chainId, log.address, swap, {
        timestamp: ts,
        txHash: log.transactionHash,
        logIndex: log.logIndex,
        blockNumber: log.blockNumber,
      });
      continue;
    }
    if (catchUp) continue;
    const mint = decodeV3Mint(log);
    if (mint) {
      engine.ingestV3Liquidity(chainId, log.address, "mint", mint, {
        timestamp: ts,
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
      });
      continue;
    }
    const burn = decodeV3Burn(log);
    if (burn) {
      engine.ingestV3Liquidity(chainId, log.address, "burn", burn, {
        timestamp: ts,
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
      });
      continue;
    }
    engine.stats.skippedMalformedLogs += 1;
  }
  if (opts.timings) {
    opts.timings.getLogsMs = fetched.getLogsMs;
    opts.timings.timestampsMs = fetched.timestampsMs;
    opts.timings.txFromMs = 0;
    opts.timings.ingestMs = Date.now() - tIngest;
  }
  return fetched.logs.length + poolLogs.length;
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

export const V2_PAIR_LOG_CHUNK = 40;

export class V2PairAddressInvalid extends Error {
  readonly address: string;
  constructor(address: string) {
    super(`Invalid V2 pair address ${JSON.stringify(address)}. Refusing to query Swap/Sync or advance the checkpoint.`);
    this.name = "V2PairAddressInvalid";
    this.address = address;
  }
}

/** Case-insensitive pair identity. An address that is not 20 bytes fails the window. */
export function dedupeV2PairAddresses(values: Iterable<string>): `0x${string}`[] {
  const seen = new Set<string>();
  const out: `0x${string}`[] = [];
  for (const value of values) {
    const normalized = normalizeDiscoveryAddress(value);
    if (!normalized) throw new V2PairAddressInvalid(value);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    try {
      out.push(getAddress(normalized));
    } catch {
      throw new V2PairAddressInvalid(value);
    }
  }
  return out;
}

async function collectV2PairAddresses(store: DiscoveryStore, created: Log[]): Promise<string[]> {
  const found: string[] = [];
  if (store instanceof LiveCatalogStore) {
    for await (const address of store.knownV2PairAddresses()) found.push(address);
  } else {
    for (const market of store.listMarkets()) {
      if (market.venueId === "uniswap-v2" && market.poolAddress != null) found.push(market.poolAddress);
    }
  }
  for (const log of created) {
    const decoded = decodeV2PairCreated(log);
    if (decoded) found.push(decoded.pair);
  }
  return found;
}

/**
 * Swap and Sync for an explicit pair list. Every chunk uses an address filter.
 * A failed chunk throws and discards the chunks already read, so the caller
 * cannot persist a partial window.
 */
export async function getV2PairLogs(
  client: PublicClient,
  pairs: `0x${string}`[],
  fromBlock: bigint,
  toBlock: bigint,
  opts: { skipSync?: boolean; includeLiquidity?: boolean; maxLogs?: number } = {},
): Promise<Log[]> {
  if (pairs.length === 0) return [];
  const out: Log[] = [];
  const events = v2PairLogEvents(opts);
  for (let i = 0; i < pairs.length; i += V2_PAIR_LOG_CHUNK) {
    const chunk = pairs.slice(i, i + V2_PAIR_LOG_CHUNK);
    if (chunk.length === 0) continue;
    const chunkLogs = await readV2PairChunk(client, chunk, events, fromBlock, toBlock, opts.maxLogs);
    out.push(...chunkLogs);
    if (opts.maxLogs != null && out.length > opts.maxLogs) throw new CacheCapacityError();
  }
  return out;
}

async function readV2PairChunk(
  client: PublicClient,
  chunk: `0x${string}`[],
  events: unknown[],
  fromBlock: bigint,
  toBlock: bigint,
  maxLogs?: number,
): Promise<Log[]> {
  try {
    return await getLogsSafe(client, {
      address: chunk,
      events,
      fromBlock,
      toBlock,
      ...(maxLogs != null ? { maxLogs } : {}),
    });
  } catch (err) {
    if (chunk.length <= 1 || !isAddressFilterTooLarge(err)) throw err;
    const mid = Math.ceil(chunk.length / 2);
    const left = await readV2PairChunk(client, chunk.slice(0, mid), events, fromBlock, toBlock, maxLogs);
    const right = await readV2PairChunk(client, chunk.slice(mid), events, fromBlock, toBlock, maxLogs);
    const out = [...left, ...right];
    if (maxLogs != null && out.length > maxLogs) throw new CacheCapacityError();
    return out;
  }
}

function v2PairLogEvents(opts: { skipSync?: boolean; includeLiquidity?: boolean }): unknown[] {
  const events: unknown[] = opts.skipSync ? [V2_SWAP_EVENT] : [V2_SWAP_EVENT, V2_SYNC_EVENT];
  if (opts.includeLiquidity) events.push(V2_MINT_EVENT, V2_BURN_EVENT);
  return events;
}

export function v2NearHeadUsesTopicScan(pairCount: number, env: Record<string, string | undefined> = process.env): boolean {
  return discoveryGetLogsBlockLimit(env) != null && pairCount > V2_PAIR_LOG_CHUNK;
}

function knownPairSet(pairs: readonly `0x${string}`[]): Set<string> {
  return new Set(pairs.map((pair) => pair.toLowerCase()));
}

function filterLogsToKnownPairs(logs: Log[], pairs: readonly `0x${string}`[]): Log[] {
  const known = knownPairSet(pairs);
  return logs.filter((log) => typeof log.address === "string" && known.has(log.address.toLowerCase()));
}

/**
 * Near-head Swap/Sync. Address chunks stay in force unless a provider block cap
 * makes a full-catalog chunk scan exceed the request budget. The topic scan is
 * still bounded by getLogsSafe, still reconciles, and still keeps only known pairs.
 * A single-block cap falls back to address chunks so coverage does not depend on
 * an oversized unfiltered page. Topic-only eth_getLogs was not live-probed.
 * Reconciliation fails closed on disagreement, but a provider that returns the
 * same empty page on every method remains a residual coverage risk.
 */
export async function getV2NearHeadPairLogs(
  client: PublicClient,
  pairs: `0x${string}`[],
  fromBlock: bigint,
  toBlock: bigint,
  opts: { skipSync?: boolean; includeLiquidity?: boolean; maxLogs?: number } = {},
): Promise<Log[]> {
  if (pairs.length === 0) return [];
  if (!v2NearHeadUsesTopicScan(pairs.length)) {
    return getV2PairLogs(client, pairs, fromBlock, toBlock, opts);
  }
  const events = v2PairLogEvents(opts);
  try {
    const logs = await getLogsSafe(client, {
      events,
      fromBlock,
      toBlock,
    });
    const known = filterLogsToKnownPairs(logs, pairs);
    if (opts.maxLogs != null && known.length > opts.maxLogs) throw new CacheCapacityError();
    return known;
  } catch (err) {
    if (err instanceof CacheCapacityError) throw err;
    if (!(err instanceof IncompleteGetLogsError) || !err.capped) throw err;
    return getV2PairLogs(client, pairs, fromBlock, toBlock, opts);
  }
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

const blockTimestampCache = new BoundedLru<bigint, Date>(LIVE_CACHE_LIMITS.timestamps);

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
  if (catchUp) {
    await prefetchCatchUpTimestamps(client, cache, fromBlock, toBlock);
    return;
  }
  const missing: bigint[] = [];
  for (const log of logs) {
    if (log.blockNumber == null || cache.has(log.blockNumber)) continue;
    missing.push(log.blockNumber);
  }
  await prefetchBlockTimestamps(client, cache, missing);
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
