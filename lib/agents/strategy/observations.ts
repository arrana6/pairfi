import type {
  CompiledStrategy,
  ExecutionAssetCategory,
  ExecutionPairAvailability,
  ExecutionPairFiMarket,
  ExecutionWindow,
  StrategyAssetType,
} from "@/lib/agents/strategy/types";

export type ObservationSubjectKind = "TOKEN" | "PAIR" | "POOL" | "WALLET" | "RELATIONSHIP";

/** Normalized Robinhood Chain fact. Agent B fills this. This module does not scan logs. */
export type ChainObservation = {
  id: string;
  chainId: number;
  universe: "ROBINHOOD_CHAIN";
  subjectKind: ObservationSubjectKind;
  subjectRef: string;
  symbol: string;
  name: string;
  assetType: StrategyAssetType;
  observedAt: string;
  source: string;
  ageHours: number | null;
  liquidityUsd: number | null;
  volumeUsd: number | null;
  volumeGrowthPct: number | null;
  holderCount: number | null;
  holderGrowthPct: number | null;
  transferCount: number | null;
  transferVelocity: number | null;
  buyCount: number | null;
  sellCount: number | null;
  whaleAccumulationWallets: number | null;
  whaleDistributionWallets: number | null;
  walletActivitySpike: boolean | null;
  walletConvergence?: number | null;
  listedOnPairFi: boolean | null;
  quoteAsset: string | null;
  quoteSymbol: string | null;
  creator: string | null;
  poolAddress: string | null;
  venueId?: string | null;
  poolId?: string | null;
  window?: ExecutionWindow | null;
  evidence: Record<string, unknown>;
};

export type ObservationQuery = {
  universe: "ROBINHOOD_CHAIN";
  assetTypes: readonly string[];
  assetCategory: ExecutionAssetCategory;
  chainId: number | null;
  venueId: string | null;
  poolId: string | null;
  asset: string | null;
  window: ExecutionWindow;
  minAgeHours: number | null;
  maxAgeHours: number | null;
  minLiquidityUsd: number | null;
  minVolumeUsd: number | null;
  minVolumeGrowthPct: number | null;
  minHolderGrowthPct: number | null;
  requireWalletAccumulation: boolean;
  pairAvailability: ExecutionPairAvailability;
  pairFiMarket: ExecutionPairFiMarket;
  confidenceThreshold: number;
  limit: number;
  now: string;
};

export type ObservationCoverage = {
  assets: number | null;
  pools: number | null;
  wallets: number | null;
  transfers: number | null;
  sources: string[];
  dataAvailable: boolean;
};

export type ObservationBatch = {
  observations: ChainObservation[];
  reason: string | null;
  coverage?: ObservationCoverage;
};

export interface ObservationProvider {
  readonly id: string;
  load(query: ObservationQuery): Promise<ObservationBatch>;
}

export function observationQuery(strategy: CompiledStrategy, now: Date): ObservationQuery {
  return {
    universe: strategy.universe,
    assetTypes: strategy.assetTypes,
    assetCategory: strategy.assetCategory,
    chainId: strategy.scope?.chainId ?? null,
    venueId: strategy.scope?.venueId ?? null,
    poolId: strategy.scope?.poolId ?? null,
    asset: strategy.scope?.asset ?? null,
    window: strategy.scope?.window ?? "24h",
    minAgeHours: strategy.minAgeHours,
    maxAgeHours: strategy.maxAgeHours,
    minLiquidityUsd: strategy.minLiquidityUsd,
    minVolumeUsd: strategy.minVolumeUsd,
    minVolumeGrowthPct: strategy.minVolumeGrowthPct,
    minHolderGrowthPct: strategy.minHolderGrowthPct,
    requireWalletAccumulation: strategy.requireWalletAccumulation,
    pairAvailability: strategy.pairAvailability,
    pairFiMarket: strategy.pairFiMarket,
    confidenceThreshold: strategy.confidenceThreshold,
    limit: 50,
    now: now.toISOString(),
  };
}

export function blankObservationQuery(now: string, patch: Partial<ObservationQuery> = {}): ObservationQuery {
  return {
    universe: "ROBINHOOD_CHAIN",
    assetTypes: ["TOKEN"],
    assetCategory: "any",
    chainId: null,
    venueId: null,
    poolId: null,
    asset: null,
    window: "24h",
    minAgeHours: null,
    maxAgeHours: null,
    minLiquidityUsd: null,
    minVolumeUsd: null,
    minVolumeGrowthPct: null,
    minHolderGrowthPct: null,
    requireWalletAccumulation: false,
    pairAvailability: "any",
    pairFiMarket: "any",
    confidenceThreshold: 0,
    limit: 50,
    now,
    ...patch,
  };
}

/** Known misses are excluded. Unknown metrics stay so the scorer can mark them unavailable. Identity scope fails closed. */
export function matchesObservationQuery(observation: ChainObservation, query: ObservationQuery): boolean {
  if (observation.universe !== query.universe) return false;
  if (!query.assetTypes.includes(observation.assetType)) return false;
  if (query.chainId != null && observation.chainId !== query.chainId) return false;
  if (query.asset != null && observation.subjectRef.toLowerCase() !== query.asset.toLowerCase()) return false;
  if (query.venueId != null && (observation.venueId ?? null) !== query.venueId) return false;
  if (query.poolId != null && (observation.poolId ?? "").toLowerCase() !== query.poolId.toLowerCase()) return false;
  if (query.window != null && observation.window != null && observation.window !== query.window) return false;
  if (query.minAgeHours != null && query.minAgeHours > 0) {
    if (observation.ageHours == null || observation.ageHours < query.minAgeHours) return false;
  }
  if (query.maxAgeHours != null && observation.ageHours != null && observation.ageHours > query.maxAgeHours) return false;
  if (query.minLiquidityUsd != null && observation.liquidityUsd != null && observation.liquidityUsd < query.minLiquidityUsd) return false;
  if (query.minVolumeUsd != null && observation.volumeUsd != null && observation.volumeUsd < query.minVolumeUsd) return false;
  if (query.minVolumeGrowthPct != null && observation.volumeGrowthPct != null && observation.volumeGrowthPct < query.minVolumeGrowthPct) return false;
  if (query.minHolderGrowthPct != null && observation.holderGrowthPct != null && observation.holderGrowthPct < query.minHolderGrowthPct) return false;
  if (query.requireWalletAccumulation && observation.whaleAccumulationWallets != null && observation.whaleAccumulationWallets < 1) return false;
  if (query.pairAvailability === "paired" && !observation.quoteAsset) return false;
  if (query.pairAvailability === "unpaired" && observation.quoteAsset) return false;
  if (query.pairFiMarket === "exists" && observation.listedOnPairFi !== true) return false;
  if (query.pairFiMarket === "missing" && observation.listedOnPairFi !== false) return false;
  return true;
}

export function createMockObservationProvider(observations: ChainObservation[], id = "mock-robinhood-observations"): ObservationProvider {
  return {
    id,
    async load(query) {
      const observationsForQuery = observations.filter((observation) => matchesObservationQuery(observation, query));
      return {
        observations: observationsForQuery.slice(0, query.limit).map((observation) => ({
          ...observation,
          evidence: {
            ...observation.evidence,
            appliedScope: {
              chainId: query.chainId,
              venueId: query.venueId,
              poolId: query.poolId,
              asset: query.asset,
              window: query.window,
            },
          },
        })),
        reason: null,
      };
    },
  };
}

/** Placeholder until Agent B supplies normalized observations. It does not scan transfers or pools. */
export function createPendingRobinhoodObservationAdapter(): ObservationProvider {
  return {
    id: "robinhood-observation-adapter",
    async load() {
      return {
        observations: [],
        reason: "Robinhood Chain observation adapter is waiting for Agent B.",
      };
    },
  };
}
