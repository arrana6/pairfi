import type { PublicClient } from "viem";
import { ROBINHOOD_V4_VENUE } from "./constants";
import type { DiscoveryEngine } from "./engine";
import { decodeV2Swap, decodeV2Sync, decodeV4Swap, V2_SWAP_EVENT, V2_SYNC_EVENT, V4_SWAP_EVENT } from "./events";
import { AdaptiveRange } from "./adaptive-logs";
import { getLogsSafe } from "./adaptive-logs";
import { ingestV4Range } from "./live";
import { withRpcRetry } from "./rpc";
import { getBlockTimestamp, getTxFrom } from "./erc20";
import { discoveryChainId } from "./venues";
import type { DiscoveryMarketRecord } from "./types";

/** ~7 days at the observed ~561k blocks/day on 4663. Override with DISCOVERY_RECENT_BLOCKS. */
export const RECENT_DEFAULT_BLOCKS = 3_927_000n;

export function recentWindowBlocks(): bigint {
  const raw = Number(process.env.DISCOVERY_RECENT_BLOCKS ?? RECENT_DEFAULT_BLOCKS.toString());
  if (!Number.isFinite(raw) || raw <= 0) return 0n;
  return BigInt(Math.floor(raw));
}

export function recentFromBlock(head: bigint, window = recentWindowBlocks()): bigint {
  if (window <= 0n) return head;
  return head > window ? head - window : 0n;
}

/**
 * Recent V4 swaps on the singleton PoolManager. Does not require genesis swap history.
 */
export async function ingestRecentV4Swaps(
  engine: DiscoveryEngine,
  client: PublicClient,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<number> {
  return ingestV4Range(engine, client, fromBlock, toBlock);
}

/**
 * Recent V2 swaps only for pairs that already look active (have lastSwapAt) or were
 * created inside the window. Full 49k-pair Swap scans are not a V1 default.
 */
export async function ingestRecentV2Swaps(
  engine: DiscoveryEngine,
  client: PublicClient,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<number> {
  const chainId = discoveryChainId();
  const pairs = engine.store
    .listMarkets()
    .filter((m) => m.venueId === "uniswap-v2" && m.poolAddress)
    .filter((m) => (m.lastSwapAt != null && m.lastSwapAt.getTime() > 0) || m.createdBlock >= fromBlock)
    .map((m) => m.poolAddress as `0x${string}`);
  if (pairs.length === 0) return 0;
  const timestamps = new Map<bigint, Date>();
  let logs = 0;
  const chunk = 40;
  for (let i = 0; i < pairs.length; i += chunk) {
    const slice = pairs.slice(i, i + chunk);
    const batch = await getLogsSafe(client, {
      address: slice,
      events: [V2_SWAP_EVENT, V2_SYNC_EVENT],
      fromBlock,
      toBlock,
    });
    logs += batch.length;
    batch.sort(compareLogs);
    for (const log of batch) {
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
      if (sync) {
        engine.ingestV2Sync(chainId, log.address, sync, {
          timestamp: ts,
          blockNumber: log.blockNumber,
          logIndex: log.logIndex,
        });
      }
    }
  }
  return logs;
}

/** Progressive / on-demand chart coverage for one opened market. */
export async function ingestRecentSwapsForMarket(
  engine: DiscoveryEngine,
  client: PublicClient,
  market: DiscoveryMarketRecord,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<number> {
  const range = new AdaptiveRange();
  let from = fromBlock;
  let total = 0;
  while (from <= toBlock) {
    const window = range.next(from, toBlock + 1n);
    if (!window) break;
    const logs =
      market.venueId === "uniswap-v4"
        ? await ingestV4MarketSwaps(engine, client, market, window.from, window.to)
        : await ingestV2MarketSwaps(engine, client, market, window.from, window.to);
    range.observe(logs, window.to - window.from + 1n);
    total += logs;
    from = window.to + 1n;
  }
  return total;
}

async function ingestV4MarketSwaps(
  engine: DiscoveryEngine,
  client: PublicClient,
  market: DiscoveryMarketRecord,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<number> {
  const chainId = discoveryChainId();
  const logs = await getLogsSafe(client, {
    address: ROBINHOOD_V4_VENUE.poolManager,
    events: [V4_SWAP_EVENT],
    args: { id: market.poolId },
    fromBlock,
    toBlock,
  });
  logs.sort(compareLogs);
  const timestamps = new Map<bigint, Date>();
  const txFrom = new Map<string, `0x${string}` | null>();
  for (const log of logs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null) continue;
    const swap = decodeV4Swap(log);
    if (!swap) continue;
    const ts = await blockTime(client, timestamps, log.blockNumber);
    const txHash = log.transactionHash;
    const from = await withRpcRetry(() => getTxFrom(client, txHash));
    txFrom.set(log.transactionHash, from);
    await engine.ingestV4Swap(chainId, swap, {
      timestamp: ts,
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      blockNumber: log.blockNumber,
      txFrom: from,
    });
  }
  return logs.length;
}

async function ingestV2MarketSwaps(
  engine: DiscoveryEngine,
  client: PublicClient,
  market: DiscoveryMarketRecord,
  fromBlock: bigint,
  toBlock: bigint,
): Promise<number> {
  if (!market.poolAddress) return 0;
  const chainId = discoveryChainId();
  const logs = await getLogsSafe(client, {
    address: market.poolAddress as `0x${string}`,
    events: [V2_SWAP_EVENT, V2_SYNC_EVENT],
    fromBlock,
    toBlock,
  });
  logs.sort(compareLogs);
  const timestamps = new Map<bigint, Date>();
  for (const log of logs) {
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
    if (sync) {
      engine.ingestV2Sync(chainId, log.address, sync, {
        timestamp: ts,
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
      });
    }
  }
  return logs.length;
}

function compareLogs(a: { blockNumber?: bigint | null; logIndex?: number | null }, b: { blockNumber?: bigint | null; logIndex?: number | null }) {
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
