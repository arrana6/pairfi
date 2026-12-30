import { formatMetric, type AgentSignal, type OpportunityReasoning, type SignalType } from "@/lib/agents/strategy/types";

const MISSING_LABEL: Record<SignalType, string> = {
  VOLUME_GROWTH: "volume growth unavailable",
  LIQUIDITY_HEALTH: "liquidity unavailable",
  HOLDER_GROWTH: "holder growth unavailable",
  TRANSFER_VELOCITY: "transfer velocity unavailable",
  WHALE_ACCUMULATION: "wallet accumulation unavailable",
  WHALE_DISTRIBUTION: "wallet distribution unavailable",
  BUY_SELL_IMBALANCE: "buy/sell counts unavailable",
  MARKET_AGE: "market age unavailable",
  PAIR_MISSING_ON_PAIRFI: "DEXOMO listing unavailable",
  WALLET_CONVERGENCE: "wallet convergence unavailable",
  WALLET_ACTIVITY_SPIKE: "wallet activity unavailable",
};

export function explainOpportunity(score: number | null, signals: AgentSignal[]): OpportunityReasoning {
  const reasons: string[] = [];
  const missing: string[] = [];
  for (const signal of signals) {
    if (!signal.available || signal.value == null) {
      missing.push(MISSING_LABEL[signal.type]);
      continue;
    }
    const line = reasonLine(signal);
    if (line) reasons.push(line);
  }
  if (!missing.includes("external sentiment unavailable")) missing.push("external sentiment unavailable");
  return {
    opportunityScore: score,
    headline: score == null ? "Opportunity score: unavailable" : `Opportunity score: ${score}`,
    reasons,
    missing,
    evidence: signals,
  };
}

function reasonLine(signal: AgentSignal): string | null {
  if (signal.value == null || !Number.isFinite(signal.value)) return null;
  const metric = formatMetric(signal.value);
  switch (signal.type) {
    case "HOLDER_GROWTH":
      if (signal.evidence.coverage === "partial") {
        return signal.value >= 0
          ? `Observed holder growth of +${metric}% in the indexed window.`
          : `Observed holder growth of ${metric}% in the indexed window.`;
      }
      return signal.value >= 0 ? `holder growth +${metric}%` : `holder growth ${metric}%`;
    case "LIQUIDITY_HEALTH":
      return signal.normalizedScore >= 100 ? "liquidity healthy" : `liquidity $${metric}`;
    case "VOLUME_GROWTH":
      const windowLabel = typeof signal.evidence.window === "string" ? signal.evidence.window : "24h";
      return signal.value > 0 ? `${windowLabel} volume accelerating` : `${windowLabel} volume growth ${metric}%`;
    case "WHALE_ACCUMULATION":
      if (signal.evidence.coverage === "partial") {
        return signal.value > 0
          ? "Observed net wallet accumulation in the indexed window."
          : "No net wallet accumulation was observed in the indexed window.";
      }
      return `${metric} observed wallets accumulating`;
    case "WHALE_DISTRIBUTION":
      if (signal.evidence.coverage === "partial") {
        return signal.value > 0
          ? "Observed net wallet distribution in the indexed window."
          : "No net wallet distribution was observed in the indexed window.";
      }
      return `${metric} observed wallets distributing`;
    case "TRANSFER_VELOCITY":
      return `transfer velocity ${metric}`;
    case "BUY_SELL_IMBALANCE":
      return `buy/sell imbalance ${metric}`;
    case "MARKET_AGE":
      return `market age ${metric}h`;
    case "PAIR_MISSING_ON_PAIRFI":
      return signal.value > 0 ? "pair missing on DEXOMO" : "pair already listed on DEXOMO";
    case "WALLET_CONVERGENCE":
      return `${metric} observed addresses with positive net inflow into the same asset; common ownership is unknown.`;
    case "WALLET_ACTIVITY_SPIKE":
      return signal.value > 0 ? "wallet activity spike" : "wallet activity quiet";
    default:
      return null;
  }
}
