import type { TokenTransferFact } from "@/lib/intel/types";
import type { WalletBalanceDraft } from "@/lib/agents/observations/balances";
import type { DiscoveryMarketRead } from "@/lib/agents/observations/discovery-port";

/** Where an observation was read from. PairFi-native is one source, not the universe. */
export const OBSERVATION_SOURCE = {
  PAIRFI_NATIVE: "PAIRFI_NATIVE",
  ROBINHOOD_V2: "ROBINHOOD_V2",
  ROBINHOOD_V3: "ROBINHOOD_V3",
  ROBINHOOD_V4: "ROBINHOOD_V4",
  TRANSFER: "TRANSFER",
  WALLET: "WALLET",
  EXTERNAL_PROVIDER: "EXTERNAL_PROVIDER",
} as const;

export type ObservationSourceType = (typeof OBSERVATION_SOURCE)[keyof typeof OBSERVATION_SOURCE];

export const WALLET_SIGNALS = [
  "ACCUMULATING",
  "DISTRIBUTING",
  "NEW_POSITION",
  "INCREASING_POSITION",
  "DECREASING_POSITION",
  "BALANCE_INCREASE",
  "BALANCE_DECREASE",
  "WALLET_CONVERGENCE",
  "MULTIPLE_NEW_POSITIONS",
  "LARGE_INFLOW",
  "LARGE_OUTFLOW",
  "HIGH_ACTIVITY",
] as const;

export type WalletSignal = (typeof WALLET_SIGNALS)[number];

export const AGENT_OBSERVATION_WINDOW = "agents:24h";

export type AssetObservation = {
  chainId: number;
  token: string;
  sourceType: ObservationSourceType;
  sources: ObservationSourceType[];
  symbol: string | null;
  name: string | null;
  firstSeenAt: string | null;
  observedAt: string;
  priceUsd: string | null;
  volumeUsd: string | null;
  liquidityUsd: string | null;
  transferCount: number | null;
  holderCount: number | null;
  pairFiNative: boolean;
  category: string | null;
  lastActivityAt: string | null;
  metadata: {
    symbolReliable: boolean;
    concentrationAvailable: boolean;
  };
};

export type PoolObservation = {
  chainId: number;
  poolId: string;
  poolAddress: string | null;
  sourceType: ObservationSourceType;
  venue: string;
  baseToken: string;
  quoteToken: string;
  baseSymbol: string | null;
  quoteSymbol: string | null;
  observedAt: string;
  price: string | null;
  priceUsd: string | null;
  volumeUsd: string | null;
  liquidityUsd: string | null;
  trades: number | null;
  ageSeconds: number | null;
  lastActivityAt: string | null;
  poolCreatedAt: string | null;
  metadata: Record<string, string | number | boolean | null>;
};

export type WalletSignalRecord = {
  chainId: number;
  tokenAddress: string;
  wallet: string;
  classification: WalletSignal;
  window: "agents:1h" | "agents:6h" | "agents:24h";
  evidence?: Record<string, string | number | boolean | null | string[]>;
  observedAt: string;
  netFlow: string;
  txHash: string;
  blockNumber: string;
  logIndex: number | null;
};

export type HolderTrend = {
  chainId: number;
  token: string;
  holderCount: number | null;
  /** Absolute holder-count change between stored snapshots. Null when either side is missing. */
  growth: number | null;
  /** Percent change when the previous stored count is above zero. Null when it cannot be computed. */
  growthPercent: number | null;
  snapshotTime: string | null;
  concentration: {
    available: boolean;
    top10: string | null;
    top20: string | null;
    reason: string | null;
  };
};

export type ObservationAssetInput = {
  chainId: number;
  token: string;
  sourceType: ObservationSourceType;
  symbol: string | null;
  name: string | null;
  symbolReliable: boolean;
  firstSeenAt: string | null;
  category: string | null;
};

export type ObservationPoolInput = {
  /** Preserve the source sample time when loading persisted observations. */
  observedAt?: string;
  chainId: number;
  poolId: string;
  poolAddress: string | null;
  sourceType: ObservationSourceType;
  venue: string;
  baseToken: string;
  quoteToken: string;
  baseSymbol: string | null;
  quoteSymbol: string | null;
  price: string | null;
  priceUsd: string | null;
  volumeUsd: string | null;
  liquidityUsd: string | null;
  trades: number | null;
  poolCreatedAt: string | null;
  lastActivityAt: string | null;
  metadata?: Record<string, string | number | boolean | null>;
};

export type ObservationHolderSnapshot = {
  source?: string;
  chainId: number;
  tokenAddress: string;
  capturedAt: string;
  holderCount: number | null;
  top10Concentration: string | null;
  top20Concentration: string | null;
  completeness: "complete" | "partial";
};

export type ObservationAvailability = "available" | "unavailable";

export type ObservationCatalog = {
  publicEvidence?: { sources: import("@/lib/intel/report-contract").ReportSource[]; truncated: boolean };
  observedAt: string;
  discoveryChainId: number;
  nativeChainId: number | null;
  assets: ObservationAssetInput[];
  pools: ObservationPoolInput[];
  transfers: TokenTransferFact[];
  balances: WalletBalanceDraft[];
  walletObservations: WalletSignalRecord[];
  holderSnapshots: ObservationHolderSnapshot[];
  transferCoverage?: { historyComplete: boolean; windowComplete: boolean; coveredFrom: string | null; coveredTo: string | null; truncated: boolean };
  availability: {
    discovery: ObservationAvailability;
    native: ObservationAvailability;
    transfers: ObservationAvailability;
    snapshots: ObservationAvailability;
  };
};

export type ObservationLoadInput = {
  marketSourcePolicy?: "api-only";
  signal?: AbortSignal;
  chainId?: number;
  token?: string;
  poolId?: string;
  venue?: string;
  previewHost?: string;
  limit?: number;
  /** When set, discovery markets come from this reader. The default reader is Discovery HTTP. */
  discoveryPort?: DiscoveryMarketRead;
};
