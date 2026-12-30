/**
 * Deterministic simulation-only risk checks.
 *
 * Orders are rejected until an explicit simulation configuration is supplied.
 * This module never builds, signs, or broadcasts a transaction.
 */
import { parsePlain } from "@/lib/decimal-plain";
import { addAmounts, cmpPrice } from "@/lib/discovery/pricing";
import { LIVE_TRADING_ENABLED, refuseLiveTransaction } from "./live-gate";

export const PAPER_REASON = {
  SIMULATION_UNCONFIGURED: "SIMULATION_UNCONFIGURED",
  ACCOUNT_UNAVAILABLE: "ACCOUNT_UNAVAILABLE",
  INVALID_ORDER: "INVALID_ORDER",
  ORDER_SIZE_EXCEEDED: "ORDER_SIZE_EXCEEDED",
  EXPOSURE_EXCEEDED: "EXPOSURE_EXCEEDED",
  DAILY_LOSS_LIMIT: "DAILY_LOSS_LIMIT",
  INSUFFICIENT_SIMULATED_BALANCE: "INSUFFICIENT_SIMULATED_BALANCE",
  EMERGENCY_PAUSE: "EMERGENCY_PAUSE",
  KILL_SWITCH: "KILL_SWITCH",
  STALE_OR_INVALID_MARKET: "STALE_OR_INVALID_MARKET",
  LIVE_EXECUTION_FORBIDDEN: "LIVE_EXECUTION_FORBIDDEN",
} as const;

export type PaperReasonCode = (typeof PAPER_REASON)[keyof typeof PAPER_REASON];

export type PaperReason = {
  code: PaperReasonCode;
  message: string;
};

export type SimulationRiskConfig = {
  maxOrderNotionalUsd: string;
  maxPositionNotionalUsd: string;
  maxDailyRealizedLossUsd: string;
  marketMaxAgeMs: number;
};

export type SimulationAccount = {
  balanceUsd: string;
  openPositionUsd: string;
  realizedLossTodayUsd: string;
};

export type SimulationControls = {
  paused: boolean;
  killed: boolean;
};

export type MarketQuote = {
  marketId: string;
  quotedAt: Date | null;
  valid: boolean;
};

export type PaperOrderInput = {
  config: SimulationRiskConfig | null;
  account: SimulationAccount | null;
  controls: SimulationControls;
  quote: MarketQuote | null;
  marketId: string;
  orderNotionalUsd: string;
  now: Date;
  /** Any true value is a live-execution attempt and is refused. */
  live?: boolean;
};

export type PaperRiskDecision = {
  allowed: boolean;
  liveExecution: false;
  reasons: PaperReason[];
};

const REASON_MESSAGE: Record<PaperReasonCode, string> = {
  SIMULATION_UNCONFIGURED: "Simulation risk limits are not configured.",
  ACCOUNT_UNAVAILABLE: "No simulated balance is available for this account.",
  INVALID_ORDER: "The simulated order size is not a positive amount.",
  ORDER_SIZE_EXCEEDED: "The order is above the maximum simulated trade size.",
  EXPOSURE_EXCEEDED: "The order would exceed the maximum simulated position.",
  DAILY_LOSS_LIMIT: "The daily simulated loss limit has been reached.",
  INSUFFICIENT_SIMULATED_BALANCE: "The simulated balance cannot cover this order.",
  EMERGENCY_PAUSE: "Simulation trading is paused.",
  KILL_SWITCH: "The simulation kill switch is engaged.",
  STALE_OR_INVALID_MARKET: "Market information is missing, invalid, or stale.",
  LIVE_EXECUTION_FORBIDDEN: "Live order execution is disabled.",
};

function reason(code: PaperReasonCode): PaperReason {
  return { code, message: REASON_MESSAGE[code] };
}

function push(reasons: PaperReason[], code: PaperReasonCode) {
  if (!reasons.some((item) => item.code === code)) reasons.push(reason(code));
}

function nonNegativeUsd(value: string | null | undefined): boolean {
  if (value == null) return false;
  const parsed = parsePlain(value);
  return parsed != null && parsed.neg === false;
}

function positiveUsd(value: string | null | undefined): boolean {
  return nonNegativeUsd(value) && cmpPrice(value as string, "0") > 0;
}

export function simulationConfigReady(config: SimulationRiskConfig | null): config is SimulationRiskConfig {
  if (!config) return false;
  if (!positiveUsd(config.maxOrderNotionalUsd)) return false;
  if (!positiveUsd(config.maxPositionNotionalUsd)) return false;
  if (!nonNegativeUsd(config.maxDailyRealizedLossUsd)) return false;
  return Number.isInteger(config.marketMaxAgeMs) && config.marketMaxAgeMs > 0;
}

function quoteIsFresh(input: PaperOrderInput, maxAgeMs: number): boolean {
  const quote = input.quote;
  if (!quote || quote.valid !== true || quote.marketId !== input.marketId) return false;
  const quotedAt = quote.quotedAt;
  if (!(quotedAt instanceof Date) || Number.isNaN(quotedAt.getTime())) return false;
  if (quotedAt.getTime() > input.now.getTime()) return false;
  return input.now.getTime() - quotedAt.getTime() <= maxAgeMs;
}

/** Evaluate one simulated order. `allowed` is never a live-trading authorization. */
export function evaluatePaperOrder(input: PaperOrderInput): PaperRiskDecision {
  const reasons: PaperReason[] = [];

  if (input.live === true || LIVE_TRADING_ENABLED !== false) {
    push(reasons, PAPER_REASON.LIVE_EXECUTION_FORBIDDEN);
    try {
      refuseLiveTransaction(input);
    } catch {
      // The gate always throws. The decision records the refusal.
    }
  }

  const config = simulationConfigReady(input.config) ? input.config : null;
  if (!config) {
    push(reasons, PAPER_REASON.SIMULATION_UNCONFIGURED);
  } else if (!quoteIsFresh(input, config.marketMaxAgeMs)) {
    push(reasons, PAPER_REASON.STALE_OR_INVALID_MARKET);
  }

  if (!input.account || !nonNegativeUsd(input.account.balanceUsd) || !nonNegativeUsd(input.account.openPositionUsd) || !nonNegativeUsd(input.account.realizedLossTodayUsd)) {
    push(reasons, PAPER_REASON.ACCOUNT_UNAVAILABLE);
  }

  if (!input.controls || typeof input.controls.killed !== "boolean" || typeof input.controls.paused !== "boolean") {
    push(reasons, PAPER_REASON.EMERGENCY_PAUSE);
    push(reasons, PAPER_REASON.KILL_SWITCH);
  } else {
    if (input.controls.killed === true) push(reasons, PAPER_REASON.KILL_SWITCH);
    if (input.controls.paused === true) push(reasons, PAPER_REASON.EMERGENCY_PAUSE);
  }

  if (!positiveUsd(input.orderNotionalUsd)) {
    push(reasons, PAPER_REASON.INVALID_ORDER);
  } else if (config && cmpPrice(input.orderNotionalUsd, config.maxOrderNotionalUsd) > 0) {
    push(reasons, PAPER_REASON.ORDER_SIZE_EXCEEDED);
  }

  if (positiveUsd(input.orderNotionalUsd) && input.account && nonNegativeUsd(input.account.openPositionUsd) && config) {
    const nextExposure = addAmounts(input.account.openPositionUsd, input.orderNotionalUsd);
    if (cmpPrice(nextExposure, config.maxPositionNotionalUsd) > 0) {
      push(reasons, PAPER_REASON.EXPOSURE_EXCEEDED);
    }
  }

  if (input.account && nonNegativeUsd(input.account.realizedLossTodayUsd) && config) {
    if (cmpPrice(input.account.realizedLossTodayUsd, config.maxDailyRealizedLossUsd) >= 0) {
      push(reasons, PAPER_REASON.DAILY_LOSS_LIMIT);
    }
  }

  if (positiveUsd(input.orderNotionalUsd) && input.account && nonNegativeUsd(input.account.balanceUsd)) {
    if (cmpPrice(input.orderNotionalUsd, input.account.balanceUsd) > 0) {
      push(reasons, PAPER_REASON.INSUFFICIENT_SIMULATED_BALANCE);
    }
  }

  return {
    allowed: reasons.length === 0,
    liveExecution: false,
    reasons,
  };
}
