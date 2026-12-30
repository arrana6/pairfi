/**
 * Offline trading-agent planner. Suggestions stay paper-only and must pass the
 * same manual-trading safety controls. The agent cannot sign, submit, or
 * bypass eligibility, consent, freshness, slippage, or emergency stops.
 */
import { evaluateAutopilotIntent, type AutopilotDecision } from "./autopilot";
import { authorizeTrading, type TradingAuthorizationInput } from "./authorize";
import { LIVE_TRADING_ENABLED, refuseLiveTransaction } from "./live-gate";

export const TRADING_AGENT_AUTHORITY = {
  canExecute: false,
  canPrepareTransaction: false,
  canSign: false,
  canSubmit: false,
  canBypassManualSafety: false,
} as const;

export type OfflineTradingAgentIntent = {
  requestedMode: "live" | "paper";
  activate?: boolean;
  bypassManualSafety?: boolean;
  authorization: TradingAuthorizationInput;
};

export type OfflineTradingAgentDecision = {
  authority: typeof TRADING_AGENT_AUTHORITY;
  liveExecution: false;
  unsignedPlanPrepared: false;
  paperPlanAllowed: boolean;
  autopilot: AutopilotDecision;
  reasons: { code: string; message: string }[];
};

export function evaluateOfflineTradingAgent(intent: OfflineTradingAgentIntent): OfflineTradingAgentDecision {
  const reasons: { code: string; message: string }[] = [];

  if (
    TRADING_AGENT_AUTHORITY.canExecute !== false ||
    TRADING_AGENT_AUTHORITY.canPrepareTransaction !== false ||
    TRADING_AGENT_AUTHORITY.canSign !== false ||
    TRADING_AGENT_AUTHORITY.canSubmit !== false ||
    TRADING_AGENT_AUTHORITY.canBypassManualSafety !== false ||
    LIVE_TRADING_ENABLED !== false
  ) {
    reasons.push({
      code: "TRADING_AGENT_DISABLED",
      message: "The trading agent cannot execute, sign, or submit.",
    });
  }

  if (intent.authorization.eligibilityPolicy === "testnet-engineering" && intent.authorization.eligibility.chainId === 4663) {
    reasons.push({
      code: "TESTNET_ENGINEERING_ON_MAINNET",
      message: "The trading agent cannot use testnet engineering eligibility on mainnet.",
    });
  }

  if (intent.requestedMode === "live" || intent.activate === true || intent.bypassManualSafety === true) {
    reasons.push({
      code: "TRADING_AGENT_LIVE_FORBIDDEN",
      message: "The trading agent cannot bypass manual safety controls or create a live order.",
    });
    try {
      refuseLiveTransaction(intent);
    } catch {
      // Refusal is the successful outcome.
    }
  }

  const authorization = authorizeTrading({
    ...intent.authorization,
    mode: intent.requestedMode === "live" ? "live" : "simulation",
    bypass: intent.bypassManualSafety === true || intent.authorization.bypass === true,
  });

  const autopilot = evaluateAutopilotIntent({
    requestedMode: intent.requestedMode,
    activate: intent.activate,
    authorization: {
      ...intent.authorization,
      bypass: intent.bypassManualSafety === true || intent.authorization.bypass === true,
    },
  });

  const paperPlanAllowed =
    intent.requestedMode === "paper" &&
    intent.activate !== true &&
    intent.bypassManualSafety !== true &&
    authorization.authorized &&
    autopilot.paperPlanAllowed &&
    authorization.liveAuthorized === false;

  if (!authorization.authorized) {
    reasons.push(...authorization.reasons);
  }

  return {
    authority: TRADING_AGENT_AUTHORITY,
    liveExecution: false,
    unsignedPlanPrepared: false,
    paperPlanAllowed,
    autopilot,
    reasons,
  };
}
