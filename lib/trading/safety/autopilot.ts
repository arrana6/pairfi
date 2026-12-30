/**
 * Autopilot architecture preparation. Live and autonomous execution stay off.
 * This module can only assemble a refused live decision or a paper-only plan.
 */
import { authorizeTrading, type TradingAuthorizationDecision, type TradingAuthorizationInput } from "./authorize";
import { LIVE_TRADING_ENABLED, refuseLiveTransaction } from "./live-gate";

export const AUTOPILOT_ENABLED = false;

export const AUTOPILOT_REASON = {
  AUTOPILOT_DISABLED: "AUTOPILOT_DISABLED",
  AUTOPILOT_LIVE_FORBIDDEN: "AUTOPILOT_LIVE_FORBIDDEN",
  AUTOPILOT_PAPER_ONLY: "AUTOPILOT_PAPER_ONLY",
} as const;

export type AutopilotIntent = {
  requestedMode: "live" | "paper";
  activate?: boolean;
  authorization: TradingAuthorizationInput;
};

export type AutopilotDecision = {
  autopilotEnabled: false;
  liveExecution: false;
  paperPlanAllowed: boolean;
  authorization: TradingAuthorizationDecision;
  reasons: { code: string; message: string }[];
};

export function evaluateAutopilotIntent(intent: AutopilotIntent): AutopilotDecision {
  const reasons: { code: string; message: string }[] = [];

  if (AUTOPILOT_ENABLED !== false || intent.activate === true || intent.requestedMode === "live" || LIVE_TRADING_ENABLED !== false) {
    reasons.push({
      code: AUTOPILOT_REASON.AUTOPILOT_DISABLED,
      message: "Autopilot is disabled. No autonomous or live order will be created.",
    });
  }

  if (intent.authorization.eligibilityPolicy === "testnet-engineering" && intent.requestedMode === "live") {
    reasons.push({
      code: AUTOPILOT_REASON.AUTOPILOT_LIVE_FORBIDDEN,
      message: "Autopilot cannot use testnet engineering eligibility for live execution.",
    });
  }

  if (intent.requestedMode === "live" || intent.activate === true) {
    reasons.push({
      code: AUTOPILOT_REASON.AUTOPILOT_LIVE_FORBIDDEN,
      message: "Autopilot cannot sign, submit, or transfer funds.",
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
  });

  const paperPlanAllowed =
    intent.requestedMode === "paper" &&
    intent.activate !== true &&
    authorization.authorized &&
    authorization.liveAuthorized === false;

  if (paperPlanAllowed) {
    reasons.push({
      code: AUTOPILOT_REASON.AUTOPILOT_PAPER_ONLY,
      message: "Only a paper plan may be prepared. Live execution remains disabled.",
    });
  }

  return {
    autopilotEnabled: false,
    liveExecution: false,
    paperPlanAllowed,
    authorization,
    reasons,
  };
}
