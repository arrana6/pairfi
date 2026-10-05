import type { AssetObservation, PoolObservation } from "@/lib/agents/observations/types";

export type ObservationSnapshotWriter = {
  assetObservation: {
    createMany(args: { data: AssetObservationCreate[] }): Promise<unknown>;
  };
  poolObservation: {
    createMany(args: { data: PoolObservationCreate[] }): Promise<unknown>;
  };
};

export type AssetObservationCreate = {
  chainId: number;
  token: string;
  sourceType: string;
  observedAt: Date;
  symbol: string | null;
  name: string | null;
  priceUsd: string | null;
  volumeUsd: string | null;
  liquidityUsd: string | null;
  transferCount: number | null;
  holderCount: number | null;
  pairFiNative: boolean;
  category: string | null;
  firstSeenAt: Date | null;
  lastActivityAt: Date | null;
  metadata: AssetObservation["metadata"];
};

export type PoolObservationCreate = {
  chainId: number;
  poolId: string;
  poolAddress: string | null;
  sourceType: string;
  venue: string;
  baseToken: string;
  quoteToken: string;
  observedAt: Date;
  price: string | null;
  priceUsd: string | null;
  volumeUsd: string | null;
  liquidityUsd: string | null;
  trades: number | null;
  poolCreatedAt: Date | null;
  lastActivityAt: Date | null;
  metadata: PoolObservation["metadata"];
};

export function assetObservationRows(assets: AssetObservation[]): AssetObservationCreate[] {
  return assets.map((asset) => ({
    chainId: asset.chainId,
    token: asset.token.toLowerCase(),
    sourceType: asset.sourceType,
    observedAt: new Date(asset.observedAt),
    symbol: asset.metadata.symbolReliable ? asset.symbol : null,
    name: asset.name,
    priceUsd: asset.priceUsd,
    volumeUsd: asset.volumeUsd,
    liquidityUsd: asset.liquidityUsd,
    transferCount: asset.transferCount,
    holderCount: asset.holderCount,
    pairFiNative: asset.pairFiNative,
    category: asset.category,
    firstSeenAt: asset.firstSeenAt ? new Date(asset.firstSeenAt) : null,
    lastActivityAt: asset.lastActivityAt ? new Date(asset.lastActivityAt) : null,
    metadata: asset.metadata,
  }));
}

export function poolObservationRows(pools: PoolObservation[]): PoolObservationCreate[] {
  return pools.map((pool) => ({
    chainId: pool.chainId,
    poolId: pool.poolId.toLowerCase(),
    poolAddress: pool.poolAddress,
    sourceType: pool.sourceType,
    venue: pool.venue,
    baseToken: pool.baseToken.toLowerCase(),
    quoteToken: pool.quoteToken.toLowerCase(),
    observedAt: new Date(pool.observedAt),
    price: pool.price,
    priceUsd: pool.priceUsd,
    volumeUsd: pool.volumeUsd,
    liquidityUsd: pool.liquidityUsd,
    trades: pool.trades,
    poolCreatedAt: pool.poolCreatedAt ? new Date(pool.poolCreatedAt) : null,
    lastActivityAt: pool.lastActivityAt ? new Date(pool.lastActivityAt) : null,
    metadata: pool.metadata,
  }));
}

/** Persists agent snapshots. Discovery and native tables are not written. */
export async function writeObservationSnapshots(
  writer: ObservationSnapshotWriter,
  input: { assets: AssetObservation[]; pools: PoolObservation[] },
): Promise<{ assets: number; pools: number }> {
  const assets = assetObservationRows(input.assets);
  const pools = poolObservationRows(input.pools);
  if (assets.length) await writer.assetObservation.createMany({ data: assets });
  if (pools.length) await writer.poolObservation.createMany({ data: pools });
  return { assets: assets.length, pools: pools.length };
}
