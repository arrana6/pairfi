import { withExecutionDefaults, type CompiledStrategy, type StrategyType } from "@/lib/agents/strategy/types";

const launch: CompiledStrategy = withExecutionDefaults({
  universe: "ROBINHOOD_CHAIN",
  assetTypes: ["TOKEN"],
  assetCategory: "new_launch",
  maxAgeHours: 72,
  minLiquidityUsd: 25000,
  minVolumeUsd: 10000,
  minVolumeGrowthPct: 30,
  minHolderGrowthPct: 10,
  requireWalletAccumulation: true,
  signals: ["MARKET_AGE", "VOLUME_GROWTH", "HOLDER_GROWTH", "LIQUIDITY_HEALTH", "TRANSFER_VELOCITY"],
  weights: { MARKET_AGE: 15, VOLUME_GROWTH: 25, HOLDER_GROWTH: 20, LIQUIDITY_HEALTH: 25, TRANSFER_VELOCITY: 15 },
});

const whale: CompiledStrategy = withExecutionDefaults({
  universe: "ROBINHOOD_CHAIN",
  assetTypes: ["TOKEN", "WALLET"],
  maxAgeHours: null,
  minLiquidityUsd: 25000,
  minVolumeUsd: null,
  minVolumeGrowthPct: null,
  minHolderGrowthPct: null,
  requireWalletAccumulation: true,
  signals: ["WHALE_ACCUMULATION", "WHALE_DISTRIBUTION", "WALLET_ACTIVITY_SPIKE", "TRANSFER_VELOCITY"],
  weights: { WHALE_ACCUMULATION: 35, WHALE_DISTRIBUTION: 25, WALLET_ACTIVITY_SPIKE: 25, TRANSFER_VELOCITY: 15 },
});

const momentum: CompiledStrategy = withExecutionDefaults({
  universe: "ROBINHOOD_CHAIN",
  assetTypes: ["TOKEN"],
  maxAgeHours: null,
  minLiquidityUsd: 25000,
  minVolumeUsd: 10000,
  minVolumeGrowthPct: 20,
  minHolderGrowthPct: null,
  requireWalletAccumulation: false,
  signals: ["VOLUME_GROWTH", "BUY_SELL_IMBALANCE", "TRANSFER_VELOCITY", "LIQUIDITY_HEALTH"],
  weights: { VOLUME_GROWTH: 35, BUY_SELL_IMBALANCE: 25, TRANSFER_VELOCITY: 20, LIQUIDITY_HEALTH: 20 },
});

const rwa: CompiledStrategy = withExecutionDefaults({
  universe: "ROBINHOOD_CHAIN",
  assetTypes: ["RWA", "STOCK_TOKEN"],
  assetCategory: "rwa",
  maxAgeHours: 168,
  minLiquidityUsd: 25000,
  minVolumeUsd: 10000,
  minVolumeGrowthPct: 30,
  minHolderGrowthPct: 10,
  requireWalletAccumulation: true,
  signals: ["VOLUME_GROWTH", "HOLDER_GROWTH", "LIQUIDITY_HEALTH", "WHALE_ACCUMULATION", "MARKET_AGE"],
  weights: { VOLUME_GROWTH: 30, HOLDER_GROWTH: 25, LIQUIDITY_HEALTH: 20, WHALE_ACCUMULATION: 15, MARKET_AGE: 10 },
});

const pair: CompiledStrategy = withExecutionDefaults({
  universe: "ROBINHOOD_CHAIN",
  assetTypes: ["TOKEN", "PAIR"],
  maxAgeHours: null,
  minLiquidityUsd: 25000,
  minVolumeUsd: 10000,
  minVolumeGrowthPct: null,
  minHolderGrowthPct: null,
  requireWalletAccumulation: false,
  signals: ["PAIR_MISSING_ON_PAIRFI", "VOLUME_GROWTH", "LIQUIDITY_HEALTH", "HOLDER_GROWTH"],
  weights: { PAIR_MISSING_ON_PAIRFI: 40, VOLUME_GROWTH: 25, LIQUIDITY_HEALTH: 20, HOLDER_GROWTH: 15 },
});

export const STRATEGY_TEMPLATES: Record<Exclude<StrategyType, "CUSTOM">, CompiledStrategy> = {
  NEW_LAUNCH_HUNTER: launch,
  WHALE_WATCHER: whale,
  MOMENTUM_SCOUT: momentum,
  RWA_SCOUT: rwa,
  PAIR_HUNTER: pair,
};

export function templateFor(strategyType: Exclude<StrategyType, "CUSTOM">): CompiledStrategy {
  return structuredClone(STRATEGY_TEMPLATES[strategyType]);
}
