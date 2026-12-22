import type { PublicClient } from "viem";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { prisma } from "@/lib/discovery/db";
import { MemoryDiscoveryStore } from "./engine";
import { assertDiscoveryWriterRpcChain, createDiscoveryClient, createDiscoveryEngine, seedVenues } from "./live";
import { persistEngine } from "./persist";
import { ingestRecentSwapsForMarket, recentFromBlock, recentWindowBlocks } from "./recent";
import { withRpcRetry } from "./rpc";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord } from "./types";
import { WRITER_FENCING_MIGRATION_APPLIED, WriterFenceRequired } from "./writer-fence";
import { tryDiscoveryOwnership } from "./writer-session";
import { assertDiscoveryWriterMayStart } from "./writer-startup";
import { assertWriterChainEnv, LIVE_PRODUCTION_ACTIVATION_APPROVED } from "./writer-controls";

function asAsset(row: {
  id: string;
  chainId: number;
  address: string;
  normalizedAddress: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: { toFixed(): string } | null;
  firstSeenBlock: bigint;
  firstSeenAt: Date;
  source: string;
  metadataStatus: string;
  metadataError: string | null;
}): DiscoveryAssetRecord {
  return {
    id: row.id,
    chainId: row.chainId,
    address: row.address,
    normalizedAddress: row.normalizedAddress,
    name: row.name,
    symbol: row.symbol,
    decimals: row.decimals,
    totalSupply: row.totalSupply?.toFixed() ?? null,
    firstSeenBlock: row.firstSeenBlock,
    firstSeenAt: row.firstSeenAt,
    source: row.source,
    metadataStatus: row.metadataStatus as DiscoveryAssetRecord["metadataStatus"],
    metadataError: row.metadataError,
  };
}

function asMarket(row: NonNullable<Awaited<ReturnType<typeof prisma.discoveredMarket.findUnique>>>): DiscoveryMarketRecord {
  return {
    id: row.id,
    chainId: row.chainId,
    marketKey: row.marketKey,
    venueRowId: row.venueRowId,
    venueId: row.venueId,
    poolId: row.poolId,
    poolAddress: row.poolAddress,
    baseAssetId: row.baseAssetId,
    quoteAssetId: row.quoteAssetId,
    currency0: row.currency0,
    currency1: row.currency1,
    feeTier: row.feeTier,
    tickSpacing: row.tickSpacing,
    hooks: row.hooks,
    createdBlock: row.createdBlock,
    createdAt: row.createdAt,
    discoveredAt: row.discoveredAt,
    status: row.status as DiscoveryMarketRecord["status"],
    classification: row.classification as DiscoveryMarketRecord["classification"],
    sqrtPriceX96: row.sqrtPriceX96,
    tick: row.tick,
    liquidity: row.liquidity,
    priceQuote: row.priceQuote?.toFixed() ?? null,
    priceUsd: row.priceUsd?.toFixed() ?? null,
    liquidityUsd: row.liquidityUsd?.toFixed() ?? null,
    tradeCount: row.tradeCount,
    buyCount: row.buyCount,
    sellCount: row.sellCount,
    lastSwapAt: row.lastSwapAt,
    lastSwapBlock: row.lastSwapBlock,
    createdTxHash: row.createdTxHash,
    createdLogIndex: row.createdLogIndex,
  };
}

/**
 * Progressive chart coverage for one opened market. Never scans the whole chain.
 * No-ops when swaps already exist or on-demand is disabled.
 */
export async function fillRecentSwapsIfEmpty(chainId: number, venueId: string, poolId: string): Promise<number> {
  if (process.env.DISCOVERY_ON_DEMAND_SWAPS === "0") return 0;
  if (chainId !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`On-demand discovery refuses chain ${chainId}.`);
  }
  assertWriterChainEnv(process.env);
  if (!WRITER_FENCING_MIGRATION_APPLIED) return 0;
  if (!LIVE_PRODUCTION_ACTIVATION_APPROVED) return 0;
  assertDiscoveryWriterMayStart();
  const owned = await tryDiscoveryOwnership(() => fillRecentSwapsOwned(chainId, venueId, poolId));
  return owned.status === "owned" ? owned.value : 0;
}

/** Open the writer RPC client and refuse any chain other than 4663. */
export async function openOnDemandDiscoveryClient(
  createClient: () => PublicClient = createDiscoveryClient,
): Promise<PublicClient> {
  const client = createClient();
  await assertDiscoveryWriterRpcChain(client);
  return client;
}

async function fillRecentSwapsOwned(chainId: number, venueId: string, poolId: string): Promise<number> {
  const key = `${chainId}:${venueId}:${poolId.toLowerCase()}`;
  const existing = await prisma.discoveredSwap.count({ where: { marketId: key } });
  if (existing > 0) return 0;
  const row = await prisma.discoveredMarket.findUnique({ where: { id: key } });
  if (!row) return 0;
  const window = recentWindowBlocks();
  if (window <= 0n) return 0;
  const [base, quote] = await Promise.all([
    prisma.discoveredAsset.findUnique({ where: { id: row.baseAssetId } }),
    prisma.discoveredAsset.findUnique({ where: { id: row.quoteAssetId } }),
  ]);
  if (!base || !quote) return 0;

  const client = await openOnDemandDiscoveryClient();
  const store = new MemoryDiscoveryStore();
  seedVenues(store);
  store.upsertAsset(asAsset(base));
  store.upsertAsset(asAsset(quote));
  store.upsertMarket(asMarket(row));
  const engine = createDiscoveryEngine(store, client);
  return settleBeforeReleasingOwnership({
    timeoutMs: 12_000,
    fallback: 0,
    run: async (gate) => {
      const head = await withRpcRetry(() => client.getBlockNumber());
      const from = recentFromBlock(head, window);
      const logs = await ingestRecentSwapsForMarket(engine, client, asMarket(row), from, head);
      if (logs > 0 || engine.stats.swapsInserted > 0) {
        await gate.persist(() => persistEngine(engine, { mergeCandles: true }));
      }
      return engine.stats.swapsInserted;
    },
  });
}

/**
 * Ownership must still be held when a database write starts.
 * A timeout may abandon RPC work. It must not let that work persist afterward.
 * A write that has already entered the fenced transaction is awaited before the caller releases the lock.
 */
export async function settleBeforeReleasingOwnership<T>(input: {
  run: (gate: { persist: <R>(fn: () => Promise<R>) => Promise<R> }) => Promise<T>;
  timeoutMs: number;
  fallback: T;
}): Promise<T> {
  const state: { phase: "running" | "persist" | "abandoned" } = { phase: "running" };
  const work = input.run({
    persist: (fn) => {
      if (state.phase === "abandoned") {
        throw new WriterFenceRequired(
          "Discovery ownership ended before persistence. Refusing the write.",
        );
      }
      state.phase = "persist";
      return fn();
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), input.timeoutMs);
  });
  let winner: "done" | "timeout";
  try {
    winner = await Promise.race([work.then(() => "done" as const), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
  const enteredPersist = state.phase === "persist";
  if (winner === "timeout" && state.phase === "running") state.phase = "abandoned";
  if (enteredPersist || winner === "done") return work;
  void work.catch(() => undefined);
  return input.fallback;
}
