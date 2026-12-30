/**
 * Token-denominated testnet engineering risk checks.
 * USD notionals are not used. These checks never sign or submit.
 */
import { TESTNET_TRADING_CHAIN_ID } from "@/lib/trading/chains";
import {
  TESTNET_MAX_SLIPPAGE_BPS,
  TESTNET_MAX_SWAP_WETH_WEI,
  isExactApprovalAmount,
  testnetDeadlineAllowed,
  testnetSwapAmountAllowed,
  testnetWethInputRequired,
} from "./testnet-policy";

export const TESTNET_RISK_REASON = {
  TESTNET_RISK_UNCONFIGURED: "TESTNET_RISK_UNCONFIGURED",
  SWAP_AMOUNT_EXCEEDED: "SWAP_AMOUNT_EXCEEDED",
  FIRST_SWAP_WETH_REQUIRED: "FIRST_SWAP_WETH_REQUIRED",
  SLIPPAGE_EXCEEDED: "SLIPPAGE_EXCEEDED",
  UNLIMITED_APPROVAL_FORBIDDEN: "UNLIMITED_APPROVAL_FORBIDDEN",
  APPROVAL_AMOUNT_MISMATCH: "APPROVAL_AMOUNT_MISMATCH",
  DEADLINE_INVALID: "DEADLINE_INVALID",
  RISK_CLOCK_MISMATCH: "RISK_CLOCK_MISMATCH",
  DEDICATED_WALLET_MISSING: "DEDICATED_WALLET_MISSING",
  WALLET_CHAIN_MISMATCH: "WALLET_CHAIN_MISMATCH",
} as const;

export type TestnetRiskReasonCode = (typeof TESTNET_RISK_REASON)[keyof typeof TESTNET_RISK_REASON];

export type TestnetRiskReason = {
  code: TestnetRiskReasonCode;
  message: string;
};

export type TestnetEngineeringRiskInput = {
  chainId: number;
  walletChainId: number | null;
  dedicatedWallet: string | null;
  tokenIn: string;
  amountIn: bigint;
  approvalAmount: bigint;
  slippageBps: number;
  deadline: bigint;
  nowSeconds: bigint;
};

export type TestnetEngineeringRiskDecision = {
  allowed: boolean;
  reasons: TestnetRiskReason[];
};

const REASON_MESSAGE: Record<TestnetRiskReasonCode, string> = {
  TESTNET_RISK_UNCONFIGURED: "Testnet engineering risk limits are not configured.",
  SWAP_AMOUNT_EXCEEDED: "The swap is above the 0.0001 WETH testnet engineering maximum.",
  FIRST_SWAP_WETH_REQUIRED: "The first controlled testnet swap requires WETH input.",
  SLIPPAGE_EXCEEDED: "Requested slippage is above the 1% testnet engineering maximum.",
  UNLIMITED_APPROVAL_FORBIDDEN: "Unlimited ERC-20 approvals are forbidden.",
  APPROVAL_AMOUNT_MISMATCH: "ERC-20 approval must equal the exact swap amount.",
  DEADLINE_INVALID: "The transaction deadline is missing, expired, or beyond the testnet policy window.",
  RISK_CLOCK_MISMATCH: "Testnet engineering risk requires nowSeconds to equal the bound eligibility clock.",
  DEDICATED_WALLET_MISSING: "A dedicated testnet wallet is required.",
  WALLET_CHAIN_MISMATCH: "The dedicated wallet is not on Robinhood testnet 46630.",
};

function reason(code: TestnetRiskReasonCode): TestnetRiskReason {
  return { code, message: REASON_MESSAGE[code] };
}

function push(reasons: TestnetRiskReason[], code: TestnetRiskReasonCode) {
  if (!reasons.some((item) => item.code === code)) reasons.push(reason(code));
}

const WALLET_ID = /^0x[0-9a-fA-F]{40}$/;

export function testnetRiskClockSeconds(now: Date): bigint {
  return BigInt(Math.floor(now.getTime() / 1000));
}

export function evaluateTestnetEngineeringRisk(
  input: TestnetEngineeringRiskInput | null,
  boundNowSeconds?: bigint,
): TestnetEngineeringRiskDecision {
  const reasons: TestnetRiskReason[] = [];
  if (!input) {
    push(reasons, TESTNET_RISK_REASON.TESTNET_RISK_UNCONFIGURED);
    return { allowed: false, reasons };
  }

  if (!testnetWethInputRequired(input.tokenIn)) {
    push(reasons, TESTNET_RISK_REASON.FIRST_SWAP_WETH_REQUIRED);
  }
  if (!testnetSwapAmountAllowed(input.amountIn, input.tokenIn) || input.amountIn > TESTNET_MAX_SWAP_WETH_WEI) {
    push(reasons, TESTNET_RISK_REASON.SWAP_AMOUNT_EXCEEDED);
  }
  if (!Number.isInteger(input.slippageBps) || input.slippageBps <= 0 || input.slippageBps > TESTNET_MAX_SLIPPAGE_BPS) {
    push(reasons, TESTNET_RISK_REASON.SLIPPAGE_EXCEEDED);
  }
  if (input.approvalAmount === 2n ** 256n - 1n) {
    push(reasons, TESTNET_RISK_REASON.UNLIMITED_APPROVAL_FORBIDDEN);
  } else if (!isExactApprovalAmount(input.approvalAmount, input.amountIn)) {
    push(reasons, TESTNET_RISK_REASON.APPROVAL_AMOUNT_MISMATCH);
  }
  const deadlineNowSeconds = boundNowSeconds ?? input.nowSeconds;
  if (boundNowSeconds != null && input.nowSeconds !== boundNowSeconds) {
    push(reasons, TESTNET_RISK_REASON.RISK_CLOCK_MISMATCH);
  }
  if (!testnetDeadlineAllowed(input.deadline, deadlineNowSeconds)) {
    push(reasons, TESTNET_RISK_REASON.DEADLINE_INVALID);
  }
  if (!input.dedicatedWallet || !WALLET_ID.test(input.dedicatedWallet)) {
    push(reasons, TESTNET_RISK_REASON.DEDICATED_WALLET_MISSING);
  }
  if (input.chainId !== TESTNET_TRADING_CHAIN_ID || input.walletChainId !== TESTNET_TRADING_CHAIN_ID) {
    push(reasons, TESTNET_RISK_REASON.WALLET_CHAIN_MISMATCH);
  }

  return { allowed: reasons.length === 0, reasons };
}
