/**
 * Deterministic paper-trading engine. Fills exist only in simulation using
 * offline fixtures or caller-supplied quotes. No wallet, RPC, or live order.
 */
import { addAmounts, cmpPrice } from "@/lib/discovery/pricing";
import { authorizeTrading, type TradingAuthorizationInput } from "./authorize";
import { LIVE_TRADING_ENABLED, refuseLiveTransaction } from "./live-gate";
import type { SimulationAccount } from "./paper-risk";

export const PAPER_ENGINE_REASON = {
  PAPER_NOT_AUTHORIZED: "PAPER_NOT_AUTHORIZED",
  PAPER_FILL_REJECTED: "PAPER_FILL_REJECTED",
  LIVE_EXECUTION_FORBIDDEN: "LIVE_EXECUTION_FORBIDDEN",
} as const;

export type PaperFill = {
  marketId: string;
  orderNotionalUsd: string;
  fillPriceUsd: string;
  simulated: true;
  liveExecution: false;
};

export type PaperEngineResult = {
  filled: boolean;
  liveExecution: false;
  account: SimulationAccount | null;
  fill: PaperFill | null;
  reasons: { code: string; message: string }[];
};

export function executePaperOrder(input: {
  authorization: TradingAuthorizationInput;
  fillPriceUsd: string | null;
}): PaperEngineResult {
  if (input.authorization.mode === "live" || LIVE_TRADING_ENABLED !== false) {
    try {
      refuseLiveTransaction(input);
    } catch {
      // Live execution is refused. Paper fills are not created.
    }
    return {
      filled: false,
      liveExecution: false,
      account: input.authorization.paper?.account ?? null,
      fill: null,
      reasons: [{ code: PAPER_ENGINE_REASON.LIVE_EXECUTION_FORBIDDEN, message: "Live order execution is disabled." }],
    };
  }

  const decision = authorizeTrading({ ...input.authorization, mode: "simulation" });
  if (!decision.authorized) {
    return {
      filled: false,
      liveExecution: false,
      account: input.authorization.paper?.account ?? null,
      fill: null,
      reasons: decision.reasons.length
        ? decision.reasons
        : [{ code: PAPER_ENGINE_REASON.PAPER_NOT_AUTHORIZED, message: "The paper order is not authorized." }],
    };
  }

  const account = input.authorization.paper?.account ?? null;
  const orderNotionalUsd = input.authorization.paper?.orderNotionalUsd ?? "";
  const fillPriceUsd = input.fillPriceUsd;
  const authorizedPrice = input.authorization.slippage?.executionPrice ?? null;
  if (
    !account ||
    !fillPriceUsd ||
    !authorizedPrice ||
    cmpPrice(fillPriceUsd, "0") <= 0 ||
    cmpPrice(orderNotionalUsd, "0") <= 0 ||
    cmpPrice(fillPriceUsd, authorizedPrice) !== 0
  ) {
    return {
      filled: false,
      liveExecution: false,
      account,
      fill: null,
      reasons: [{ code: PAPER_ENGINE_REASON.PAPER_FILL_REJECTED, message: "The paper fill price or size is invalid." }],
    };
  }

  const next: SimulationAccount = {
    balanceUsd: subtractUsd(account.balanceUsd, orderNotionalUsd),
    openPositionUsd: addAmounts(account.openPositionUsd, orderNotionalUsd),
    realizedLossTodayUsd: account.realizedLossTodayUsd,
  };

  return {
    filled: true,
    liveExecution: false,
    account: next,
    fill: {
      marketId: input.authorization.eligibility.marketId,
      orderNotionalUsd,
      fillPriceUsd,
      simulated: true,
      liveExecution: false,
    },
    reasons: [],
  };
}

function subtractUsd(left: string, right: string): string {
  return addAmounts(left, negateUsd(right));
}

function negateUsd(value: string): string {
  return value.startsWith("-") ? value.slice(1) : `-${value}`;
}
