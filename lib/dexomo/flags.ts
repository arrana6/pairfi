/**
 * Live-trading gates. Defaults are off.
 * Phase 1 has no broadcaster: a true flag still cannot move funds.
 * The engine receives these booleans from the server; it does not trust the client.
 */

function envOn(name: string): boolean {
  const value = (process.env[name] ?? "").trim().toLowerCase();
  return value === "true" || value === "1" || value === "yes";
}

export type TradingFlags = {
  liveTradingRequested: boolean;
  autopilotLiveRequested: boolean;
};

export function tradingFlagsFromEnv(): TradingFlags {
  return {
    liveTradingRequested: envOn("DEXOMO_LIVE_TRADING_ENABLED"),
    autopilotLiveRequested: envOn("DEXOMO_AUTOPILOT_LIVE_ENABLED"),
  };
}

export const PHASE1_FLAGS_OFF: TradingFlags = {
  liveTradingRequested: false,
  autopilotLiveRequested: false,
};

/** Public description. `liveExecutionAvailable` is hard-false until a reviewed broadcaster exists. */
export function publicTradingFlags() {
  const flags = tradingFlagsFromEnv();
  return {
    product: "dexomo-foundations",
    branding: "PairFi",
    mode: "paper" as const,
    paperOnly: true as const,
    liveTradingRequested: flags.liveTradingRequested,
    autopilotLiveRequested: flags.autopilotLiveRequested,
    liveExecutionAvailable: false as const,
    autopilotLiveExecutionAvailable: false as const,
    phase: 1 as const,
  };
}

export function localDemoSessionAllowed(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  if ((process.env.DEXOMO_LOCAL_DEMO_SESSION ?? "").trim().toLowerCase() !== "true") return false;
  if ((process.env.NEXT_PUBLIC_ENABLE_DEV_WALLET ?? "").trim().toLowerCase() !== "true") return false;
  const chainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? "31337");
  return chainId === 31337;
}
