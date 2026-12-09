import type { TradingExperience } from "@/lib/dexomo/records";

/**
 * Predefined strategies only. Clients cannot submit strategy logic.
 * Auto Pilot V1 does not snipe launches, use leverage, borrow, or accept arbitrary AI strategies.
 */

export type StrategyDefinition = {
  id: string;
  version: number;
  experience: Extract<TradingExperience, "AGENT" | "AUTOPILOT">;
  name: string;
  summary: string;
};

export const STRATEGIES: readonly StrategyDefinition[] = [
  {
    id: "verified-liquidity-dca",
    version: 1,
    experience: "AUTOPILOT",
    name: "Verified-liquidity DCA",
    summary:
      "Paper-only buys into pools that pass the current liquidity checklist. New launches, unverified quotes, and pools with missing or stale evidence are skipped. No leverage, borrowing, or sniping.",
  },
  {
    id: "agent-prepared-limit",
    version: 1,
    experience: "AGENT",
    name: "Agent prepared limit",
    summary:
      "Prepares a paper order from the eligibility report. The paper ledger changes only after the wallet owner approves that specific proposal. The agent cannot invent a strategy or send a transaction.",
  },
] as const;

export function findStrategy(id: string, version: number): StrategyDefinition | null {
  return STRATEGIES.find((item) => item.id === id && item.version === version) ?? null;
}
