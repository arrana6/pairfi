import type { CompiledStrategy, StrategyAssetType } from "@/lib/agents/strategy/types";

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
  evidence: Record<string, unknown>;
};

export type ObservationQuery = {
  universe: "ROBINHOOD_CHAIN";
  assetTypes: readonly string[];
  maxAgeHours: number | null;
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
    maxAgeHours: strategy.maxAgeHours,
    limit: 50,
    now: now.toISOString(),
  };
}

export function createMockObservationProvider(observations: ChainObservation[], id = "mock-robinhood-observations"): ObservationProvider {
  return {
    id,
    async load(query) {
      const observationsForQuery = observations.filter((observation) => {
        if (observation.universe !== query.universe) return false;
        if (!query.assetTypes.includes(observation.assetType)) return false;
        if (query.maxAgeHours != null && observation.ageHours != null && observation.ageHours > query.maxAgeHours) return false;
        return true;
      });
      return { observations: observationsForQuery.slice(0, query.limit), reason: null };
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
