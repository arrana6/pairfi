import { compileStrategy, inferStrategyType } from "@/lib/agents/strategy/compile";
import { productTemplateId, strategyConfigFromCompiled } from "@/lib/agents/strategy/from-definition";
import type { CompiledStrategy, SignalType, StrategyType } from "@/lib/agents/strategy/types";
import type { StrategyConfig } from "@/lib/agents/definitions/strategy";
import type { TemplateId } from "@/lib/agents/definitions/types";
import { withMarketScope, type MarketScope } from "@/lib/terminal/market-scope";

export const SIGNAL_COPY: Record<SignalType, string> = {
  VOLUME_GROWTH: "Volume growth",
  LIQUIDITY_HEALTH: "Liquidity health",
  HOLDER_GROWTH: "Holder growth",
  TRANSFER_VELOCITY: "Transfer velocity",
  WHALE_ACCUMULATION: "Whale accumulation",
  WHALE_DISTRIBUTION: "Whale distribution",
  BUY_SELL_IMBALANCE: "Buy/sell imbalance",
  MARKET_AGE: "Market age",
  PAIR_MISSING_ON_PAIRFI: "Pair missing on DEXOMO",
  WALLET_ACTIVITY_SPIKE: "Wallet activity",
  WALLET_CONVERGENCE: "Wallet convergence",
};

const SUPPORTED_PHRASES = [
  "volume growth",
  "holder growth",
  "liquidity",
  "wallet accumulation",
  "wallet convergence",
  "distribution",
  "momentum",
  "market age",
];

export type InstructionPreview = {
  ok: boolean;
  strategyType: StrategyType | null;
  templateId: TemplateId | null;
  signals: SignalType[];
  signalLabels: string[];
  strategyConfig: StrategyConfig | null;
  gaps: string[];
  reason: string | null;
};

export function previewInstruction(text: string, scope: MarketScope | null): InstructionPreview {
  const instructions = withMarketScope(text, scope);
  const strategyType = inferStrategyType(instructions);
  const compiled = compileStrategy({ strategyType, instructions });
  const gaps = gapNotes(text, compiled.ok ? compiled.strategy : null);
  if (!compiled.ok) {
    return {
      ok: false,
      strategyType,
      templateId: null,
      signals: [],
      signalLabels: [],
      strategyConfig: null,
      gaps,
      reason: compiled.reason,
    };
  }
  return {
    ok: true,
    strategyType,
    templateId: productTemplateId(strategyType),
    signals: compiled.strategy.signals,
    signalLabels: compiled.strategy.signals.map((signal) => SIGNAL_COPY[signal]),
    strategyConfig: strategyConfigFromCompiled(compiled.strategy),
    gaps,
    reason: null,
  };
}

function gapNotes(text: string, strategy: CompiledStrategy | null): string[] {
  const notes: string[] = [];
  const signals = new Set(strategy?.signals ?? []);
  if (/\b(social|sentiment|twitter|telegram|discord)\b/i.test(text)) {
    notes.push("Social and sentiment signals are not available.");
  }
  if (/\b(15m|15-minute|15 minute)\b/i.test(text)) {
    notes.push("A 15-minute rule is not a supported signal. Schedules use the existing presets.");
  }
  if (/\b(doubles|doubling|double)\b/i.test(text) && !signals.has("VOLUME_GROWTH")) {
    notes.push("Doubling is not a supported condition.");
  }
  if (/\bvolume\b/i.test(text) && !signals.has("VOLUME_GROWTH")) {
    notes.push("This wording does not select volume growth. The compiler accepts “volume growth”, “increasing volume”, or “volume accelerating”.");
  }
  if (/\b(drop|drops|dropping)\b/i.test(text)) {
    notes.push("A drop threshold is not a supported filter.");
  }
  if (/\b(risk score|safety score)\b/i.test(text)) {
    notes.push("A risk score is not available.");
  }
  if (/\bprice\b/i.test(text) && !signals.has("BUY_SELL_IMBALANCE")) {
    notes.push("A price-rise rule is not a supported signal.");
  }
  if (/\b(sell|selling)\b/i.test(text) && !signals.has("WHALE_DISTRIBUTION")) {
    notes.push("Selling is not selected unless the wording matches wallet distribution.");
  }
  if (strategy && strategy.signals.length > 0 && /\bwhales?\b/i.test(text)) {
    notes.push("The word “whale” selects the existing Whale Watcher signals. It does not add a separate selling-while-price-rises rule.");
  }
  return notes;
}

export function supportedPhraseHint(): string {
  return `Supported phrases include ${SUPPORTED_PHRASES.join(", ")}.`;
}
