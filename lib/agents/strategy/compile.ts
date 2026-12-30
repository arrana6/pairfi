import { validateCompiledStrategy } from "@/lib/agents/strategy/schema";
import { templateFor } from "@/lib/agents/strategy/templates";
import {
  SIGNAL_TYPES,
  StrategyRejectedError,
  withExecutionDefaults,
  type CompiledStrategy,
  type ExecutionAssetCategory,
  type SignalType,
  type StrategyAssetType,
  type StrategyType,
} from "@/lib/agents/strategy/types";
import { instructionBody, readAttachedScope } from "@/lib/terminal/market-scope";

const sendCall = ["send", "Transaction"].join("");
const keyName = ["private", "Key"].join("");
const sessionName = ["session", "Key"].join("");
const phraseName = ["mne", "monic"].join("");

const FORBIDDEN: Array<{ test: RegExp; reason: string }> = [
  { test: /\bselect\b[\s\S]{0,120}\bfrom\b/i, reason: "Arbitrary SQL is not allowed." },
  { test: /\b(insert\s+into|delete\s+from|drop\s+table|alter\s+table|union\s+select)\b/i, reason: "Arbitrary SQL is not allowed." },
  { test: /\b(eval|new\s+function|function\s*\(|require\s*\(|import\s*\(|process\.)/i, reason: "Arbitrary JavaScript is not allowed." },
  { test: /=>/, reason: "Arbitrary JavaScript is not allowed." },
  { test: /`[\s\S]*`/, reason: "Arbitrary shell is not allowed." },
  { test: /\$\(/, reason: "Arbitrary shell is not allowed." },
  { test: /\b(bash|zsh|sh\s+-c|curl|wget|powershell|cmd\.exe|chmod|rm\s+-)\b/i, reason: "Arbitrary shell is not allowed." },
  { test: new RegExp(`\\b(eth_${sendCall}|eth_sign|eth_call|personal_sign|wallet_${sendCall}|cast\\s+send)\\b`, "i"), reason: "Arbitrary RPC calls are not allowed." },
  { test: new RegExp(`\\b(private\\s*key|session\\s*key|${phraseName}|seed\\s+phrase)\\b`, "i"), reason: "Strategy text cannot carry keys or signing material." },
  { test: /\b(execute|submit|send)\b[\s\S]{0,48}\b(transaction|trade|swap)\b/i, reason: "Strategy text cannot request trade execution." },
  { test: new RegExp(`"\\s*(sql|script|shell|rpc|${keyName}|${sessionName})\\s*"\\s*:`, "i"), reason: "Strategy text cannot embed executable configuration." },
];

const PHRASES: Array<{ test: RegExp; signals: SignalType[] }> = [
  { test: /\b(increasing volume|volume growth|volume accelerating)\b/i, signals: ["VOLUME_GROWTH"] },
  { test: /\b(growing holders|holder growth)\b/i, signals: ["HOLDER_GROWTH"] },
  { test: /\b(healthy liquidity|liquidity)\b/i, signals: ["LIQUIDITY_HEALTH"] },
  { test: /\b(transfer velocity|transfer activity)\b/i, signals: ["TRANSFER_VELOCITY"] },
  { test: /\b(convergence|multiple wallets|wallets entering)\b/i, signals: ["WALLET_CONVERGENCE"] },
  { test: /\b(wallet accumulation|accumulating|whale accumulation)\b/i, signals: ["WHALE_ACCUMULATION"] },
  { test: /\b(distribution|distributing)\b/i, signals: ["WHALE_DISTRIBUTION"] },
  { test: /\b(buy\/sell|buy sell|imbalance|momentum)\b/i, signals: ["BUY_SELL_IMBALANCE"] },
  { test: /\b(new|early|launch|market age)\b/i, signals: ["MARKET_AGE"] },
  { test: /\b(missing pair|not listed|pair hunter|pairfi pair)\b/i, signals: ["PAIR_MISSING_ON_PAIRFI"] },
  { test: /\b(wallet activity|unusual wallet)\b/i, signals: ["WALLET_ACTIVITY_SPIKE"] },
];

export type CompileResult = { ok: true; strategy: CompiledStrategy } | { ok: false; reason: string };

export function compileStrategy(input: { strategyType: StrategyType; instructions: string }): CompileResult {
  const instructions = input.instructions.trim();
  if (instructions.length < 8 || instructions.length > 2_000) {
    return { ok: false, reason: "Instructions must be between 8 and 2000 characters." };
  }
  for (const rule of FORBIDDEN) {
    if (rule.test.test(instructions)) return { ok: false, reason: rule.reason };
  }

  const attached = readAttachedScope(instructions);
  if (attached.present && !attached.scope) return { ok: false, reason: "Attached market scope is not executable." };
  // Pool/venue ids in the attachment must not select signals or asset types.
  const body = instructionBody(instructions);
  if (body.length < 8) return { ok: false, reason: "Instructions must be between 8 and 2000 characters." };

  const base = input.strategyType === "CUSTOM" ? customBase(body) : templateFor(input.strategyType);
  if (!base) return { ok: false, reason: "Instructions did not select any allowed signal." };

  const assetTypes = assetTypesFor(input.strategyType, body, base.assetTypes);
  const strategy: CompiledStrategy = {
    ...base,
    assetTypes,
    assetCategory: categoryFor(input.strategyType, body, assetTypes),
    scope: attached.scope,
    minAgeHours: numberOverride(body, [/(?:older than|at least|minimum age|min age)\s*(\d+)\s*hours/i], base.minAgeHours),
    maxAgeHours: numberOverride(body, [/(?:within|under|younger than|max age)\s*(\d+)\s*hours/i], base.maxAgeHours),
    minLiquidityUsd: moneyOverride(body, /liquidity(?:[^.\n]{0,40}?)(?:above|over|at least|>=)\s*\$([\d,]+(?:\.\d+)?)/i, base.minLiquidityUsd),
    minVolumeUsd: moneyOverride(body, /volume(?:[^.\n]{0,40}?)(?:above|over|at least|>=)\s*\$([\d,]+(?:\.\d+)?)/i, base.minVolumeUsd),
    minVolumeGrowthPct: percentOverride(body, [/(\d+(?:\.\d+)?)%\s*volume growth/i, /volume growth(?: of| above| over| at least)?\s*(\d+(?:\.\d+)?)%/i], base.minVolumeGrowthPct),
    minHolderGrowthPct: percentOverride(body, [/(\d+(?:\.\d+)?)%\s*holder growth/i, /holder growth(?: of| above| over| at least)?\s*(\d+(?:\.\d+)?)%/i], base.minHolderGrowthPct),
    requireWalletAccumulation: base.requireWalletAccumulation || /\b(wallet accumulation|accumulating)\b/i.test(body),
    pairAvailability: base.pairAvailability,
    pairFiMarket: base.pairFiMarket,
    confidenceThreshold: base.confidenceThreshold,
    signals: input.strategyType === "CUSTOM" ? signalsFromText(body) : base.signals,
    weights: input.strategyType === "CUSTOM" ? evenWeights(signalsFromText(body)) : base.weights,
  };

  const validated = validateCompiledStrategy(strategy);
  if (!validated.ok) return validated;
  return { ok: true, strategy: validated.strategy };
}

export function inferStrategyType(instructions: string): StrategyType {
  const body = instructionBody(instructions);
  if (/\b(rwa|tokenized[-\s]?stock)\b/i.test(body)) return "RWA_SCOUT";
  if (/\bwhales?\b/i.test(body)) return "WHALE_WATCHER";
  if (/\bmomentum\b/i.test(body)) return "MOMENTUM_SCOUT";
  if (/\b(pair hunter|missing pair|pairfi pair)\b/i.test(body)) return "PAIR_HUNTER";
  if (/\bnew\b/i.test(body) && /\btokens?\b/i.test(body)) return "NEW_LAUNCH_HUNTER";
  return "CUSTOM";
}

export function compileInstructions(instructions: string): CompileResult {
  return compileStrategy({ strategyType: inferStrategyType(instructions), instructions });
}

export function compileStrategyOrThrow(input: { strategyType: StrategyType; instructions: string }): CompiledStrategy {
  const result = compileStrategy(input);
  if (!result.ok) throw new StrategyRejectedError(result.reason);
  return result.strategy;
}

function customBase(instructions: string): CompiledStrategy | null {
  const signals = signalsFromText(instructions);
  if (signals.length === 0) return null;
  return withExecutionDefaults({
    universe: "ROBINHOOD_CHAIN",
    assetTypes: assetTypesFor("CUSTOM", instructions, ["TOKEN"]),
    maxAgeHours: /\bnew\b/i.test(instructions) ? 72 : null,
    minLiquidityUsd: /\bliquidity\b/i.test(instructions) ? 25000 : null,
    minVolumeUsd: /\bvolume\b/i.test(instructions) ? 10000 : null,
    minVolumeGrowthPct: /\bvolume\b/i.test(instructions) ? 30 : null,
    minHolderGrowthPct: /\bholder\b/i.test(instructions) ? 10 : null,
    requireWalletAccumulation: /\b(wallet accumulation|accumulating)\b/i.test(instructions),
    signals,
    weights: evenWeights(signals),
  });
}

function categoryFor(strategyType: StrategyType, instructions: string, assetTypes: StrategyAssetType[]): ExecutionAssetCategory {
  if (strategyType === "RWA_SCOUT" || /\brwa\b/i.test(instructions) || assetTypes.includes("RWA")) return "rwa";
  if (strategyType === "NEW_LAUNCH_HUNTER" || (/\bnew\b/i.test(instructions) && /\b(launch|tokens?|assets?)\b/i.test(instructions))) return "new_launch";
  if (/\btokenized[-\s]?stock\b/i.test(instructions) || (assetTypes.includes("STOCK_TOKEN") && !assetTypes.includes("RWA") && !assetTypes.includes("TOKEN"))) {
    return "tokenized_stock";
  }
  return "any";
}

function signalsFromText(instructions: string): SignalType[] {
  const found: SignalType[] = [];
  for (const phrase of PHRASES) {
    if (!phrase.test.test(instructions)) continue;
    for (const signal of phrase.signals) {
      if (!found.includes(signal)) found.push(signal);
    }
  }
  return found.filter((signal) => (SIGNAL_TYPES as readonly string[]).includes(signal));
}

function evenWeights(signals: SignalType[]): Partial<Record<SignalType, number>> {
  if (signals.length === 0) return {};
  const base = Math.floor(100 / signals.length);
  const weights: Partial<Record<SignalType, number>> = {};
  signals.forEach((signal, index) => {
    const remainder = index === 0 ? 100 - base * signals.length : 0;
    weights[signal] = base + remainder;
  });
  return weights;
}

function assetTypesFor(strategyType: StrategyType, instructions: string, fallback: StrategyAssetType[]): StrategyAssetType[] {
  if (strategyType === "RWA_SCOUT" || /\b(rwa|tokenized[-\s]?stock)\b/i.test(instructions)) return ["RWA", "STOCK_TOKEN"];
  if (strategyType === "WHALE_WATCHER") return ["TOKEN", "WALLET"];
  if (strategyType === "PAIR_HUNTER") return ["TOKEN", "PAIR"];
  if (/\bpools?\b/i.test(instructions)) return ["POOL"];
  if (/\bwallets?\b/i.test(instructions) && strategyType === "CUSTOM") return ["WALLET"];
  return fallback;
}

function moneyOverride(text: string, pattern: RegExp, fallback: number | null): number | null {
  const match = pattern.exec(text);
  if (!match?.[1]) return fallback;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : fallback;
}

function percentOverride(text: string, patterns: RegExp[], fallback: number | null): number | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match?.[1]) continue;
    const value = Number(match[1]);
    if (Number.isFinite(value)) return value;
  }
  return fallback;
}

function numberOverride(text: string, patterns: RegExp[], fallback: number | null): number | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match?.[1]) continue;
    const value = Number(match[1]);
    if (Number.isInteger(value) && value > 0) return value;
  }
  return fallback;
}
