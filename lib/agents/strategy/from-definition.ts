import type { SchedulePresetId } from "@/lib/agents/definitions/schedule";
import { scheduleDbValue, scheduleIdFromDb } from "@/lib/agents/definitions/schedule";
import type { StrategyConfig } from "@/lib/agents/definitions/strategy";
import { templateDbValue, templateIdFromDb } from "@/lib/agents/definitions/templates";
import type { AgentDefinitionRecord } from "@/lib/agents/definitions/types";
import { compileStrategyOrThrow } from "@/lib/agents/strategy/compile";
import { executionConfigIssues } from "@/lib/agents/strategy/executable-config";
import { validateCompiledStrategy } from "@/lib/agents/strategy/schema";
import { StrategyRejectedError, type AgentDefinition, type CompiledStrategy, type SchedulePreset, type StrategyAssetType, type StrategyType } from "@/lib/agents/strategy/types";
import { readAttachedScope, type AttachedScope } from "@/lib/terminal/market-scope";

const PRODUCT_SCHEDULE: Record<SchedulePresetId, SchedulePreset> = {
  "every-5-minutes": "5m",
  "every-15-minutes": "15m",
  hourly: "1h",
  "every-6-hours": "6h",
  daily: "24h",
};

const STRATEGY_SCHEDULE: Record<SchedulePreset, SchedulePresetId> = {
  "5m": "every-5-minutes",
  "15m": "every-15-minutes",
  "1h": "hourly",
  "6h": "every-6-hours",
  "24h": "daily",
};

/** Definitions created by the strategy scheduler when no product owner exists. */
export const STRATEGY_ENGINE_OWNER_ID = "own_00000000-0000-4000-8000-000000000001";

/** Strategy view of a product agent. Compilation happens here, not in the observation layer. */
export function strategyDefinitionFromRecord(record: AgentDefinitionRecord): AgentDefinition {
  const strategyType = templateDbValue(record.template) as StrategyType;
  const attached = readAttachedScope(record.instructions);
  return {
    id: record.id,
    name: record.name,
    strategyType,
    instructions: record.instructions,
    compiled: applyStrategyConfig(compileStrategyOrThrow({ strategyType, instructions: record.instructions }), record.strategyConfig, attached),
    schedule: PRODUCT_SCHEDULE[record.schedulePreset],
    status: record.enabled ? "ACTIVE" : "PAUSED",
    lastRunAt: record.lastRunAt,
    nextRunAt: record.nextRunAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function applyStrategyConfig(strategy: CompiledStrategy, config: StrategyConfig, attached: AttachedScope = readAttachedScope("")): CompiledStrategy {
  const issues = executionConfigIssues(config, attached);
  if (issues.length) throw new StrategyRejectedError(issues[0] ?? "Strategy configuration is not executable.");
  const next: CompiledStrategy = {
    ...strategy,
    assetCategory: config.assetCategory,
    assetTypes: assetTypesForCategory(config.assetCategory, strategy.assetTypes),
    scope: attached.scope,
    minAgeHours: config.ageRange.minHours,
    maxAgeHours: config.ageRange.maxHours,
    minLiquidityUsd: config.minimumLiquidityUsd,
    minVolumeUsd: config.minimumVolumeUsd,
    minVolumeGrowthPct: config.volumeGrowthPercent,
    minHolderGrowthPct: config.holderGrowthPercent,
    requireWalletAccumulation: config.walletAccumulation,
    pairAvailability: config.pairAvailability,
    pairFiMarket: config.pairFiMarket,
    confidenceThreshold: config.confidenceThreshold,
  };
  const validated = validateCompiledStrategy(next);
  if (!validated.ok) throw new StrategyRejectedError(validated.reason);
  return validated.strategy;
}

export function strategyConfigFromCompiled(compiled: CompiledStrategy): StrategyConfig {
  return {
    assetCategory: compiled.assetCategory,
    minimumLiquidityUsd: compiled.minLiquidityUsd,
    minimumVolumeUsd: compiled.minVolumeUsd,
    volumeGrowthPercent: compiled.minVolumeGrowthPct,
    holderGrowthPercent: compiled.minHolderGrowthPct,
    walletAccumulation: compiled.requireWalletAccumulation,
    ageRange: { minHours: compiled.minAgeHours, maxHours: compiled.maxAgeHours },
    pairAvailability: compiled.pairAvailability,
    pairFiMarket: compiled.pairFiMarket,
    confidenceThreshold: compiled.confidenceThreshold,
  };
}

export function productSchedulePreset(schedule: SchedulePreset): SchedulePresetId {
  return STRATEGY_SCHEDULE[schedule];
}

export function productTemplateId(strategyType: StrategyType) {
  const template = templateIdFromDb(strategyType);
  if (!template) throw new Error("Unknown strategy template.");
  return template;
}

export function definitionWrite(definition: AgentDefinition, ownerId: string) {
  return {
    id: definition.id,
    ownerId,
    name: definition.name,
    template: templateDbValue(productTemplateId(definition.strategyType)),
    instructions: definition.instructions,
    strategyConfig: strategyConfigFromCompiled(definition.compiled),
    schedulePreset: scheduleDbValue(productSchedulePreset(definition.schedule)),
    enabled: definition.status === "ACTIVE",
    lastRunAt: definition.lastRunAt ? new Date(definition.lastRunAt) : null,
    nextRunAt: definition.nextRunAt ? new Date(definition.nextRunAt) : null,
    createdAt: new Date(definition.createdAt),
    updatedAt: new Date(definition.updatedAt),
  };
}

export function scheduleIdFromPreset(value: string): SchedulePresetId | null {
  return scheduleIdFromDb(value);
}

function assetTypesForCategory(category: StrategyConfig["assetCategory"], fallback: StrategyAssetType[]): StrategyAssetType[] {
  if (category === "rwa") return ["RWA", "STOCK_TOKEN"];
  if (category === "tokenized_stock") return ["STOCK_TOKEN"];
  if (category === "new_launch" || category === "crypto" || category === "stablecoin") return ["TOKEN"];
  return fallback;
}
