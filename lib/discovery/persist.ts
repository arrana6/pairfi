import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/discovery/db";
import {
  assertDiscoveryFencePresent,
  currentWriterFence,
  disposableDiscoveryWritesAllowed,
  guardBoundWriterFence,
  guardWriterFence,
  WriterFenceRequired,
} from "@/lib/discovery/writer-fence";
import { fitSqlDecimal } from "@/lib/decimal-plain";
import { isStorageFullError, withDbRetry } from "./db-retry";
import type { DiscoveryEngine, MemoryDiscoveryStore } from "./engine";
import { discoveryStorage } from "./storage";
import { derivedWrites, selectRawSwapsForPersist } from "./storage-policy";
import { persistContractObservations } from "./contract-pg";
import { applyLiveWindow, type LiveStorageWindow } from "./live-storage";
import { persistCanonicalBlocks, type CanonicalRecord } from "./canonical-store";
import {
  assertLiveProjectorAgrees,
  eventCursorForRewind,
  invalidateHistoricalV2Fork,
  persistHistoricalV2Events,
  type HistoricalV2EventDraft,
} from "./historical-store";
import {
  invalidateHistoricalLiquidityFork,
  persistHistoricalV2LiquidityEvents,
  persistHistoricalV4LiquidityEvents,
  type HistoricalV4LiquidityDraft,
} from "./historical-liquidity-store";
import type { HistoricalV2LiquidityDraft } from "./v2";
import { rewindHistoricalV2Metrics } from "./historical-metric-store";
import { persistV2LiquiditySnapshots, persistV3LiquiditySnapshots } from "./liquidity-evidence";
import { checkpointId } from "./identity";
import { seedVenueRecords } from "./venues";
import type {
  DiscoveryAssetRecord,
  DiscoveryCheckpoint,
  DiscoveryMarketRecord,
  DiscoverySwapRecord,
  DiscoveryVenueRecord,
} from "./types";

const writeClient = new AsyncLocalStorage<Prisma.TransactionClient>();

function writes(): Prisma.TransactionClient {
  return writeClient.getStore() ?? (prisma as unknown as Prisma.TransactionClient);
}

/** A production write must run on the transaction that holds the fence row lock. */
function assertInsideFencedWrite(): void {
  if (writeClient.getStore()) return;
  if (currentWriterFence() || !disposableDiscoveryWritesAllowed()) {
    throw new WriterFenceRequired(
      "Discovery write left the fenced transaction. Refusing to persist after the writer session.",
    );
  }
}

/** Catalog and checkpoint writes share the fence row lock inside this transaction. */
async function protect<T>(fn: () => Promise<T>): Promise<T> {
  assertDiscoveryFencePresent();
  const fence = currentWriterFence();
  if (!fence || writeClient.getStore()) return fn();
  return prisma.$transaction(async (tx) => {
    await guardWriterFence(tx, fence);
    const result = await writeClient.run(tx, fn);
    await guardWriterFence(tx, fence);
    return result;
  });
}

function d(value: string | null | undefined, precision = 60, scale = 30): Prisma.Decimal | null {
  const fitted = fitSqlDecimal(value, precision, scale);
  if (fitted == null) return null;
  return new Prisma.Decimal(fitted);
}

function requiredDecimal(value: string, precision: number, scale: number, label: string): Prisma.Decimal {
  const fitted = fitSqlDecimal(value, precision, scale);
  if (fitted == null) {
    throw new Error(
      `Discovery swap ${label} overflows numeric(${precision},${scale}). The checkpoint was not moved.`,
    );
  }
  return new Prisma.Decimal(fitted);
}

function optionalDecimal(
  value: string | null | undefined,
  precision: number,
  scale: number,
  label: string,
): Prisma.Decimal | null {
  if (value == null || value === "") return null;
  return requiredDecimal(value, precision, scale, label);
}

async function mapPool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>) {
  if (items.length === 0) return;
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i;
      i += 1;
      await fn(items[idx]!);
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  const failed = results.find(r => r.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
}

export type PersistOptions = { mergeCandles?: boolean; catalog?: boolean; skipCandles?: boolean;
  skipSnapshots?: boolean; skipSwaps?: boolean; deferClear?: boolean; liveWindow?: LiveStorageWindow;
  canonicalBlocks?: CanonicalRecord[];
  contractBlocks?: import("./contract-creation").ContractBlockObservation[];
  contractMetadata?: ReadonlyMap<string, import("./contract-creation").ContractMetadataEvidence>;
};

export async function persistEngine(
  engine: DiscoveryEngine,
  opts: PersistOptions = {},
): Promise<void> {
  assertDiscoveryFencePresent();
  const mode = derivedWrites(await discoveryStorage.tick());
  try {
    // Manual/history replay may supply bounded raw trades, never additive rollups/candles.
    await withDbRetry(() => protect(() => persistEngineOnce(engine, { ...opts, skipSwaps: opts.skipSwaps || !mode.swaps,
      skipCandles: true, skipSnapshots: opts.skipSnapshots === true })));
  } catch (error) {
    if (isStorageFullError(error)) { discoveryStorage.storageFull(); await discoveryStorage.tick(); }
    throw error;
  }
}

/** Markets/swaps first. Checkpoints last so a failed write never advances the cursor. */
async function persistEngineOnce(
  engine: DiscoveryEngine,
  opts: PersistOptions = {},
): Promise<void> {
  const store = engine.store as MemoryDiscoveryStore;
  const venues = [...store.dirtyVenues].map((id) => store.getVenue(id)).filter((v): v is NonNullable<typeof v> => Boolean(v));
  const assets = [...store.dirtyAssets].map((id) => store.getAsset(id)).filter((a): a is NonNullable<typeof a> => Boolean(a));
  const markets = [...store.dirtyMarkets].map((id) => store.getMarket(id)).filter((m): m is NonNullable<typeof m> => Boolean(m));
  const checkpoints = [...store.dirtyCheckpoints]
    .map((id) => store.getCheckpoint(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  for (const venue of venues) await persistVenue(venue);
  await mapPool(assets, 24, (asset) => persistAsset(asset));
  await mapPool(markets, 24, async (market) => {
    if (opts.catalog) await persistMarketCatalog(market);
    else await persistMarket(market);
  });
  const swaps = selectRawSwapsForPersist([...store.swaps.values()], new Date());
  if (swaps.length && !opts.skipSwaps) await persistSwaps(swaps);
  if (!opts.skipSnapshots && !opts.liveWindow) {
    await persistV2LiquiditySnapshots(writes(), [...store.snapshots]);
    await persistV3LiquiditySnapshots(writes(), [...store.snapshots]);
  }
  if (!opts.liveWindow) for (const cp of checkpoints) await persistCheckpoint(cp);
  if (!opts.deferClear) store.clearDirty();
}

/** Parent `MarketVenue` rows for markets about to be upserted, including rows that are not dirty. */
export function marketVenueParents(
  store: Pick<MemoryDiscoveryStore, "getVenue">,
  markets: readonly Pick<DiscoveryMarketRecord, "venueRowId" | "chainId">[],
): DiscoveryVenueRecord[] {
  const byId = new Map<string, DiscoveryVenueRecord>();
  for (const market of markets) {
    if (byId.has(market.venueRowId)) continue;
    const stored = store.getVenue(market.venueRowId);
    if (stored) {
      byId.set(stored.id, stored);
      continue;
    }
    const seeded = seedVenueRecords(market.chainId).find((row) => row.id === market.venueRowId);
    if (seeded) byId.set(seeded.id, seeded);
  }
  return [...byId.values()];
}

export async function persistVenue(row: DiscoveryVenueRecord) {
  assertInsideFencedWrite();
  await writes().marketVenue.upsert({
    where: { id: row.id },
    create: row,
    update: { name: row.name, protocol: row.protocol, factory: row.factory, version: row.version, enabled: row.enabled },
  });
}

export async function persistAsset(row: DiscoveryAssetRecord) {
  assertInsideFencedWrite();
  const existing = await writes().discoveredAsset.findUnique({ where: { id: row.id } });
  if (existing && existing.address === row.address && existing.name === row.name && existing.symbol === row.symbol &&
      existing.decimals === row.decimals && (existing.totalSupply?.toFixed() ?? null) === row.totalSupply &&
      existing.metadataStatus === row.metadataStatus && existing.metadataError === row.metadataError && existing.source === row.source) return;
  await writes().discoveredAsset.upsert({
    where: { id: row.id },
    create: {
      ...row,
      totalSupply: d(row.totalSupply, 78, 0),
    },
    update: {
      address: row.address,
      name: row.name,
      symbol: row.symbol,
      decimals: row.decimals,
      totalSupply: d(row.totalSupply, 78, 0),
      metadataStatus: row.metadataStatus,
      metadataError: row.metadataError,
      source: row.source,
    },
  });
}

export async function persistMarket(row: DiscoveryMarketRecord) {
  assertInsideFencedWrite();
  await writes().discoveredMarket.upsert({
    where: { id: row.id },
    create: decimalMarket(row),
    update: {
      status: row.status,
      classification: row.classification,
      sqrtPriceX96: row.sqrtPriceX96,
      tick: row.tick,
      liquidity: row.liquidity,
      priceQuote: d(row.priceQuote, 60, 30),
      priceUsd: d(row.priceUsd, 60, 30),
      liquidityUsd: d(row.liquidityUsd, 38, 6),
      tradeCount: row.tradeCount,
      buyCount: row.buyCount,
      sellCount: row.sellCount,
      lastSwapAt: row.lastSwapAt,
      lastSwapBlock: row.lastSwapBlock,
      feeTier: row.feeTier,
      hooks: row.hooks,
      tickSpacing: row.tickSpacing,
    },
  });
}

/** Current-state enrich. Does not clobber live trade counts. */
export async function persistMarketEnrich(row: DiscoveryMarketRecord) {
  await protect(() => writeMarketEnrich(row));
}

async function writeMarketEnrich(row: DiscoveryMarketRecord) {
  assertInsideFencedWrite();
  await writes().discoveredMarket.update({
    where: { id: row.id },
    data: {
      sqrtPriceX96: row.sqrtPriceX96,
      tick: row.tick,
      liquidity: row.liquidity,
      priceQuote: d(row.priceQuote, 60, 30),
      priceUsd: d(row.priceUsd, 60, 30),
      liquidityUsd: d(row.liquidityUsd, 38, 6),
    },
  });
}

/** Identity upsert for catalog discovery. Does not clobber live trade/price stats. */
export async function persistMarketCatalog(row: DiscoveryMarketRecord) {
  assertInsideFencedWrite();
  const existing = await writes().discoveredMarket.findUnique({ where: { id: row.id } });
  if (existing && existing.feeTier === row.feeTier && existing.hooks === row.hooks && existing.tickSpacing === row.tickSpacing &&
      existing.poolAddress === row.poolAddress && existing.classification === row.classification && existing.status === row.status) return;
  await writes().discoveredMarket.upsert({
    where: { id: row.id },
    create: decimalMarket(row),
    update: {
      feeTier: row.feeTier,
      hooks: row.hooks,
      tickSpacing: row.tickSpacing,
      poolAddress: row.poolAddress,
      classification: row.classification,
      status: row.status,
    },
  });
}

function swapCreateData(row: DiscoverySwapRecord) {
  return {
    ...row,
    amount0: requiredDecimal(row.amount0, 78, 0, "amount0"),
    amount1: requiredDecimal(row.amount1, 78, 0, "amount1"),
    baseAmount: requiredDecimal(row.baseAmount, 78, 0, "baseAmount"),
    quoteAmount: requiredDecimal(row.quoteAmount, 78, 0, "quoteAmount"),
    priceQuote: requiredDecimal(row.priceQuote, 60, 30, "priceQuote"),
    priceUsd: optionalDecimal(row.priceUsd, 60, 30, "priceUsd"),
  };
}

export async function persistSwap(row: DiscoverySwapRecord) {
  assertInsideFencedWrite();
  await writes().discoveredSwap.upsert({
    where: { id: row.id },
    create: swapCreateData(row),
    update: {},
  });
}

/** Swaps are write-once. Batch insert so live catch-up is not one Neon round-trip per log. */
export async function persistSwaps(rows: DiscoverySwapRecord[]) {
  assertInsideFencedWrite();
  const chunkSize = 500;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    await writes().discoveredSwap.createMany({
      data: chunk.map(swapCreateData),
      skipDuplicates: true,
    });
  }
}

async function persistCheckpointRow(row: DiscoveryCheckpoint) {
  await writes().discoveryIndexerState.upsert({
    where: { id: row.id },
    create: row,
    update: {
      lastBlock: row.lastBlock,
      safeBlock: row.safeBlock,
      startBlock: row.startBlock,
    },
  });
}

export async function persistCheckpoint(row: DiscoveryCheckpoint) {
  await protect(() => withDbRetry(() => persistCheckpointRow(row)));
}

/**
 * One fenced transaction for a verified historical replay window.
 * Durable V2 events and the event checkpoint commit together.
 * DiscoveredSwap retention and the metric cursor are not touched.
 */
export async function commitVerifiedReplayWindow(input: {
  checkpoint: DiscoveryCheckpoint;
  events: HistoricalV2EventDraft[];
  canonical: CanonicalRecord[];
  liquidityEvents?: HistoricalV2LiquidityDraft[];
  v4LiquidityEvents?: HistoricalV4LiquidityDraft[];
}): Promise<void> {
  assertDiscoveryFencePresent();
  const fence = currentWriterFence();
  if (!fence) throw new WriterFenceRequired("Historical replay requires a claimed writer fence.");
  await prisma.$transaction(async (tx) => {
    await guardWriterFence(tx, fence);
    if (input.canonical.length) {
      await persistCanonicalBlocks(tx, {
        chainId: input.checkpoint.chainId,
        venueId: input.checkpoint.venueId,
        blocks: input.canonical,
      });
    }
    await assertLiveProjectorAgrees(tx, input.checkpoint.chainId, input.canonical);
    if (input.events.length) await persistHistoricalV2Events(tx, input.events);
    if (input.liquidityEvents?.length) await persistHistoricalV2LiquidityEvents(tx, input.liquidityEvents);
    if (input.v4LiquidityEvents?.length) await persistHistoricalV4LiquidityEvents(tx, input.v4LiquidityEvents);
    await writeClient.run(tx, () => persistCheckpointRow(input.checkpoint));
    await guardWriterFence(tx, fence);
  });
}

/** Fork rows, derived historical metrics, and the event cursor move together. */
export async function commitHistoricalRewind(input: {
  checkpoint: DiscoveryCheckpoint;
  ancestorNumber: bigint;
  ancestorHash: string;
}): Promise<DiscoveryCheckpoint> {
  assertDiscoveryFencePresent();
  const fence = currentWriterFence();
  if (!fence) throw new WriterFenceRequired("Historical rewind requires a claimed writer fence.");
  const next = eventCursorForRewind(input.checkpoint, input.ancestorNumber);
  await prisma.$transaction(async (tx) => {
    await guardWriterFence(tx, fence);
    await invalidateHistoricalV2Fork(tx, {
      chainId: input.checkpoint.chainId,
      ancestorNumber: input.ancestorNumber,
      ancestorHash: input.ancestorHash,
    });
    await invalidateHistoricalLiquidityFork(tx, {
      chainId: input.checkpoint.chainId,
      ancestorNumber: input.ancestorNumber,
      ancestorHash: input.ancestorHash,
    });
    await tx.$executeRaw`
      DELETE FROM "CanonicalBlock"
      WHERE projector = ${`discovery:${input.checkpoint.chainId}:${input.checkpoint.venueId}`}
        AND "chainId" = ${input.checkpoint.chainId}
        AND number > ${input.ancestorNumber}`;
    await rewindHistoricalV2Metrics(tx, {
      chainId: input.checkpoint.chainId,
      ancestorNumber: input.ancestorNumber,
    });
    await writeClient.run(tx, () => persistCheckpointRow(next));
    await guardWriterFence(tx, fence);
  }, { timeout: 120_000, maxWait: 5_000 });
  return next;
}

/**
 * Persist markets/swaps first. Only then write the cursor.
 * Callers may prefetch the next RPC window while this runs; they must not ingest
 * or advance the checkpoint until this resolves.
 */
export async function persistEngineThenCheckpoint(
  engine: DiscoveryEngine, store: MemoryDiscoveryStore, next: DiscoveryCheckpoint,
  previous: DiscoveryCheckpoint | undefined, opts: PersistOptions = {},
): Promise<void> {
  try {
    if (opts.liveWindow) {
      assertDiscoveryFencePresent();
      const mode = await discoveryStorage.tick();
      const fence = currentWriterFence();
      const window = opts.liveWindow;
      await withDbRetry(() => prisma.$transaction(async (tx) => {
        await guardBoundWriterFence(tx);
        if (opts.contractBlocks) {
          if (!fence) {
            throw new WriterFenceRequired("Contract catalog writes require the discovery writer fence.");
          }
          await persistContractObservations(tx, fence, opts.contractBlocks, opts.contractMetadata);
        }
        await writeClient.run(tx, () => persistEngineOnce(engine, {
          ...opts,
          deferClear: true,
          skipSwaps: true,
          skipCandles: true,
          skipSnapshots: true,
        }));
        await applyLiveWindow(tx, store, next, window, mode, new Date(), opts.canonicalBlocks ?? []);
        await guardBoundWriterFence(tx);
      }, { timeout: 30_000, maxWait: 5000 }));
      store.upsertCheckpoint(next);
      store.clearDirty();
    } else {
      await persistEngine(engine, opts);
      await persistCheckpoint(next);
      store.upsertCheckpoint(next);
      store.clearDirty();
    }
  } catch (err) {
    if (previous) store.upsertCheckpoint(previous);
    else store.checkpoints.delete(next.id);
    if (isStorageFullError(err)) { discoveryStorage.storageFull(); await discoveryStorage.tick(); }
    throw err;
  }
}

export async function loadCheckpoint(chainId: number, venueId: string): Promise<DiscoveryCheckpoint | undefined> {
  return withDbRetry(async () => {
    const row = await writes().discoveryIndexerState.findUnique({ where: { id: checkpointId(chainId, venueId) } });
    if (!row) return undefined;
    return {
      id: row.id,
      chainId: row.chainId,
      venueId: row.venueId,
      lastBlock: row.lastBlock,
      safeBlock: row.safeBlock,
      startBlock: row.startBlock,
    };
  });
}

export async function hydrateStore(store: MemoryDiscoveryStore, chainId: number, opts: { swaps?: boolean } = {}) {
  await withDbRetry(() => hydrateStoreOnce(store, chainId, opts));
}

async function hydrateStoreOnce(store: MemoryDiscoveryStore, chainId: number, opts: { swaps?: boolean } = {}) {
  const venues = await writes().marketVenue.findMany({ where: { chainId } });
  for (const v of venues) {
    store.upsertVenue({
      id: v.id,
      venueId: v.venueId,
      name: v.name,
      protocol: v.protocol,
      chainId: v.chainId,
      factory: v.factory,
      version: v.version,
      enabled: v.enabled,
    });
  }
  const assets = await writes().discoveredAsset.findMany({ where: { chainId } });
  for (const a of assets) {
    store.upsertAsset({
      id: a.id,
      chainId: a.chainId,
      address: a.address,
      normalizedAddress: a.normalizedAddress,
      name: a.name,
      symbol: a.symbol,
      decimals: a.decimals,
      totalSupply: a.totalSupply?.toFixed() ?? null,
      firstSeenBlock: a.firstSeenBlock,
      firstSeenAt: a.firstSeenAt,
      source: a.source,
      metadataStatus: a.metadataStatus as DiscoveryAssetRecord["metadataStatus"],
      metadataError: a.metadataError,
    });
  }
  const markets = await writes().discoveredMarket.findMany({ where: { chainId } });
  for (const m of markets) {
    store.upsertMarket({
      id: m.id,
      chainId: m.chainId,
      marketKey: m.marketKey,
      venueRowId: m.venueRowId,
      venueId: m.venueId,
      poolId: m.poolId,
      poolAddress: m.poolAddress,
      baseAssetId: m.baseAssetId,
      quoteAssetId: m.quoteAssetId,
      currency0: m.currency0,
      currency1: m.currency1,
      feeTier: m.feeTier,
      hooks: m.hooks,
      tickSpacing: m.tickSpacing,
      createdBlock: m.createdBlock,
      createdAt: m.createdAt,
      discoveredAt: m.discoveredAt,
      status: m.status as DiscoveryMarketRecord["status"],
      classification: m.classification as DiscoveryMarketRecord["classification"],
      sqrtPriceX96: m.sqrtPriceX96,
      tick: m.tick,
      liquidity: m.liquidity,
      priceQuote: m.priceQuote?.toFixed() ?? null,
      priceUsd: m.priceUsd?.toFixed() ?? null,
      liquidityUsd: m.liquidityUsd?.toFixed() ?? null,
      tradeCount: m.tradeCount,
      buyCount: m.buyCount,
      sellCount: m.sellCount,
      lastSwapAt: m.lastSwapAt,
      lastSwapBlock: m.lastSwapBlock,
      createdTxHash: m.createdTxHash,
      createdLogIndex: m.createdLogIndex,
    });
  }
  if (opts.swaps === false) {
    store.clearDirty();
    return;
  }
  const swaps = await writes().discoveredSwap.findMany({
    where: { market: { chainId } },
    take: 20_000,
    orderBy: { timestamp: "desc" },
  });
  for (const s of swaps) {
    store.insertSwap({
      id: s.id,
      marketId: s.marketId,
      txHash: s.txHash,
      logIndex: s.logIndex,
      blockNumber: s.blockNumber,
      timestamp: s.timestamp,
      trader: s.trader,
      sender: s.sender,
      amount0: s.amount0.toFixed(),
      amount1: s.amount1.toFixed(),
      baseAmount: s.baseAmount.toFixed(),
      quoteAmount: s.quoteAmount.toFixed(),
      priceQuote: s.priceQuote.toFixed(),
      priceUsd: s.priceUsd?.toFixed() ?? null,
      side: s.side as DiscoverySwapRecord["side"],
      sqrtPriceX96: s.sqrtPriceX96,
      liquidity: s.liquidity,
    });
  }
  store.clearDirty();
}

function decimalMarket(row: DiscoveryMarketRecord) {
  return {
    ...row,
    priceQuote: d(row.priceQuote, 60, 30),
    priceUsd: d(row.priceUsd, 60, 30),
    liquidityUsd: d(row.liquidityUsd, 38, 6),
  };
}
