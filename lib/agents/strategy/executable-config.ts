import type { StrategyConfig } from "@/lib/agents/definitions/strategy";
import type { AttachedScope } from "@/lib/terminal/market-scope";

/**
 * Combinations the observation path cannot apply.
 * These fail validation instead of being dropped from the compiled strategy.
 */
export function executionConfigIssues(config: StrategyConfig, attached: AttachedScope): string[] {
  const issues: string[] = [];
  if (attached.present && !attached.scope) {
    issues.push("Attached market scope is not executable.");
  }
  if (config.assetCategory === "stablecoin") {
    issues.push("Stablecoin is not an executable asset category.");
  }
  if (config.assetCategory === "new_launch" && config.ageRange.maxHours == null) {
    issues.push("New launch requires a maximum age.");
  }
  if (config.ageRange.maxHours === 0) {
    issues.push("Maximum age must be at least 1 hour.");
  }
  if (config.ageRange.maxHours != null && config.ageRange.maxHours > 24 * 30) {
    issues.push("Maximum age is not an executable observation bound.");
  }
  if (config.minimumLiquidityUsd != null && config.minimumLiquidityUsd > 1_000_000_000) {
    issues.push("Minimum liquidity is not an executable bound.");
  }
  if (config.minimumVolumeUsd != null && config.minimumVolumeUsd > 1_000_000_000) {
    issues.push("Minimum volume is not an executable bound.");
  }
  if (
    config.ageRange.minHours != null &&
    config.ageRange.maxHours != null &&
    config.ageRange.minHours > config.ageRange.maxHours
  ) {
    issues.push("Minimum age cannot exceed maximum age.");
  }
  if (config.pairAvailability === "unpaired" && config.pairFiMarket === "exists") {
    issues.push("Unpaired assets cannot require an existing PairFi market.");
  }
  const window = attached.scope?.window ?? null;
  if (config.walletAccumulation && (window === "5m" || window === "15m")) {
    issues.push("Wallet accumulation is not measured on a 5-minute or 15-minute window.");
  }
  if (config.holderGrowthPercent != null && window != null && window !== "24h") {
    issues.push("Holder growth is only measured on the 24h window.");
  }
  return issues;
}
