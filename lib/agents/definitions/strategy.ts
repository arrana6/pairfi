import type { ValidationResult } from "@/lib/agents/definitions/schedule";
import { executionConfigIssues } from "@/lib/agents/strategy/executable-config";
import { readAttachedScope } from "@/lib/terminal/market-scope";

export const ASSET_CATEGORIES = ["any", "crypto", "rwa", "tokenized_stock", "stablecoin", "new_launch"] as const;
export const PAIR_AVAILABILITY = ["any", "paired", "unpaired"] as const;
export const PAIRFI_MARKET = ["any", "exists", "missing"] as const;

export type AssetCategory = (typeof ASSET_CATEGORIES)[number];
export type PairAvailability = (typeof PAIR_AVAILABILITY)[number];
export type PairFiMarket = (typeof PAIRFI_MARKET)[number];

export type AgeRange = {
  minHours: number | null;
  maxHours: number | null;
};

export type StrategyConfig = {
  assetCategory: AssetCategory;
  minimumLiquidityUsd: number | null;
  minimumVolumeUsd: number | null;
  volumeGrowthPercent: number | null;
  holderGrowthPercent: number | null;
  walletAccumulation: boolean;
  ageRange: AgeRange;
  pairAvailability: PairAvailability;
  pairFiMarket: PairFiMarket;
  confidenceThreshold: number;
};

export const ASSET_CATEGORY_OPTIONS: readonly { value: AssetCategory; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "crypto", label: "Crypto" },
  { value: "rwa", label: "RWA" },
  { value: "tokenized_stock", label: "Tokenized stock" },
  { value: "stablecoin", label: "Stablecoin" },
  { value: "new_launch", label: "New launch" },
];

export const PAIR_AVAILABILITY_OPTIONS: readonly { value: PairAvailability; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "paired", label: "Paired" },
  { value: "unpaired", label: "Unpaired" },
];

export const PAIRFI_MARKET_OPTIONS: readonly { value: PairFiMarket; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "exists", label: "Exists" },
  { value: "missing", label: "Missing" },
];

const STRATEGY_KEYS = [
  "assetCategory",
  "minimumLiquidityUsd",
  "minimumVolumeUsd",
  "volumeGrowthPercent",
  "holderGrowthPercent",
  "walletAccumulation",
  "ageRange",
  "pairAvailability",
  "pairFiMarket",
  "confidenceThreshold",
] as const;

const BLOCKED_KEYS = new Set(["sql", "query", "code", "cron", "script", "statement"]);

export type StrategyCompilation = {
  valid: boolean;
  issues: readonly string[];
  /** Agent C owns compilation. This layer never produces a query. */
  query: null;
};

export interface StrategyCompiler {
  compile(input: { instructions: string; strategyConfig: StrategyConfig }): StrategyCompilation;
}

function optionLabel<T extends string>(options: readonly { value: T; label: string }[], value: T): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function readNullableNumber(value: unknown, label: string, issues: string[], maximum: number): number | null {
  if (value == null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > maximum) {
    issues.push(`${label} must be a number from 0 to ${maximum}.`);
    return null;
  }
  return value;
}

function member<T extends string>(value: unknown, allowed: readonly T[], label: string, issues: string[]): T | null {
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return value as T;
  issues.push(`Choose a valid ${label}.`);
  return null;
}

export function parseStrategyConfig(input: unknown): ValidationResult<StrategyConfig> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, issues: ["Strategy configuration must be a set of filters."] };
  }
  const record = input as Record<string, unknown>;
  const issues: string[] = [];
  for (const key of Object.keys(record)) {
    if (BLOCKED_KEYS.has(key.toLowerCase())) {
      issues.push("Strategy configuration cannot include executable code.");
      continue;
    }
    if (!(STRATEGY_KEYS as readonly string[]).includes(key)) issues.push(`Unknown strategy filter: ${key}.`);
  }
  const assetCategory = member(record.assetCategory, ASSET_CATEGORIES, "asset category", issues);
  const pairAvailability = member(record.pairAvailability, PAIR_AVAILABILITY, "pair availability", issues);
  const pairFiMarket = member(record.pairFiMarket, PAIRFI_MARKET, "PairFi market existence", issues);
  const minimumLiquidityUsd = readNullableNumber(record.minimumLiquidityUsd, "Minimum liquidity", issues, 1_000_000_000_000);
  const minimumVolumeUsd = readNullableNumber(record.minimumVolumeUsd, "Minimum volume", issues, 1_000_000_000_000);
  const volumeGrowthPercent = readNullableNumber(record.volumeGrowthPercent, "Volume growth", issues, 100_000);
  const holderGrowthPercent = readNullableNumber(record.holderGrowthPercent, "Holder growth", issues, 100_000);
  if (typeof record.walletAccumulation !== "boolean") issues.push("Wallet accumulation must be on or off.");
  const age = record.ageRange;
  let ageRange: AgeRange = { minHours: null, maxHours: null };
  if (!age || typeof age !== "object" || Array.isArray(age)) {
    issues.push("Age range must include a minimum and maximum.");
  } else {
    const ageRecord = age as Record<string, unknown>;
    for (const key of Object.keys(ageRecord)) {
      if (BLOCKED_KEYS.has(key.toLowerCase())) issues.push("Strategy configuration cannot include executable code.");
      else if (key !== "minHours" && key !== "maxHours") issues.push(`Unknown age range filter: ${key}.`);
    }
    ageRange = {
      minHours: readNullableNumber(ageRecord.minHours, "Minimum age", issues, 100_000),
      maxHours: readNullableNumber(ageRecord.maxHours, "Maximum age", issues, 100_000),
    };
    if (ageRange.minHours != null && ageRange.maxHours != null && ageRange.minHours > ageRange.maxHours) {
      issues.push("Minimum age cannot exceed maximum age.");
    }
  }
  const confidence = record.confidenceThreshold;
  if (typeof confidence !== "number" || !Number.isInteger(confidence) || confidence < 0 || confidence > 100) {
    issues.push("Confidence threshold must be a whole number from 0 to 100.");
  }
  if (issues.length || !assetCategory || !pairAvailability || !pairFiMarket || typeof record.walletAccumulation !== "boolean" || typeof confidence !== "number") {
    return { ok: false, issues };
  }
  return {
    ok: true,
    value: {
      assetCategory,
      minimumLiquidityUsd,
      minimumVolumeUsd,
      volumeGrowthPercent,
      holderGrowthPercent,
      walletAccumulation: record.walletAccumulation,
      ageRange,
      pairAvailability,
      pairFiMarket,
      confidenceThreshold: confidence,
    },
  };
}

export function cloneStrategy(config: StrategyConfig): StrategyConfig {
  return { ...config, ageRange: { ...config.ageRange } };
}

export function compileStrategyPlaceholder(config: StrategyConfig, instructions: string): StrategyCompilation {
  const parsed = parseStrategyConfig(config);
  const issues = parsed.ok ? [] : [...parsed.issues];
  if (instructions.trim().length === 0) issues.push("Instructions are required.");
  if (parsed.ok) issues.push(...executionConfigIssues(parsed.value, readAttachedScope(instructions)));
  return { valid: issues.length === 0, issues, query: null };
}

export const placeholderStrategyCompiler: StrategyCompiler = {
  compile(input) {
    return compileStrategyPlaceholder(input.strategyConfig, input.instructions);
  },
};

export function describeStrategy(config: StrategyConfig): { label: string; value: string }[] {
  return [
    { label: "Asset category", value: optionLabel(ASSET_CATEGORY_OPTIONS, config.assetCategory) },
    { label: "Minimum liquidity", value: formatUsd(config.minimumLiquidityUsd) },
    { label: "Minimum volume", value: formatUsd(config.minimumVolumeUsd) },
    { label: "Volume growth", value: formatPercent(config.volumeGrowthPercent) },
    { label: "Holder growth", value: formatPercent(config.holderGrowthPercent) },
    { label: "Wallet accumulation", value: config.walletAccumulation ? "On" : "Off" },
    { label: "Age range", value: formatAge(config.ageRange) },
    { label: "Pair availability", value: optionLabel(PAIR_AVAILABILITY_OPTIONS, config.pairAvailability) },
    { label: "PairFi market existence", value: optionLabel(PAIRFI_MARKET_OPTIONS, config.pairFiMarket) },
    { label: "Confidence threshold", value: String(config.confidenceThreshold) },
  ];
}

function formatUsd(value: number | null): string {
  if (value == null) return "Any";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
}

function formatPercent(value: number | null): string {
  if (value == null) return "Any";
  return `${value}%`;
}

function formatAge(range: AgeRange): string {
  if (range.minHours == null && range.maxHours == null) return "Any";
  if (range.minHours != null && range.maxHours != null) return `${range.minHours}–${range.maxHours} hours`;
  if (range.minHours != null) return `At least ${range.minHours} hours`;
  return `Up to ${range.maxHours} hours`;
}
