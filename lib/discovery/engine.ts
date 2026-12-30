import type { HistoricalV2LiquidityDraft } from "./v2";
import { absInt, mapSwapDeltas } from "@/lib/indexer/v4-swap";
import { CHART_INTERVALS } from "@/lib/chart/config";
import {
  CLASSIFICATION,
  MARKET_STATUS,
  METADATA_STATUS,
  NATIVE_ETH_ADDRESS,
  ROBINHOOD_V2_VENUE,
  ROBINHOOD_V3_FACTORY_DOCUMENTED,
  ROBINHOOD_V4_VENUE,
  SWAP_SIDE,
  USDG_ADDRESS,
  WETH_ADDRESS,
} from "./constants";
import { applySwapToCandle, discoveryIntervals } from "./candles";
import { assetId, checksumOrRaw, classificationForVenue, marketKey, swapId, venueRowId } from "./identity";
import { decideBaseQuote, isNativeAsset, normalizeDiscoveryAddress } from "./identity";
import { resolveTokenMetadata } from "./metadata";
import { v2ReserveLiquidityUsd, v2SyncSnapshotSource } from "./liquidity-evidence";
import {
  canonicalQuoteUsd,
  humanAmount,
  quotePerBaseFromAmounts,
  quotePerBaseFromSqrt,
  usdFromQuotePrice,
} from "./pricing";
import type {
  DiscoveryAssetRecord,
  DiscoveryCandleRecord,
  DiscoveryCheckpoint,
  DiscoveryLogContext,
  DiscoveryMarketRecord,
  DiscoverySwapRecord,
  DiscoveryVenueRecord,
  LiquiditySnapshotRecord,
  ResolvedTokenMetadata,
  TokenMetadataInput,
  V2BurnDecoded,
  V2MintDecoded,
  V2PairCreatedDecoded,
  V2SwapDecoded,
  V2SyncDecoded,
  V3LiquidityDecoded,
  V3PoolCreatedDecoded,
  V3SwapDecoded,
  V4InitializeEvent,
  V4ModifyLiquidityDecoded,
  V4SwapDecoded,
} from "./types";

export type MetadataResolver = (address: string) => Promise<TokenMetadataInput | ResolvedTokenMetadata>;

export interface DiscoveryStore {
  getVenue(id: string): DiscoveryVenueRecord | undefined;
  listVenues(): DiscoveryVenueRecord[];
  upsertVenue(row: DiscoveryVenueRecord): void;
  getAsset(id: string): DiscoveryAssetRecord | undefined;
  listAssets(): DiscoveryAssetRecord[];
  upsertAsset(row: DiscoveryAssetRecord): DiscoveryAssetRecord;
  getMarket(id: string): DiscoveryMarketRecord | undefined;
  getMarketByPool(chainId: number, venueId: string, poolId: string): DiscoveryMarketRecord | undefined;
  listMarkets(): DiscoveryMarketRecord[];
  upsertMarket(row: DiscoveryMarketRecord): DiscoveryMarketRecord;
  getSwap(id: string): DiscoverySwapRecord | undefined;
  insertSwap(row: DiscoverySwapRecord): boolean;
  listSwaps(marketId: string): DiscoverySwapRecord[];
  upsertSnapshot(row: LiquiditySnapshotRecord): void;
  listSnapshots(marketId: string): LiquiditySnapshotRecord[];
  getCandle(marketId: string, interval: string, openTime: Date): DiscoveryCandleRecord | undefined;
  upsertCandle(row: DiscoveryCandleRecord): void;
  listCandles(marketId: string, interval: string): DiscoveryCandleRecord[];
  getCheckpoint(id: string): DiscoveryCheckpoint | undefined;
  upsertCheckpoint(row: DiscoveryCheckpoint): void;
}

export type EngineStats = {
  assetsCreated: number;
  marketsCreated: number;
  swapsInserted: number;
  swapsDuplicate: number;
  swapsUnknownPool: number;
  snapshots: number;
  metadataFailures: number;
  skippedMalformedLogs: number;
};

const NATIVE_META: ResolvedTokenMetadata = {
  name: "Ether",
  symbol: "ETH",
  decimals: 18,
  totalSupply: null,
  status: METADATA_STATUS.RESOLVED,
  error: null,
};

function isResolvedMeta(value: TokenMetadataInput | ResolvedTokenMetadata): value is ResolvedTokenMetadata {
  return typeof value === "object" && value != null && "status" in value && "name" in value && "symbol" in value;
}

export class MemoryDiscoveryStore implements DiscoveryStore {
  venues = new Map<string, DiscoveryVenueRecord>();
  assets = new Map<string, DiscoveryAssetRecord>();
  markets = new Map<string, DiscoveryMarketRecord>();
  swaps = new Map<string, DiscoverySwapRecord>();
  snapshots: LiquiditySnapshotRecord[] = [];
  v4LiquidityEvents: Array<{
    chainId: number;
    poolId: string;
    blockNumber: bigint;
    blockHash: string;
    txHash: string;
    logIndex: number;
    timestamp: Date;
    sender: string;
    tickLower: number;
    tickUpper: number;
    liquidityDelta: string;
    salt: string;
  }> = [];

  v2LiquidityEvents: HistoricalV2LiquidityDraft[] = [];

  candles = new Map<string, DiscoveryCandleRecord>();
  checkpoints = new Map<string, DiscoveryCheckpoint>();
  dirtyVenues = new Set<string>();
  dirtyAssets = new Set<string>();
  dirtyMarkets = new Set<string>();
  dirtyCheckpoints = new Set<string>();

  getVenue(id: string) {
    return this.venues.get(id);
  }
  listVenues() {
    return [...this.venues.values()];
  }
  upsertVenue(row: DiscoveryVenueRecord) {
    this.venues.set(row.id, row);
    this.dirtyVenues.add(row.id);
  }
  getAsset(id: string) {
    return this.assets.get(id);
  }
  listAssets() {
    return [...this.assets.values()];
  }
  upsertAsset(row: DiscoveryAssetRecord) {
    const prev = this.assets.get(row.id);
    const next = prev ? { ...prev, ...row, firstSeenBlock: prev.firstSeenBlock, firstSeenAt: prev.firstSeenAt } : row;
    this.assets.set(next.id, next);
    this.dirtyAssets.add(next.id);
    return next;
  }
  getMarket(id: string) {
    return this.markets.get(id);
  }
  getMarketByPool(chainId: number, venueId: string, poolId: string) {
    return this.markets.get(marketKey(chainId, venueId, poolId));
  }
  listMarkets() {
    return [...this.markets.values()];
  }
  upsertMarket(row: DiscoveryMarketRecord) {
    const prev = this.markets.get(row.id);
    const next = prev ? { ...prev, ...row } : row;
    this.markets.set(next.id, next);
    this.dirtyMarkets.add(next.id);
    return next;
  }
  getSwap(id: string) {
    return this.swaps.get(id);
  }
  insertSwap(row: DiscoverySwapRecord) {
    if (this.swaps.has(row.id)) return false;
    this.swaps.set(row.id, row);
    return true;
  }
  listSwaps(marketId: string) {
    return [...this.swaps.values()].filter((s) => s.marketId === marketId).sort((a, b) => {
      if (a.blockNumber !== b.blockNumber) return a.blockNumber < b.blockNumber ? -1 : 1;
      return a.logIndex - b.logIndex;
    });
  }
  upsertSnapshot(row: LiquiditySnapshotRecord) {
    const idx = this.snapshots.findIndex(
      (s) => s.marketId === row.marketId && s.blockNumber === row.blockNumber && s.source === row.source,
    );
    if (idx >= 0) this.snapshots[idx] = { ...this.snapshots[idx], ...row };
    else this.snapshots.push(row);
  }
  listSnapshots(marketId: string) {
    return this.snapshots.filter((s) => s.marketId === marketId);
  }
  candleKey(marketId: string, interval: string, openTime: Date) {
    return `${marketId}:${interval}:${openTime.toISOString()}`;
  }
  getCandle(marketId: string, interval: string, openTime: Date) {
    return this.candles.get(this.candleKey(marketId, interval, openTime));
  }
  upsertCandle(row: DiscoveryCandleRecord) {
    this.candles.set(this.candleKey(row.marketId, row.interval, row.openTime), { ...row });
  }
  listCandles(marketId: string, interval: string) {
    return [...this.candles.values()]
      .filter((c) => c.marketId === marketId && c.interval === interval)
      .sort((a, b) => a.openTime.getTime() - b.openTime.getTime());
  }
  getCheckpoint(id: string) {
    return this.checkpoints.get(id);
  }
  upsertCheckpoint(row: DiscoveryCheckpoint) {
    this.checkpoints.set(row.id, row);
    this.dirtyCheckpoints.add(row.id);
  }
  /** Drop in-memory swaps/candles/snapshots after a persisted historical batch. */
  clearVolatile() {
    this.swaps.clear();
    this.snapshots = [];
    this.candles.clear();
    this.v2LiquidityEvents = [];
    this.v4LiquidityEvents = [];
  }
  clearDirty() {
    this.dirtyVenues.clear();
    this.dirtyAssets.clear();
    this.dirtyMarkets.clear();
    this.dirtyCheckpoints.clear();
  }
}

/** Isolated in-memory replica so V4 and V2 can persist concurrently without sharing dirty sets. */
export function cloneHydratedStore(source: MemoryDiscoveryStore): MemoryDiscoveryStore {
  const dest = new MemoryDiscoveryStore();
  for (const row of source.listVenues()) dest.upsertVenue({ ...row });
  for (const row of source.listAssets()) dest.upsertAsset({ ...row });
  for (const row of source.listMarkets()) dest.upsertMarket({ ...row });
  for (const row of source.checkpoints.values()) dest.checkpoints.set(row.id, { ...row });
  dest.clearDirty();
  return dest;
}

export class DiscoveryEngine {
  stats: EngineStats = {
    assetsCreated: 0,
    marketsCreated: 0,
    swapsInserted: 0,
    swapsDuplicate: 0,
    swapsUnknownPool: 0,
    snapshots: 0,
    metadataFailures: 0,
    skippedMalformedLogs: 0,
  };

  constructor(
    readonly store: DiscoveryStore,
    private readonly resolveMeta: MetadataResolver,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async ensureAsset(input: {
    chainId: number;
    address: string;
    block: bigint;
    timestamp: Date;
    source: string;
  }): Promise<DiscoveryAssetRecord> {
    if (input.address == null || input.address === "") {
      this.stats.skippedMalformedLogs += 1;
      throw new Error("invalid discovery asset address");
    }
    const native = isNativeAsset(input.address);
    const normalized = native ? NATIVE_ETH_ADDRESS.toLowerCase() : normalizeDiscoveryAddress(input.address);
    if (!normalized) {
      this.stats.skippedMalformedLogs += 1;
      throw new Error("malformed discovery asset address");
    }
    const id = assetId(input.chainId, normalized);
    const existing = this.store.getAsset(id);
    if (existing && (native || existing.metadataStatus !== METADATA_STATUS.FAILED)) {
      return existing;
    }
    let meta: ResolvedTokenMetadata;
    if (native) meta = NATIVE_META;
    else {
      try {
        const raw = await this.resolveMeta(normalized);
        meta = isResolvedMeta(raw) ? raw : resolveTokenMetadata(raw);
      } catch (err) {
        this.stats.metadataFailures += 1;
        meta = {
          name: existing?.name ?? null,
          symbol: existing?.symbol ?? null,
          decimals: existing?.decimals ?? null,
          totalSupply: existing?.totalSupply ?? null,
          status: METADATA_STATUS.FAILED,
          error: err instanceof Error ? err.message.slice(0, 180) : "metadata_failed",
        };
      }
    }
    if (meta.status === METADATA_STATUS.FAILED || meta.status === METADATA_STATUS.UNSAFE) {
      this.stats.metadataFailures += 1;
    }
    if (!existing) this.stats.assetsCreated += 1;
    return this.store.upsertAsset({
      id,
      chainId: input.chainId,
      address: native ? NATIVE_ETH_ADDRESS : checksumOrRaw(normalized),
      normalizedAddress: normalized,
      name: meta.name ?? existing?.name ?? null,
      symbol: meta.symbol ?? existing?.symbol ?? null,
      decimals: meta.decimals ?? existing?.decimals ?? null,
      totalSupply: meta.totalSupply ?? existing?.totalSupply ?? null,
      firstSeenBlock: existing?.firstSeenBlock ?? input.block,
      firstSeenAt: existing?.firstSeenAt ?? input.timestamp,
      source: existing?.source ?? input.source,
      metadataStatus: meta.status,
      metadataError: meta.error,
    });
  }

  ethUsdPrice(): string | null {
    const usdg = USDG_ADDRESS_LOWER();
    const weth = WETH_ADDRESS_LOWER();
    const native = NATIVE_ETH_ADDRESS.toLowerCase();
    for (const market of this.store.listMarkets()) {
      const base = this.store.getAsset(market.baseAssetId);
      const quote = this.store.getAsset(market.quoteAssetId);
      if (!base || !quote || !market.priceQuote) continue;
      const b = base.normalizedAddress;
      const q = quote.normalizedAddress;
      const ethBase = b === weth || b === native;
      const usdQuote = q === usdg;
      if (ethBase && usdQuote) return market.priceQuote;
    }
    return null;
  }

  async ingestV4Initialize(
    chainId: number,
    event: V4InitializeEvent,
    ctx: DiscoveryLogContext & { txHash: string; logIndex: number; blockNumber: bigint },
  ): Promise<DiscoveryMarketRecord> {
    this.ensureVenue(chainId, "uniswap-v4", "Uniswap V4", "UNISWAP_V4", "4", ROBINHOOD_V4_VENUE.factory);
    const [asset0, asset1] = await Promise.all([
      this.ensureAsset({ chainId, address: event.currency0, block: ctx.blockNumber, timestamp: ctx.timestamp, source: "uniswap-v4-initialize" }),
      this.ensureAsset({ chainId, address: event.currency1, block: ctx.blockNumber, timestamp: ctx.timestamp, source: "uniswap-v4-initialize" }),
    ]);
    const decision = decideBaseQuote(event.currency0, event.currency1);
    const base = decision.baseIsCurrency0 ? asset0 : asset1;
    const quote = decision.baseIsCurrency0 ? asset1 : asset0;
    const key = marketKey(chainId, "uniswap-v4", event.poolId);
    const existing = this.store.getMarket(key);
    const priceQuote = priceFromSqrt(event.sqrtPriceX96, asset0, asset1, decision.baseIsCurrency0);
    const priceUsd = usdFromQuotePrice(priceQuote, canonicalQuoteUsd(quote.normalizedAddress, this.ethUsdPrice()));
    if (!existing) this.stats.marketsCreated += 1;
    const row: DiscoveryMarketRecord = {
      id: key,
      chainId,
      marketKey: key,
      venueRowId: venueRowId(chainId, "uniswap-v4"),
      venueId: "uniswap-v4",
      poolId: event.poolId.toLowerCase(),
      poolAddress: null,
      baseAssetId: base.id,
      quoteAssetId: quote.id,
      currency0: asset0.normalizedAddress,
      currency1: asset1.normalizedAddress,
      feeTier: event.fee,
      hooks: event.hooks.toLowerCase(),
      tickSpacing: event.tickSpacing,
      createdBlock: existing?.createdBlock ?? ctx.blockNumber,
      createdAt: existing?.createdAt ?? ctx.timestamp,
      discoveredAt: existing?.discoveredAt ?? this.now(),
      status: MARKET_STATUS.ACTIVE,
      classification: CLASSIFICATION.UNISWAP_V4,
      sqrtPriceX96: event.sqrtPriceX96.toString(),
      tick: event.tick,
      liquidity: existing?.liquidity ?? "0",
      priceQuote: priceQuote ?? existing?.priceQuote ?? null,
      priceUsd: priceUsd ?? existing?.priceUsd ?? null,
      liquidityUsd: existing?.liquidityUsd ?? null,
      tradeCount: existing?.tradeCount ?? 0,
      buyCount: existing?.buyCount ?? 0,
      sellCount: existing?.sellCount ?? 0,
      lastSwapAt: existing?.lastSwapAt ?? null,
      lastSwapBlock: existing?.lastSwapBlock ?? null,
      createdTxHash: existing?.createdTxHash ?? ctx.txHash.toLowerCase(),
      createdLogIndex: existing?.createdLogIndex ?? ctx.logIndex,
    };
    return this.store.upsertMarket(row);
  }

  async ingestV4Swap(
    chainId: number,
    event: V4SwapDecoded,
    ctx: DiscoveryLogContext & { txHash: string; logIndex: number; blockNumber: bigint },
  ): Promise<DiscoverySwapRecord | null> {
    const market = this.store.getMarketByPool(chainId, "uniswap-v4", event.poolId);
    if (!market) {
      this.stats.swapsUnknownPool += 1;
      return null;
    }
    return this.recordSwap({
      market,
      amount0: event.amount0,
      amount1: event.amount1,
      sqrtPriceX96: event.sqrtPriceX96,
      liquidity: event.liquidity,
      tick: event.tick,
      sender: event.sender,
      trader: ctx.txFrom ?? null,
      txHash: ctx.txHash,
      logIndex: ctx.logIndex,
      blockNumber: ctx.blockNumber,
      timestamp: ctx.timestamp,
    });
  }

  ingestV4Liquidity(
    chainId: number,
    event: V4ModifyLiquidityDecoded,
    ctx: DiscoveryLogContext & { blockNumber: bigint; blockHash?: string; txHash?: string; logIndex?: number },
  ): void {
    const market = this.store.getMarketByPool(chainId, "uniswap-v4", event.poolId);
    if (!market) return;
    this.stats.snapshots += 1;
    // Snapshot persistence still drops this source. Durable history is HistoricalV4LiquidityEvent.
    if (
      ctx.blockHash &&
      ctx.txHash &&
      ctx.logIndex != null &&
      "v4LiquidityEvents" in this.store &&
      Array.isArray((this.store as MemoryDiscoveryStore).v4LiquidityEvents)
    ) {
      (this.store as MemoryDiscoveryStore).v4LiquidityEvents.push({
        chainId,
        poolId: event.poolId.toLowerCase(),
        blockNumber: ctx.blockNumber,
        blockHash: ctx.blockHash.toLowerCase(),
        txHash: ctx.txHash.toLowerCase(),
        logIndex: ctx.logIndex,
        timestamp: ctx.timestamp,
        sender: event.sender.toLowerCase(),
        tickLower: event.tickLower,
        tickUpper: event.tickUpper,
        liquidityDelta: event.liquidityDelta.toString(),
        salt: event.salt.toLowerCase(),
      });
    }
    this.store.upsertSnapshot({
      marketId: market.id,
      blockNumber: ctx.blockNumber,
      timestamp: ctx.timestamp,
      liquidity: event.liquidityDelta.toString(),
      reserveBase: null,
      reserveQuote: null,
      token0Amount: null,
      token1Amount: null,
      liquidityUsd: null,
      sqrtPriceX96: market.sqrtPriceX96,
      source: "v4-modify-liquidity",
    });
  }

  async ingestV2PairCreated(
    chainId: number,
    event: V2PairCreatedDecoded,
    ctx: DiscoveryLogContext & { txHash: string; logIndex: number; blockNumber: bigint },
  ): Promise<DiscoveryMarketRecord> {
    this.ensureVenue(chainId, "uniswap-v2", "Uniswap V2", "UNISWAP_V2", "2", ROBINHOOD_V2_VENUE.factory);
    const [asset0, asset1] = await Promise.all([
      this.ensureAsset({ chainId, address: event.token0, block: ctx.blockNumber, timestamp: ctx.timestamp, source: "uniswap-v2-pair-created" }),
      this.ensureAsset({ chainId, address: event.token1, block: ctx.blockNumber, timestamp: ctx.timestamp, source: "uniswap-v2-pair-created" }),
    ]);
    const decision = decideBaseQuote(event.token0, event.token1);
    const base = decision.baseIsCurrency0 ? asset0 : asset1;
    const quote = decision.baseIsCurrency0 ? asset1 : asset0;
    const pool = event.pair.toLowerCase();
    const key = marketKey(chainId, "uniswap-v2", pool);
    const existing = this.store.getMarket(key);
    if (!existing) this.stats.marketsCreated += 1;
    return this.store.upsertMarket({
      id: key,
      chainId,
      marketKey: key,
      venueRowId: venueRowId(chainId, "uniswap-v2"),
      venueId: "uniswap-v2",
      poolId: pool,
      poolAddress: checksumOrRaw(pool),
      baseAssetId: base.id,
      quoteAssetId: quote.id,
      currency0: asset0.normalizedAddress,
      currency1: asset1.normalizedAddress,
      feeTier: 30,
      hooks: null,
      tickSpacing: null,
      createdBlock: existing?.createdBlock ?? ctx.blockNumber,
      createdAt: existing?.createdAt ?? ctx.timestamp,
      discoveredAt: existing?.discoveredAt ?? this.now(),
      status: MARKET_STATUS.ACTIVE,
      classification: CLASSIFICATION.OTHER_SUPPORTED_DEX,
      sqrtPriceX96: existing?.sqrtPriceX96 ?? null,
      tick: existing?.tick ?? null,
      liquidity: existing?.liquidity ?? null,
      priceQuote: existing?.priceQuote ?? null,
      priceUsd: existing?.priceUsd ?? null,
      liquidityUsd: existing?.liquidityUsd ?? null,
      tradeCount: existing?.tradeCount ?? 0,
      buyCount: existing?.buyCount ?? 0,
      sellCount: existing?.sellCount ?? 0,
      lastSwapAt: existing?.lastSwapAt ?? null,
      lastSwapBlock: existing?.lastSwapBlock ?? null,
      createdTxHash: existing?.createdTxHash ?? ctx.txHash.toLowerCase(),
      createdLogIndex: existing?.createdLogIndex ?? ctx.logIndex,
    });
  }

  ingestV2Swap(
    chainId: number,
    pair: string,
    event: V2SwapDecoded,
    ctx: DiscoveryLogContext & { txHash: string; logIndex: number; blockNumber: bigint },
  ): DiscoverySwapRecord | null {
    const market = this.store.getMarketByPool(chainId, "uniswap-v2", pair);
    if (!market) {
      this.stats.swapsUnknownPool += 1;
      return null;
    }
    const amount0 = deltaFromV2(event.amount0In, event.amount0Out);
    const amount1 = deltaFromV2(event.amount1In, event.amount1Out);
    return this.recordSwap({
      market,
      amount0,
      amount1,
      sqrtPriceX96: null,
      liquidity: null,
      tick: null,
      sender: event.sender,
      trader: event.to,
      txHash: ctx.txHash,
      logIndex: ctx.logIndex,
      blockNumber: ctx.blockNumber,
      timestamp: ctx.timestamp,
    });
  }

  ingestV2Sync(
    chainId: number,
    pair: string,
    event: V2SyncDecoded,
    ctx: DiscoveryLogContext & { blockNumber: bigint; logIndex: number },
  ): void {
    const market = this.store.getMarketByPool(chainId, "uniswap-v2", pair);
    if (!market) return;
    const baseIs0 = market.baseAssetId.endsWith(market.currency0);
    const reserveBase = (baseIs0 ? event.reserve0 : event.reserve1).toString();
    const reserveQuote = (baseIs0 ? event.reserve1 : event.reserve0).toString();
    const base = this.store.getAsset(market.baseAssetId);
    const quote = this.store.getAsset(market.quoteAssetId);
    const quoteUsd = canonicalQuoteUsd(quote?.normalizedAddress ?? "", this.ethUsdPrice());
    const priceQuote =
      base && quote && base.decimals != null && quote.decimals != null
        ? quotePerBaseFromAmounts({
            baseAmount: BigInt(reserveBase),
            quoteAmount: BigInt(reserveQuote),
            baseDecimals: base.decimals,
            quoteDecimals: quote.decimals,
          })
        : null;
    const priceUsd = usdFromQuotePrice(priceQuote, quoteUsd);
    this.store.upsertMarket({
      ...market,
      priceQuote: priceQuote ?? market.priceQuote,
      priceUsd: priceUsd ?? market.priceUsd,
    });
    this.stats.snapshots += 1;
    this.store.upsertSnapshot({
      marketId: market.id,
      blockNumber: ctx.blockNumber,
      timestamp: ctx.timestamp,
      liquidity: null,
      reserveBase,
      reserveQuote,
      token0Amount: event.reserve0.toString(),
      token1Amount: event.reserve1.toString(),
      liquidityUsd: v2ReserveLiquidityUsd({
        reserveQuoteRaw: reserveQuote,
        quoteDecimals: quote?.decimals ?? null,
        quoteUsd,
      }),
      sqrtPriceX96: null,
      source: v2SyncSnapshotSource(ctx.logIndex),
    });
  }

  /**
   * Mint amounts are token deposits, not reserves and not USD liquidity.
   * Unknown pairs are ignored. Durable history needs a later schema.
   */
  ingestV2Mint(chainId: number, pair: string, _event: V2MintDecoded): boolean {
    return this.store.getMarketByPool(chainId, "uniswap-v2", pair) != null;
  }

  /**
   * Burn amounts are token withdrawals, not reserves and not USD liquidity.
   * Unknown pairs are ignored. Durable history needs a later schema.
   */
  ingestV2Burn(chainId: number, pair: string, _event: V2BurnDecoded): boolean {
    return this.store.getMarketByPool(chainId, "uniswap-v2", pair) != null;
  }

  async ingestV3PoolCreated(
    chainId: number,
    event: V3PoolCreatedDecoded,
    ctx: DiscoveryLogContext & { txHash: string; logIndex: number; blockNumber: bigint },
  ): Promise<DiscoveryMarketRecord> {
    this.ensureVenue(chainId, "uniswap-v3", "Uniswap V3", "UNISWAP_V3", "3", ROBINHOOD_V3_FACTORY_DOCUMENTED);
    const [asset0, asset1] = await Promise.all([
      this.ensureAsset({ chainId, address: event.token0, block: ctx.blockNumber, timestamp: ctx.timestamp, source: "uniswap-v3-pool-created" }),
      this.ensureAsset({ chainId, address: event.token1, block: ctx.blockNumber, timestamp: ctx.timestamp, source: "uniswap-v3-pool-created" }),
    ]);
    const decision = decideBaseQuote(event.token0, event.token1);
    const base = decision.baseIsCurrency0 ? asset0 : asset1;
    const quote = decision.baseIsCurrency0 ? asset1 : asset0;
    const pool = event.pool.toLowerCase();
    const key = marketKey(chainId, "uniswap-v3", pool);
    const existing = this.store.getMarket(key);
    if (!existing) this.stats.marketsCreated += 1;
    return this.store.upsertMarket({
      id: key,
      chainId,
      marketKey: key,
      venueRowId: venueRowId(chainId, "uniswap-v3"),
      venueId: "uniswap-v3",
      poolId: pool,
      poolAddress: checksumOrRaw(pool),
      baseAssetId: base.id,
      quoteAssetId: quote.id,
      currency0: asset0.normalizedAddress,
      currency1: asset1.normalizedAddress,
      feeTier: event.fee,
      hooks: null,
      tickSpacing: event.tickSpacing,
      createdBlock: existing?.createdBlock ?? ctx.blockNumber,
      createdAt: existing?.createdAt ?? ctx.timestamp,
      discoveredAt: existing?.discoveredAt ?? this.now(),
      status: MARKET_STATUS.ACTIVE,
      classification: CLASSIFICATION.OTHER_SUPPORTED_DEX,
      sqrtPriceX96: existing?.sqrtPriceX96 ?? null,
      tick: existing?.tick ?? null,
      liquidity: existing?.liquidity ?? null,
      priceQuote: existing?.priceQuote ?? null,
      priceUsd: existing?.priceUsd ?? null,
      liquidityUsd: null,
      tradeCount: existing?.tradeCount ?? 0,
      buyCount: existing?.buyCount ?? 0,
      sellCount: existing?.sellCount ?? 0,
      lastSwapAt: existing?.lastSwapAt ?? null,
      lastSwapBlock: existing?.lastSwapBlock ?? null,
      createdTxHash: existing?.createdTxHash ?? ctx.txHash.toLowerCase(),
      createdLogIndex: existing?.createdLogIndex ?? ctx.logIndex,
    });
  }

  ingestV3Swap(
    chainId: number,
    pool: string,
    event: V3SwapDecoded,
    ctx: DiscoveryLogContext & { txHash: string; logIndex: number; blockNumber: bigint },
  ): DiscoverySwapRecord | null {
    const market = this.store.getMarketByPool(chainId, "uniswap-v3", pool);
    if (!market) {
      this.stats.swapsUnknownPool += 1;
      return null;
    }
    const base = this.store.getAsset(market.baseAssetId);
    const quote = this.store.getAsset(market.quoteAssetId);
    if (base?.decimals == null || quote?.decimals == null) return null;
    return this.recordSwap({
      market,
      amount0: event.amount0,
      amount1: event.amount1,
      sqrtPriceX96: event.sqrtPriceX96,
      liquidity: event.liquidity,
      tick: event.tick,
      sender: event.sender,
      trader: event.recipient,
      txHash: ctx.txHash,
      logIndex: ctx.logIndex,
      blockNumber: ctx.blockNumber,
      timestamp: ctx.timestamp,
    });
  }

  /** Mint and Burn amounts are position deltas, not pool reserves and not USD liquidity. */
  ingestV3Liquidity(
    chainId: number,
    pool: string,
    kind: "mint" | "burn",
    event: V3LiquidityDecoded,
    ctx: DiscoveryLogContext & { blockNumber: bigint; logIndex: number },
  ): boolean {
    const market = this.store.getMarketByPool(chainId, "uniswap-v3", pool);
    if (!market) return false;
    this.stats.snapshots += 1;
    this.store.upsertSnapshot({
      marketId: market.id,
      blockNumber: ctx.blockNumber,
      timestamp: ctx.timestamp,
      liquidity: event.amount.toString(),
      reserveBase: null,
      reserveQuote: null,
      token0Amount: event.amount0.toString(),
      token1Amount: event.amount1.toString(),
      liquidityUsd: null,
      sqrtPriceX96: null,
      source: `v3-${kind}:${ctx.logIndex}`,
    });
    return true;
  }

  ingestPairFiNativeMarket(input: {
    chainId: number;
    pairId: string;
    base: string;
    quote: string;
    createdBlock: bigint;
    createdAt: Date;
    txHash: string;
    logIndex: number;
    factory: string;
  }): Promise<DiscoveryMarketRecord> {
    this.ensureVenue(input.chainId, "pairfi-native", "PairFi", "PAIRFI_NATIVE", "1", input.factory);
    return this.ensurePairFi(input);
  }

  private async ensurePairFi(input: {
    chainId: number;
    pairId: string;
    base: string;
    quote: string;
    createdBlock: bigint;
    createdAt: Date;
    txHash: string;
    logIndex: number;
  }): Promise<DiscoveryMarketRecord> {
    const [base, quote] = await Promise.all([
      this.ensureAsset({ chainId: input.chainId, address: input.base, block: input.createdBlock, timestamp: input.createdAt, source: "pairfi-native" }),
      this.ensureAsset({ chainId: input.chainId, address: input.quote, block: input.createdBlock, timestamp: input.createdAt, source: "pairfi-native" }),
    ]);
    const key = marketKey(input.chainId, "pairfi-native", input.pairId);
    const existing = this.store.getMarket(key);
    if (!existing) this.stats.marketsCreated += 1;
    return this.store.upsertMarket({
      id: key,
      chainId: input.chainId,
      marketKey: key,
      venueRowId: venueRowId(input.chainId, "pairfi-native"),
      venueId: "pairfi-native",
      poolId: input.pairId.toLowerCase(),
      poolAddress: null,
      baseAssetId: base.id,
      quoteAssetId: quote.id,
      currency0: base.normalizedAddress < quote.normalizedAddress ? base.normalizedAddress : quote.normalizedAddress,
      currency1: base.normalizedAddress < quote.normalizedAddress ? quote.normalizedAddress : base.normalizedAddress,
      feeTier: null,
      hooks: null,
      tickSpacing: null,
      createdBlock: existing?.createdBlock ?? input.createdBlock,
      createdAt: existing?.createdAt ?? input.createdAt,
      discoveredAt: existing?.discoveredAt ?? this.now(),
      status: MARKET_STATUS.ACTIVE,
      classification: CLASSIFICATION.PAIRFI_NATIVE,
      sqrtPriceX96: null,
      tick: null,
      liquidity: existing?.liquidity ?? null,
      priceQuote: existing?.priceQuote ?? null,
      priceUsd: existing?.priceUsd ?? null,
      liquidityUsd: existing?.liquidityUsd ?? null,
      tradeCount: existing?.tradeCount ?? 0,
      buyCount: existing?.buyCount ?? 0,
      sellCount: existing?.sellCount ?? 0,
      lastSwapAt: existing?.lastSwapAt ?? null,
      lastSwapBlock: existing?.lastSwapBlock ?? null,
      createdTxHash: existing?.createdTxHash ?? input.txHash.toLowerCase(),
      createdLogIndex: existing?.createdLogIndex ?? input.logIndex,
    });
  }

  private recordSwap(input: {
    market: DiscoveryMarketRecord;
    amount0: bigint;
    amount1: bigint;
    sqrtPriceX96: bigint | null;
    liquidity: bigint | null;
    tick: number | null;
    sender: string | null;
    trader: string | null;
    txHash: string;
    logIndex: number;
    blockNumber: bigint;
    timestamp: Date;
  }): DiscoverySwapRecord | null {
    const id = swapId(input.market.chainId, input.txHash, input.logIndex);
    if (this.store.getSwap(id)) {
      this.stats.swapsDuplicate += 1;
      return this.store.getSwap(id) ?? null;
    }
    const base = this.store.getAsset(input.market.baseAssetId);
    const quote = this.store.getAsset(input.market.quoteAssetId);
    if (!base || !quote) return null;
    const baseIsCurrency0 = base.normalizedAddress === input.market.currency0;
    const mapped = mapSwapDeltas({
      amount0: input.amount0,
      amount1: input.amount1,
      baseIsCurrency0,
    });
    if (!mapped.ok) return null;
    const baseDecimals = base.decimals ?? 18;
    const quoteDecimals = quote.decimals ?? 18;
    const priceFromSqrt =
      input.sqrtPriceX96 && base.decimals != null && quote.decimals != null
        ? quotePerBaseFromSqrt({
            sqrtPriceX96: input.sqrtPriceX96,
            decimals0: baseIsCurrency0 ? baseDecimals : quoteDecimals,
            decimals1: baseIsCurrency0 ? quoteDecimals : baseDecimals,
            baseIsCurrency0,
          })
        : null;
    const priceFromAmt = quotePerBaseFromAmounts({
      baseAmount: mapped.baseAmount,
      quoteAmount: mapped.quoteAmount,
      baseDecimals,
      quoteDecimals,
    });
    const priceQuote = priceFromAmt ?? priceFromSqrt;
    if (!priceQuote) return null;
    const quoteUsd = canonicalQuoteUsd(quote.normalizedAddress, this.ethUsdPrice());
    const priceUsd = usdFromQuotePrice(priceQuote, quoteUsd);
    const row: DiscoverySwapRecord = {
      id,
      marketId: input.market.id,
      txHash: input.txHash.toLowerCase(),
      logIndex: input.logIndex,
      blockNumber: input.blockNumber,
      timestamp: input.timestamp,
      trader: input.trader ? input.trader.toLowerCase() : null,
      sender: input.sender ? input.sender.toLowerCase() : null,
      amount0: input.amount0.toString(),
      amount1: input.amount1.toString(),
      baseAmount: mapped.baseAmount.toString(),
      quoteAmount: mapped.quoteAmount.toString(),
      priceQuote,
      priceUsd,
      side: mapped.side === "BUY" ? SWAP_SIDE.BUY : SWAP_SIDE.SELL,
      sqrtPriceX96: input.sqrtPriceX96?.toString() ?? null,
      liquidity: input.liquidity?.toString() ?? null,
    };
    const inserted = this.store.insertSwap(row);
    if (!inserted) {
      this.stats.swapsDuplicate += 1;
      return this.store.getSwap(id) ?? row;
    }
    this.stats.swapsInserted += 1;
    const volume = {
      base: humanAmount(mapped.baseAmount, baseDecimals) ?? "0",
      quote: humanAmount(mapped.quoteAmount, quoteDecimals) ?? "0",
      usd: priceUsd && quoteUsd ? humanAmount(mapped.quoteAmount, quoteDecimals) : null,
    };
    if (volume.usd && quoteUsd && quoteUsd !== "1") {
      volume.usd = usdFromQuotePrice(volume.quote, quoteUsd);
    } else if (volume.usd && quoteUsd === "1") {
      volume.usd = volume.quote;
    }
    for (const interval of discoveryIntervals()) {
      const start = new Date(Math.floor(row.timestamp.getTime() / intervalMs(interval)) * intervalMs(interval));
      const existing = this.store.getCandle(row.marketId, interval, start);
      const next = applySwapToCandle(existing ?? null, row, interval, volume);
      if (next) this.store.upsertCandle(next);
    }
    this.store.upsertMarket({
      ...input.market,
      sqrtPriceX96: input.sqrtPriceX96?.toString() ?? input.market.sqrtPriceX96,
      tick: input.tick ?? input.market.tick,
      liquidity: input.liquidity?.toString() ?? input.market.liquidity,
      priceQuote: priceFromSqrt ?? priceQuote,
      priceUsd: usdFromQuotePrice(priceFromSqrt ?? priceQuote, quoteUsd),
      tradeCount: input.market.tradeCount + 1,
      buyCount: input.market.buyCount + (row.side === "BUY" ? 1 : 0),
      sellCount: input.market.sellCount + (row.side === "SELL" ? 1 : 0),
      lastSwapAt: row.timestamp,
      lastSwapBlock: row.blockNumber,
      status: MARKET_STATUS.ACTIVE,
    });
    if (input.liquidity != null) {
      this.store.upsertSnapshot({
        marketId: input.market.id,
        blockNumber: input.blockNumber,
        timestamp: input.timestamp,
        liquidity: input.liquidity.toString(),
        reserveBase: null,
        reserveQuote: null,
        token0Amount: null,
        token1Amount: null,
        liquidityUsd: null,
        sqrtPriceX96: input.sqrtPriceX96?.toString() ?? null,
        source: "swap",
      });
      this.stats.snapshots += 1;
    }
    return row;
  }

  private ensureVenue(
    chainId: number,
    venueId: string,
    name: string,
    protocol: string,
    version: string,
    factory?: { factory?: string } | string,
  ) {
    const id = venueRowId(chainId, venueId);
    if (this.store.getVenue(id)) return;
    const factoryAddress =
      typeof factory === "string"
        ? factory
        : factory && "factory" in factory && factory.factory
          ? String(factory.factory)
          : "0x0000000000000000000000000000000000000000";
    this.store.upsertVenue({
      id,
      venueId,
      name,
      protocol,
      chainId,
      factory: factoryAddress,
      version,
      enabled: true,
    });
    void classificationForVenue(venueId);
  }
}

function USDG_ADDRESS_LOWER() {
  return USDG_ADDRESS.toLowerCase();
}
function WETH_ADDRESS_LOWER() {
  return WETH_ADDRESS.toLowerCase();
}

function priceFromSqrt(
  sqrtPriceX96: bigint,
  asset0: DiscoveryAssetRecord,
  asset1: DiscoveryAssetRecord,
  baseIsCurrency0: boolean,
): string | null {
  if (asset0.decimals == null || asset1.decimals == null) return null;
  return quotePerBaseFromSqrt({
    sqrtPriceX96,
    decimals0: asset0.decimals,
    decimals1: asset1.decimals,
    baseIsCurrency0,
  });
}

function deltaFromV2(amountIn: bigint, amountOut: bigint): bigint {
  if (amountIn > 0n && amountOut === 0n) return -amountIn;
  if (amountOut > 0n && amountIn === 0n) return amountOut;
  return amountOut - amountIn;
}

function intervalMs(interval: (typeof CHART_INTERVALS)[number] | string): number {
  const map: Record<string, number> = {
    "1m": 60_000,
    "5m": 300_000,
    "15m": 900_000,
    "1h": 3_600_000,
    "4h": 14_400_000,
    "1d": 86_400_000,
    "1w": 604_800_000,
  };
  return map[interval] ?? 60_000;
}

export { absInt };
