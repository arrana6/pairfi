import { clampScore, type AgentSignal } from "@/lib/agents/strategy/types";

/** Weighted average of available strategy signals. Missing signals are omitted, not invented. */
export function scoreSignals(signals: AgentSignal[]): number | null {
  const usable = signals.filter((signal) => signal.available && signal.weight > 0);
  if (usable.length === 0) return null;
  let weighted = 0;
  let weight = 0;
  for (const signal of usable) {
    const direction = signal.type === "WHALE_DISTRIBUTION" ? -1 : 1;
    weighted += direction * signal.normalizedScore * signal.weight;
    weight += signal.weight;
  }
  if (weight <= 0) return null;
  return clampScore(weighted / weight);
}
