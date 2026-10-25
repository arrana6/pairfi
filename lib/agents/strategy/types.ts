import type { AgentSuggestion } from "@/lib/agents/live/types";
import type { IntelWindowId } from "@/lib/intel/constants";

export const STRATEGY_TYPES = [
  "NEW_LAUNCH_HUNTER",
  "WHALE_WATCHER",
  "MOMENTUM_SCOUT",
  "RWA_SCOUT",
  "PAIR_HUNTER",
  "CUSTOM",
] as const;

export type StrategyType = (typeof STRATEGY_TYPES)[number];

export const SCHEDULE_PRESETS = ["5m", "15m", "1h", "6h", "24h"] as const;
export type SchedulePreset = (typeof SCHEDULE_PRESETS)[number];

export const SCHEDULE_INTERVAL_MS: Record<SchedulePreset, number> = {
  "5m": 5 * 60 * 1000,
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
};

/** Product schedules cannot be tighter than the five-minute preset. */
export const MIN_SCHEDULE_MS = SCHEDULE_INTERVAL_MS["5m"];

export const SIGNAL_TYPES = [
  "VOLUME_GROWTH",
  "LIQUIDITY_HEALTH",
  "HOLDER_GROWTH",
  "TRANSFER_VELOCITY",
  "WHALE_ACCUMULATION",
  "WHALE_DISTRIBUTION",
  "BUY_SELL_IMBALANCE",
  "MARKET_AGE",
  "PAIR_MISSING_ON_PAIRFI",
  "WALLET_ACTIVITY_SPIKE",
  "WALLET_CONVERGENCE",
] as const;

export type SignalType = (typeof SIGNAL_TYPES)[number];

export const ASSET_TYPES = ["TOKEN", "RWA", "STOCK_TOKEN", "POOL", "PAIR", "WALLET"] as const;
export type StrategyAssetType = (typeof ASSET_TYPES)[number];

export const EXECUTION_WINDOWS = ["5m", "15m", "1h", "6h", "24h"] as const;
export type ExecutionWindow = (typeof EXECUTION_WINDOWS)[number];

export const EXECUTION_ASSET_CATEGORIES = ["any", "crypto", "rwa", "tokenized_stock", "stablecoin", "new_launch"] as const;
export type ExecutionAssetCategory = (typeof EXECUTION_ASSET_CATEGORIES)[number];

export const PAIR_AVAILABILITY_VALUES = ["any", "paired", "unpaired"] as const;
export type ExecutionPairAvailability = (typeof PAIR_AVAILABILITY_VALUES)[number];

export const PAIRFI_MARKET_VALUES = ["any", "exists", "missing"] as const;
export type ExecutionPairFiMarket = (typeof PAIRFI_MARKET_VALUES)[number];

/** Market identity the saved watch asked execution to stay inside. */
export type ExecutionScope = {
  chainId: number;
  venueId: string;
  poolId: string;
  asset: string;
  window: ExecutionWindow;
  pairLabel: string;
  href: string;
  /** Ask research metadata carried from MarketScope; validated in strategy/schema.ts. */
  research?: { marketKey: string; baseToken: string; quoteToken: string; assetSide: "base" | "quote"; window: IntelWindowId };
};

export const RUN_STATUSES = ["QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const ACTIVITY_TYPES = [
  "AGENT_CREATED",
  "RUN_STARTED",
  "RUN_COMPLETED",
  "RUN_FAILED",
  "SIGNAL_FOUND",
  "SUGGESTION_CREATED",
  "PAIR_PROPOSAL_CREATED",
  "AGENT_PAUSED",
  "AGENT_RESUMED",
] as const;

export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const MAX_RUN_ATTEMPTS = 1;
export const STALE_RUN_MS = 30 * 60 * 1000;

export type CompiledStrategy = {
  universe: "ROBINHOOD_CHAIN";
  assetTypes: StrategyAssetType[];
  assetCategory: ExecutionAssetCategory;
  /** Null watches the whole universe. A saved market attachment fills this in. */
  scope: ExecutionScope | null;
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
  signals: SignalType[];
  weights: Partial<Record<SignalType, number>>;
};

type ExecutionDefaultKey = "assetCategory" | "scope" | "minAgeHours" | "pairAvailability" | "pairFiMarket" | "confidenceThreshold";

/** Instruction compilation has no saved threshold until product config is applied. */
export function withExecutionDefaults(
  strategy: Omit<CompiledStrategy, ExecutionDefaultKey> & Partial<Pick<CompiledStrategy, ExecutionDefaultKey>>,
): CompiledStrategy {
  return {
    assetCategory: "any",
    scope: null,
    minAgeHours: null,
    pairAvailability: "any",
    pairFiMarket: "any",
    confidenceThreshold: 0,
    ...strategy,
  };
}

export type AgentDefinition = {
  id: string;
  name: string;
  strategyType: StrategyType;
  instructions: string;
  compiled: CompiledStrategy;
  schedule: SchedulePreset;
  status: "ACTIVE" | "PAUSED";
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AgentRun = {
  id: string;
  agentId: string;
  status: RunStatus;
  trigger: "SCHEDULE" | "MANUAL";
  idempotencyKey: string;
  attempt: number;
  maxAttempts: number;
  scheduledFor: string | null;
  nextAttemptAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  scannedCount: number;
  signalCount: number;
  suggestionCount: number;
  proposalCount: number;
  missedIntervals: number;
  errorSummary: string | null;
  suggestionIds: string[];
  proposalIds: string[];
  createdAt: string;
  coverage?: {
    assets: number | null;
    pools: number | null;
    wallets: number | null;
    transfers: number | null;
    sources: string[];
    dataAvailable: boolean;
  };
};

export type AgentSignal = {
  id: string;
  runId: string;
  agentId: string;
  type: SignalType;
  value: number | null;
  normalizedScore: number;
  weight: number;
  available: boolean;
  evidence: Record<string, unknown>;
  observedAt: string;
  source: string;
  subjectRef: string;
};

export type OpportunityReasoning = {
  opportunityScore: number | null;
  headline: string;
  reasons: string[];
  missing: string[];
  evidence: AgentSignal[];
};

export type AgentActivityEvent = {
  id: string;
  agentId: string;
  runId: string | null;
  type: ActivityType;
  summary: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type StrategyPairProposal = {
  id: string;
  suggestionId: string;
  agentId: string;
  runId: string;
  status: string;
  approvalPolicy: "HUMAN_REVIEW" | "AUTO_APPROVE";
  executedTxHash: null;
  creatorMustSign: true;
  autoSubmit: false;
  agentWallet: null;
  createdAt: string;
};

export type StrategySuggestion = AgentSuggestion;

/** The strategy engine can explain observations. It cannot trade or sign. */
export const STRATEGY_EXECUTION = {
  canTrade: false,
  canPrepareTransaction: false,
  canSign: false,
  hasAgentWallet: false,
  hasPrivateKey: false,
  hasSessionKey: false,
} as const;

export function assertReadOnlyStrategy(): void {
  const authority = STRATEGY_EXECUTION;
  if (
    authority.canTrade ||
    authority.canPrepareTransaction ||
    authority.canSign ||
    authority.hasAgentWallet ||
    authority.hasPrivateKey ||
    authority.hasSessionKey
  ) {
    throw new Error("Strategy engine refuses execution authority.");
  }
}

export class StrategyRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StrategyRejectedError";
  }
}

export class AgentBusyError extends Error {
  constructor(message = "This agent already has a run in progress.") {
    super(message);
    this.name = "AgentBusyError";
  }
}

export function isStrategyType(value: string): value is StrategyType {
  return (STRATEGY_TYPES as readonly string[]).includes(value);
}

export function isSchedulePreset(value: string): value is SchedulePreset {
  return (SCHEDULE_PRESETS as readonly string[]).includes(value);
}

export function isSignalType(value: string): value is SignalType {
  return (SIGNAL_TYPES as readonly string[]).includes(value);
}

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function formatMetric(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 10) / 10);
}
