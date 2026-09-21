import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { fitSqlDecimal } from "@/lib/decimal-plain";
import { withDbRetry } from "./db-retry";
import type { DiscoveryEngine, MemoryDiscoveryStore } from "./engine";
import { checkpointId } from "./identity";
import type {
  DiscoveryAssetRecord,
  DiscoveryCandleRecord,
  DiscoveryCheckpoint,
  DiscoveryMarketRecord,
  DiscoverySwapRecord,
  DiscoveryVenueRecord,
  LiquiditySnapshotRecord,
} from "./types";

function d(value: string | null | undefined, precision = 60, scale = 30): Prisma.Decimal | null {
  const fitted = fitSqlDecimal(value, precision, scale);
  if (fitted == null) return null;
  return new Prisma.Decimal(fitted);
}

function req(value: string, precision = 78, scale = 0): Prisma.Decimal {
  return new Prisma.Decimal(fitSqlDecimal(value, precision, scale) ?? "0");
}

function isNumericOverflow(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /numeric field overflow|P2020/i.test(message);
}

async function persistIgnoringOverflow(label: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    if (!isNumericOverflow(err)) throw err;
    console.warn(`[discovery] skip overflow ${label}`);
  }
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
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
}

export async function persistEngine(
  engine: DiscoveryEngine,
  opts: { mergeCandles?: boolean; catalog?: boolean; skipCandles?: boolean; skipSnapshots?: boolean; skipSwaps?: boolean } = {},
): Promise<void> {
  await withDbRetry(() => persistEngineOnce(engine, opts));
}

/** Markets/swaps first. Checkpoints last so a failed write never advances the cursor. */
async function persistEngineOnce(
  engine: DiscoveryEngine,
  opts: { mergeCandles?: boolean; catalog?: boolean; skipCandles?: boolean; skipSnapshots?: boolean; skipSwaps?: boolean } = {},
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
    try {
      if (opts.catalog) await persistMarketCatalog(market);
      else await persistMarket(market);
    } catch (err) {
      if (!isNumericOverflow(err)) throw err;
      console.warn(`[discovery] skip overflow market=${market.id}`);
    }
  });
  const swaps = [...store.swaps.values()];
  if (swaps.length && !opts.skipSwaps) await persistSwaps(swaps);
  if (!opts.catalog && !opts.skipSnapshots) {
    await mapPool(store.snapshots, 8, (snap) =>
      persistIgnoringOverflow(`snapshot=${snap.marketId}:${snap.blockNumber}`, () => persistSnapshot(snap)),
    );
  }
  if (!opts.skipCandles) {
    const candles = [...store.candles.values()];
    await mapPool(candles, 20, (candle) =>
      persistIgnoringOverflow(`candle=${candle.marketId}:${candle.interval}:${candle.openTime.toISOString()}`, () =>
        persistCandle(candle, { merge: opts.mergeCandles }),
      ),
    );
  }
  for (const cp of checkpoints) await persistCheckpointRow(cp);
  store.clearDirty();
}

export async function persistVenue(row: DiscoveryVenueRecord) {
  await prisma.marketVenue.upsert({
    where: { id: row.id },
    create: row,
    update: { name: row.name, protocol: row.protocol, factory: row.factory, version: row.version, enabled: row.enabled },
  });
}

export async function persistAsset(row: DiscoveryAssetRecord) {
  await prisma.discoveredAsset.upsert({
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
  await prisma.discoveredMarket.upsert({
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
  await prisma.discoveredMarket.update({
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
  await prisma.discoveredMarket.upsert({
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
    amount0: req(row.amount0, 78, 0),
    amount1: req(row.amount1, 78, 0),
    baseAmount: req(row.baseAmount, 78, 0),
    quoteAmount: req(row.quoteAmount, 78, 0),
    priceQuote: req(row.priceQuote, 60, 30),
    priceUsd: d(row.priceUsd, 60, 30),
  };
}

export async function persistSwap(row: DiscoverySwapRecord) {
  await prisma.discoveredSwap.upsert({
    where: { id: row.id },
    create: swapCreateData(row),
    update: {},
  });
}

/** Swaps are write-once. Batch insert so live catch-up is not one Neon round-trip per log. */
export async function persistSwaps(rows: DiscoverySwapRecord[]) {
  const chunkSize = 500;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    try {
      await prisma.discoveredSwap.createMany({
        data: chunk.map(swapCreateData),
        skipDuplicates: true,
      });
    } catch (err) {
      if (!isNumericOverflow(err)) throw err;
      for (const row of chunk) await persistIgnoringOverflow(`swap=${row.id}`, () => persistSwap(row));
    }
  }
}

export async function persistSnapshot(row: LiquiditySnapshotRecord) {
  await prisma.liquiditySnapshot.upsert({
    where: {
      marketId_blockNumber_source: {
        marketId: row.marketId,
        blockNumber: row.blockNumber,
        source: row.source,
      },
    },
    create: {
      marketId: row.marketId,
      blockNumber: row.blockNumber,
      timestamp: row.timestamp,
      liquidity: row.liquidity,
      reserveBase: d(row.reserveBase, 78, 0),
      reserveQuote: d(row.reserveQuote, 78, 0),
      token0Amount: d(row.token0Amount, 78, 0),
      token1Amount: d(row.token1Amount, 78, 0),
      liquidityUsd: d(row.liquidityUsd, 38, 6),
      sqrtPriceX96: row.sqrtPriceX96,
      source: row.source,
    },
    update: {
      liquidity: row.liquidity,
      reserveBase: d(row.reserveBase, 78, 0),
      reserveQuote: d(row.reserveQuote, 78, 0),
      token0Amount: d(row.token0Amount, 78, 0),
      token1Amount: d(row.token1Amount, 78, 0),
      liquidityUsd: d(row.liquidityUsd, 38, 6),
      sqrtPriceX96: row.sqrtPriceX96,
    },
  });
}

export async function persistCandle(row: DiscoveryCandleRecord, opts: { merge?: boolean } = {}) {
  if (opts.merge) {
    await persistCandleMerged(row);
    return;
  }
  await prisma.discoveredCandle.upsert({
    where: {
      marketId_interval_openTime: {
        marketId: row.marketId,
        interval: row.interval,
        openTime: row.openTime,
      },
    },
    create: {
      ...row,
      open: req(row.open, 60, 30),
      high: req(row.high, 60, 30),
      low: req(row.low, 60, 30),
      close: req(row.close, 60, 30),
      openUsd: d(row.openUsd, 60, 30),
      highUsd: d(row.highUsd, 60, 30),
      lowUsd: d(row.lowUsd, 60, 30),
      closeUsd: d(row.closeUsd, 60, 30),
      volumeBase: req(row.volumeBase, 78, 18),
      volumeQuote: req(row.volumeQuote, 78, 18),
      volumeUsd: d(row.volumeUsd, 38, 6),
    },
    update: {
      open: req(row.open, 60, 30),
      high: req(row.high, 60, 30),
      low: req(row.low, 60, 30),
      close: req(row.close, 60, 30),
      openUsd: d(row.openUsd, 60, 30),
      highUsd: d(row.highUsd, 60, 30),
      lowUsd: d(row.lowUsd, 60, 30),
      closeUsd: d(row.closeUsd, 60, 30),
      volumeBase: req(row.volumeBase, 78, 18),
      volumeQuote: req(row.volumeQuote, 78, 18),
      volumeUsd: d(row.volumeUsd, 38, 6),
      txCount: row.txCount,
      buyCount: row.buyCount,
      sellCount: row.sellCount,
    },
  });
}

async function persistCandleMerged(row: DiscoveryCandleRecord) {
  const existing = await prisma.discoveredCandle.findUnique({
    where: {
      marketId_interval_openTime: {
        marketId: row.marketId,
        interval: row.interval,
        openTime: row.openTime,
      },
    },
  });
  if (!existing) {
    await persistCandle(row);
    return;
  }
  const high = cmpDec(existing.high.toFixed(), row.high) >= 0 ? existing.high : req(row.high, 60, 30);
  const low = cmpDec(existing.low.toFixed(), row.low) <= 0 ? existing.low : req(row.low, 60, 30);
  const highUsd = maxUsd(existing.highUsd?.toFixed() ?? null, row.highUsd);
  const lowUsd = minUsd(existing.lowUsd?.toFixed() ?? null, row.lowUsd);
  await prisma.discoveredCandle.update({
    where: {
      marketId_interval_openTime: {
        marketId: row.marketId,
        interval: row.interval,
        openTime: row.openTime,
      },
    },
    data: {
      high,
      low,
      close: req(row.close, 60, 30),
      closeUsd: d(row.closeUsd, 60, 30),
      highUsd: highUsd == null ? undefined : req(highUsd, 60, 30),
      lowUsd: lowUsd == null ? undefined : req(lowUsd, 60, 30),
      volumeBase: existing.volumeBase.add(req(row.volumeBase, 78, 18)),
      volumeQuote: existing.volumeQuote.add(req(row.volumeQuote, 78, 18)),
      volumeUsd:
        existing.volumeUsd != null || row.volumeUsd != null
          ? (existing.volumeUsd ?? new Prisma.Decimal(0)).add(req(row.volumeUsd ?? "0"))
          : undefined,
      txCount: existing.txCount + row.txCount,
      buyCount: existing.buyCount + row.buyCount,
      sellCount: existing.sellCount + row.sellCount,
    },
  });
}

function cmpDec(a: string, b: string): number {
  try {
    return new Prisma.Decimal(a).comparedTo(new Prisma.Decimal(b));
  } catch {
    return 0;
  }
}

function maxUsd(a: string | null, b: string | null): string | null {
  if (a == null) return b;
  if (b == null) return a;
  return cmpDec(a, b) >= 0 ? a : b;
}

function minUsd(a: string | null, b: string | null): string | null {
  if (a == null) return b;
  if (b == null) return a;
  return cmpDec(a, b) <= 0 ? a : b;
}

async function persistCheckpointRow(row: DiscoveryCheckpoint) {
  await prisma.discoveryIndexerState.upsert({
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
  await withDbRetry(() => persistCheckpointRow(row));
}

/**
 * Persist markets/swaps first. Only then write the cursor.
 * Callers may prefetch the next RPC window while this runs; they must not ingest
 * or advance the checkpoint until this resolves.
 */
export async function persistEngineThenCheckpoint(
  engine: DiscoveryEngine,
  store: MemoryDiscoveryStore,
  next: DiscoveryCheckpoint,
  previous: DiscoveryCheckpoint | undefined,
  opts: { mergeCandles?: boolean; catalog?: boolean; skipCandles?: boolean; skipSnapshots?: boolean; skipSwaps?: boolean } = {},
): Promise<void> {
  try {
    await persistEngine(engine, opts);
    store.upsertCheckpoint(next);
    await persistCheckpoint(next);
  } catch (err) {
    if (previous) store.upsertCheckpoint(previous);
    throw err;
  }
}

export async function loadCheckpoint(chainId: number, venueId: string): Promise<DiscoveryCheckpoint | undefined> {
  return withDbRetry(async () => {
    const row = await prisma.discoveryIndexerState.findUnique({ where: { id: checkpointId(chainId, venueId) } });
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
  const venues = await prisma.marketVenue.findMany({ where: { chainId } });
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
  const assets = await prisma.discoveredAsset.findMany({ where: { chainId } });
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
  const markets = await prisma.discoveredMarket.findMany({ where: { chainId } });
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
  const swaps = await prisma.discoveredSwap.findMany({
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
