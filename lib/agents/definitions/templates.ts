import type { SchedulePresetId } from "@/lib/agents/definitions/schedule";
import { cloneStrategy, type StrategyConfig } from "@/lib/agents/definitions/strategy";
import { SIGNAL_CATEGORIES, type SignalCategory, type TemplateId } from "@/lib/agents/definitions/types";

export type AgentTemplate = {
  id: TemplateId;
  title: string;
  description: string;
  instructions: string;
  strategyConfig: StrategyConfig;
  schedulePreset: SchedulePresetId;
  signalCategories: readonly SignalCategory[];
};

const TEMPLATE_DB = {
  "new-launch-hunter": "NEW_LAUNCH_HUNTER",
  "whale-watcher": "WHALE_WATCHER",
  "momentum-scout": "MOMENTUM_SCOUT",
  "rwa-scout": "RWA_SCOUT",
  "pair-hunter": "PAIR_HUNTER",
  custom: "CUSTOM",
} as const;

export type TemplateDb = (typeof TEMPLATE_DB)[TemplateId];

function filters(config: StrategyConfig): StrategyConfig {
  return cloneStrategy(config);
}

export const AGENT_TEMPLATES: readonly AgentTemplate[] = [
  {
    id: "new-launch-hunter",
    title: "New Launch Hunter",
    description: "Watch newly launched Robinhood Chain assets with early liquidity and volume.",
    instructions: "Find newly launched Robinhood Chain assets with healthy liquidity, early volume, and an age inside the configured range.",
    schedulePreset: "every-15-minutes",
    signalCategories: ["new_launch", "liquidity", "volume", "age", "confidence"],
    strategyConfig: filters({
      assetCategory: "new_launch",
      minimumLiquidityUsd: 25_000,
      minimumVolumeUsd: 5_000,
      volumeGrowthPercent: 20,
      holderGrowthPercent: 10,
      walletAccumulation: false,
      ageRange: { minHours: 0, maxHours: 72 },
      pairAvailability: "any",
      pairFiMarket: "any",
      confidenceThreshold: 60,
    }),
  },
  {
    id: "whale-watcher",
    title: "Whale Watcher",
    description: "Track large wallets and unusual accumulation around liquid assets.",
    instructions: "Watch Robinhood Chain assets where large wallets are accumulating, holder growth is positive, and liquidity stays healthy.",
    schedulePreset: "hourly",
    signalCategories: ["whale_activity", "wallet_accumulation", "holder_growth", "liquidity", "confidence"],
    strategyConfig: filters({
      assetCategory: "any",
      minimumLiquidityUsd: 50_000,
      minimumVolumeUsd: null,
      volumeGrowthPercent: null,
      holderGrowthPercent: 5,
      walletAccumulation: true,
      ageRange: { minHours: null, maxHours: null },
      pairAvailability: "any",
      pairFiMarket: "any",
      confidenceThreshold: 70,
    }),
  },
  {
    id: "momentum-scout",
    title: "Momentum Scout",
    description: "Surface assets whose volume and momentum are accelerating.",
    instructions: "Find Robinhood Chain assets with rising volume, enough liquidity, and momentum above the configured threshold.",
    schedulePreset: "every-5-minutes",
    signalCategories: ["momentum", "volume_growth", "volume", "liquidity", "confidence"],
    strategyConfig: filters({
      assetCategory: "any",
      minimumLiquidityUsd: 25_000,
      minimumVolumeUsd: 10_000,
      volumeGrowthPercent: 50,
      holderGrowthPercent: null,
      walletAccumulation: false,
      ageRange: { minHours: null, maxHours: null },
      pairAvailability: "any",
      pairFiMarket: "any",
      confidenceThreshold: 65,
    }),
  },
  {
    id: "rwa-scout",
    title: "RWA Scout",
    description: "Follow tokenized stocks and other real-world assets gaining attention.",
    instructions:
      "Find Robinhood Chain RWA/tokenized-stock assets showing increasing volume, holder growth, healthy liquidity and unusual wallet accumulation.",
    schedulePreset: "hourly",
    signalCategories: ["rwa", "tokenized_stock", "volume_growth", "holder_growth", "wallet_accumulation", "liquidity", "confidence"],
    strategyConfig: filters({
      assetCategory: "rwa",
      minimumLiquidityUsd: 50_000,
      minimumVolumeUsd: 10_000,
      volumeGrowthPercent: 25,
      holderGrowthPercent: 10,
      walletAccumulation: true,
      ageRange: { minHours: null, maxHours: null },
      pairAvailability: "any",
      pairFiMarket: "any",
      confidenceThreshold: 70,
    }),
  },
  {
    id: "pair-hunter",
    title: "Pair Hunter",
    description: "Look for assets that still need a PairFi market.",
    instructions: "Find Robinhood Chain assets with usable liquidity and volume that do not yet have a PairFi market.",
    schedulePreset: "every-6-hours",
    signalCategories: ["pair_availability", "pairfi_market", "liquidity", "volume", "confidence"],
    strategyConfig: filters({
      assetCategory: "any",
      minimumLiquidityUsd: 20_000,
      minimumVolumeUsd: 5_000,
      volumeGrowthPercent: null,
      holderGrowthPercent: null,
      walletAccumulation: false,
      ageRange: { minHours: null, maxHours: null },
      pairAvailability: "unpaired",
      pairFiMarket: "missing",
      confidenceThreshold: 60,
    }),
  },
  {
    id: "custom",
    title: "Custom Agent",
    description: "Start from your own instructions and a blank set of filters.",
    instructions: "Describe what this agent should watch on Robinhood Chain.",
    schedulePreset: "daily",
    signalCategories: SIGNAL_CATEGORIES,
    strategyConfig: filters({
      assetCategory: "any",
      minimumLiquidityUsd: null,
      minimumVolumeUsd: null,
      volumeGrowthPercent: null,
      holderGrowthPercent: null,
      walletAccumulation: false,
      ageRange: { minHours: null, maxHours: null },
      pairAvailability: "any",
      pairFiMarket: "any",
      confidenceThreshold: 50,
    }),
  },
];

const BY_ID = new Map(AGENT_TEMPLATES.map((template) => [template.id, template]));
const DB_TO_ID = new Map<string, TemplateId>(Object.entries(TEMPLATE_DB).map(([id, db]) => [db, id as TemplateId]));

export function getTemplate(id: TemplateId): AgentTemplate {
  const template = BY_ID.get(id);
  if (!template) throw new Error("Unknown agent template.");
  return { ...template, strategyConfig: cloneStrategy(template.strategyConfig), signalCategories: template.signalCategories };
}

export function templateDbValue(id: TemplateId): TemplateDb {
  return TEMPLATE_DB[id];
}

export function templateIdFromDb(value: string): TemplateId | null {
  return DB_TO_ID.get(value) ?? null;
}
