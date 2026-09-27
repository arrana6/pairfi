import type { DiscoveredAsset, DiscoveredMarket } from "@/lib/generated/prisma/client";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord } from "./types";

export function catalogAsset(a: DiscoveredAsset): DiscoveryAssetRecord {
  return {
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
  };
}

export function catalogMarket(m: DiscoveredMarket): DiscoveryMarketRecord {
  return {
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
  };
}
