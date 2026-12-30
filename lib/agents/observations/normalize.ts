import type { NativeMarketFact } from "@/lib/agents/live/native-catalog";
import { sourceTypeForVenue } from "@/lib/agents/observations/sources";
import {
  OBSERVATION_SOURCE,
  type AssetObservation,
  type ObservationAssetInput,
  type ObservationCatalog,
  type ObservationPoolInput,
  type ObservationSourceType,
  type PoolObservation,
} from "@/lib/agents/observations/types";
import type { DiscoveryMarketView } from "@/lib/discovery/view";
import { sumPlain } from "@/lib/intel/math";

const SOURCE_ORDER: ObservationSourceType[] = [
  OBSERVATION_SOURCE.ROBINHOOD_V4,
  OBSERVATION_SOURCE.ROBINHOOD_V2,
  OBSERVATION_SOURCE.PAIRFI_NATIVE,
  OBSERVATION_SOURCE.TRANSFER,
  OBSERVATION_SOURCE.WALLET,
  OBSERVATION_SOURCE.EXTERNAL_PROVIDER,
];

export function poolFromDiscoveryMarket(market: DiscoveryMarketView): ObservationPoolInput {
  return {
    chainId: market.chainId,
    poolId: market.poolId.toLowerCase(),
    poolAddress: market.poolAddress?.toLowerCase() ?? null,
    sourceType: sourceTypeForVenue(market.venueId),
    venue: market.venueId,
    baseToken: (market.base.normalizedAddress || market.base.address).toLowerCase(),
    quoteToken: (market.quote.normalizedAddress || market.quote.address).toLowerCase(),
    baseSymbol: reliableSymbol(market.base.symbol, market.base.metadataStatus),
    quoteSymbol: reliableSymbol(market.quote.symbol, market.quote.metadataStatus),
    price: market.priceQuote,
    priceUsd: market.priceUsd,
    volumeUsd: market.volume24hUsd,
    liquidityUsd: market.liquidityUsd,
    trades: market.trades24h ?? market.tradeCount,
    observedAt: market.metricsAsOf ?? market.lastSwapAt ?? market.createdAt,
    poolCreatedAt: market.createdAt,
    lastActivityAt: market.lastSwapAt,
    metadata: {
      venueName: market.venueName,
      metricsCoverage: market.metricsCoverage,
      metricsAsOf: market.metricsAsOf,
      volume24hQuote: market.volume24hQuote,
      buyCount: market.buys24h,
      sellCount: market.sells24h,
      trades24h: market.trades24h,
      countWindow: "24h",
    },
  };
}

export function poolsFromNativeMarkets(markets: NativeMarketFact[], chainId: number): ObservationPoolInput[] {
  return markets.flatMap((market) => {
    if (!market.pairId || !market.baseToken || !market.quoteAsset) return [];
    return [{
      chainId,
      poolId: market.pairId.toLowerCase(),
      poolAddress: null,
      sourceType: OBSERVATION_SOURCE.PAIRFI_NATIVE,
      venue: "pairfi-native",
      baseToken: market.baseToken.toLowerCase(),
      quoteToken: market.quoteAsset.toLowerCase(),
      baseSymbol: market.baseSymbol || null,
      quoteSymbol: market.quoteSymbol || null,
      price: market.priceQuote ?? null,
      priceUsd: market.priceUsd,
      volumeUsd: market.volume24hUsd,
      liquidityUsd: market.liquidityUsd,
      trades: market.tradeCount,
      poolCreatedAt: market.createdAt,
      lastActivityAt: market.lastTradeAt,
      observedAt: market.lastTradeAt ?? market.createdAt ?? undefined,
      metadata: {
        status: market.status,
        isPrimary: market.isPrimary,
        buyCount: market.buyCount,
        sellCount: market.sellCount,
        countWindow: "lifetime",
        creator: market.creator,
      },
    } satisfies ObservationPoolInput];
  });
}

export function assetsFromPools(pools: ObservationPoolInput[]): ObservationAssetInput[] {
  const assets: ObservationAssetInput[] = [];
  for (const pool of pools) {
    assets.push(assetInput(pool.chainId, pool.baseToken, pool.sourceType, pool.baseSymbol, pool.poolCreatedAt));
    assets.push(assetInput(pool.chainId, pool.quoteToken, pool.sourceType, pool.quoteSymbol, pool.poolCreatedAt));
  }
  return assets;
}

export function observePools(catalog: ObservationCatalog, now: Date, query?: { chainId?: number; token?: string; limit?: number }): PoolObservation[] {
  const limit = clamp(query?.limit);
  const token = query?.token?.toLowerCase();
  return catalog.pools
    .filter((pool) => (query?.chainId == null || pool.chainId === query.chainId) && (!token || pool.baseToken === token || pool.quoteToken === token))
    .map((pool) => ({
      ...pool,
      observedAt: pool.observedAt ?? catalog.observedAt,
      ageSeconds: ageSeconds(pool.poolCreatedAt, now),
      metadata: pool.metadata ?? {},
    }))
    .sort((a, b) => Date.parse(b.lastActivityAt ?? b.poolCreatedAt ?? "") - Date.parse(a.lastActivityAt ?? a.poolCreatedAt ?? ""))
    .slice(0, limit);
}

export function observeAssets(catalog: ObservationCatalog, now: Date, query?: { chainId?: number; token?: string; limit?: number }): AssetObservation[] {
  const pools = observePools(catalog, now, { chainId: query?.chainId, token: query?.token, limit: 100 });
  const byToken = new Map<string, AssetObservation>();
  for (const asset of catalog.assets) {
    if (query?.chainId != null && asset.chainId !== query.chainId) continue;
    if (query?.token && asset.token.toLowerCase() !== query.token.toLowerCase()) continue;
    mergeAsset(byToken, asset, catalog, pools);
  }
  const requested = query?.token?.toLowerCase();
  for (const pool of pools) {
    if (!requested || pool.baseToken === requested) {
      mergeAsset(byToken, assetInput(pool.chainId, pool.baseToken, pool.sourceType, pool.baseSymbol, pool.poolCreatedAt), catalog, pools);
    }
    if (!requested || pool.quoteToken === requested) {
      mergeAsset(byToken, assetInput(pool.chainId, pool.quoteToken, pool.sourceType, pool.quoteSymbol, pool.poolCreatedAt), catalog, pools);
    }
  }
  for (const transfer of catalog.transfers) {
    if (query?.chainId != null && transfer.chainId !== query.chainId) continue;
    if (query?.token && transfer.tokenAddress.toLowerCase() !== query.token.toLowerCase()) continue;
    mergeAsset(
      byToken,
      {
        chainId: transfer.chainId,
        token: transfer.tokenAddress.toLowerCase(),
        sourceType: OBSERVATION_SOURCE.TRANSFER,
        symbol: null,
        name: null,
        symbolReliable: false,
        firstSeenAt: transfer.timestamp,
        category: null,
      },
      catalog,
      pools,
    );
  }
  return [...byToken.values()]
    .sort((a, b) => Date.parse(b.lastActivityAt ?? b.firstSeenAt ?? "") - Date.parse(a.lastActivityAt ?? a.firstSeenAt ?? ""))
    .slice(0, clamp(query?.limit));
}

function mergeAsset(
  byToken: Map<string, AssetObservation>,
  asset: ObservationAssetInput,
  catalog: ObservationCatalog,
  pools: PoolObservation[],
) {
  const token = asset.token.toLowerCase();
  const key = `${asset.chainId}:${token}`;
  const related = pools.filter((pool) => pool.chainId === asset.chainId && (pool.baseToken === token || pool.quoteToken === token));
  const native = related.some((pool) => pool.sourceType === OBSERVATION_SOURCE.PAIRFI_NATIVE) || asset.sourceType === OBSERVATION_SOURCE.PAIRFI_NATIVE;
  const transfers = catalog.transfers.filter((row) => row.chainId === asset.chainId && row.tokenAddress.toLowerCase() === token);
  const snapshot = catalog.holderSnapshots
    .filter((row) => row.chainId === asset.chainId && row.tokenAddress.toLowerCase() === token && row.holderCount != null)
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0];
  const current = byToken.get(key);
  const sources = uniqueSources([...(current?.sources ?? []), asset.sourceType, ...related.map((pool) => pool.sourceType)]);
  const symbol = asset.symbolReliable && asset.symbol ? asset.symbol : current?.metadata.symbolReliable ? current.symbol : asset.symbol ?? current?.symbol ?? null;
  const symbolReliable = Boolean((asset.symbolReliable && asset.symbol) || current?.metadata.symbolReliable);
  const firstSeen = earliest(current?.firstSeenAt, asset.firstSeenAt, ...related.map((pool) => pool.poolCreatedAt), ...transfers.map((row) => row.timestamp));
  const lastActivity = latest(current?.lastActivityAt, ...related.map((pool) => pool.lastActivityAt), ...transfers.map((row) => row.timestamp));
  const bestPool = related.filter(pool => pool.baseToken === token).sort((a, b) => numeric(b.liquidityUsd) - numeric(a.liquidityUsd))[0];
  byToken.set(key, {
    chainId: asset.chainId,
    token,
    sourceType: sources[0] ?? asset.sourceType,
    sources,
    symbol: symbolReliable ? symbol : asset.symbolReliable ? asset.symbol : current?.symbol ?? null,
    name: asset.name ?? current?.name ?? null,
    firstSeenAt: firstSeen,
    observedAt: catalog.observedAt,
    priceUsd: bestPool?.priceUsd ?? current?.priceUsd ?? null,
    volumeUsd: sumDecimal(related.map((pool) => pool.volumeUsd)),
    liquidityUsd: sumDecimal(related.map((pool) => pool.liquidityUsd)),
    transferCount: catalog.availability.transfers === "available" ? transfers.length : current?.transferCount ?? null,
    holderCount: snapshot?.holderCount ?? current?.holderCount ?? null,
    pairFiNative: native || Boolean(current?.pairFiNative),
    category: asset.category ?? current?.category ?? null,
    lastActivityAt: lastActivity,
    metadata: {
      symbolReliable,
      concentrationAvailable: Boolean(snapshot?.completeness === "complete" && snapshot.top10Concentration),
    },
  });
}

function assetInput(chainId: number, token: string, sourceType: ObservationSourceType, symbol: string | null, firstSeenAt: string | null): ObservationAssetInput {
  return {
    chainId,
    token: token.toLowerCase(),
    sourceType,
    symbol,
    name: null,
    symbolReliable: Boolean(symbol),
    firstSeenAt,
    category: null,
  };
}

function reliableSymbol(symbol: string | null, metadataStatus: string): string | null {
  if (!symbol) return null;
  if (metadataStatus === "FAILED" || metadataStatus === "UNSAFE") return null;
  return symbol;
}

function uniqueSources(sources: ObservationSourceType[]): ObservationSourceType[] {
  return SOURCE_ORDER.filter((source) => sources.includes(source));
}

function earliest(...values: Array<string | null | undefined>): string | null {
  const parsed = values.filter((value): value is string => Boolean(value)).sort((a, b) => Date.parse(a) - Date.parse(b));
  return parsed[0] ?? null;
}

function latest(...values: Array<string | null | undefined>): string | null {
  const parsed = values.filter((value): value is string => Boolean(value)).sort((a, b) => Date.parse(b) - Date.parse(a));
  return parsed[0] ?? null;
}

function numeric(value: string | null | undefined): number {
  if (!value) return -1;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : -1;
}

function sumDecimal(values: Array<string | null>): string | null {
  if (values.length === 0 || values.some((value) => value == null)) return null;
  return sumPlain(values);
}

function ageSeconds(createdAt: string | null, now: Date): number | null {
  if (!createdAt) return null;
  const at = Date.parse(createdAt);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.floor((now.getTime() - at) / 1000));
}

function clamp(limit: number | undefined): number {
  if (limit == null || !Number.isFinite(limit) || limit <= 0) return 50;
  return Math.min(Math.floor(limit), 100);
}
