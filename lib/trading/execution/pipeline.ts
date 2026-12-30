/**
 * Testnet-first execution pipeline.
 *
 * Safety gates run before any unsigned plan is treated as executable.
 * Signing, RPC, and submission stay refused while approval constants are false.
 */
import type { Address } from "viem";
import { authorizeTrading, type TradingAuthorizationInput } from "@/lib/trading/safety/authorize";
import { LIVE_TRADING_ENABLED, refuseLiveTransaction } from "@/lib/trading/safety/live-gate";
import {
  TESTNET_V3_VENUE,
  knownMainnetTradingAddresses,
  knownTestnetTradingAddresses,
  marketIdBelongsToChain,
  marketIdBelongsToVenue,
  otherVenueWeth,
  venueRouter,
  type TradingVenueId,
} from "@/lib/trading/chains";
import { TESTNET_V3_MARKET_ID } from "@/lib/trading/safety/markets";
import { authenticatedWalletSubject } from "@/lib/trading/safety/wallet-auth";
import {
  TESTNET_MAX_PRICE_IMPACT_BPS,
  TESTNET_MAX_SLIPPAGE_BPS,
  TESTNET_QUOTE_MAX_AGE_MS,
  addressesMatchAllowlist,
  isExactApprovalAmount,
  testnetClockEquals,
  testnetDeadlineAllowed,
  testnetSwapAmountAllowed,
  testnetTimestampWithinAge,
  testnetWethInputRequired,
} from "@/lib/trading/safety/testnet-policy";
import { executionSubmissionAllowed } from "./gates";
import { validateTradingNetwork } from "./network";
import { prepareErc20Approval, prepareSwapTransaction, quoteMinOut } from "./prepare";
import type { PreparedExecution, SubmissionResult } from "./types";

export type ExecutionPipelineInput = {
  chainId: number;
  walletChainId: number | null;
  wallet: Address;
  venueId: TradingVenueId;
  router?: Address | null;
  curve?: Address | null;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  quotedOut: bigint;
  slippageBps: bigint;
  deadline: bigint;
  side: "buy" | "sell";
  fee?: number;
  spender: Address;
  authorization: TradingAuthorizationInput;
  usingTestnetFixture?: boolean;
};

export type ExecutionPipelineResult = {
  prepared: boolean;
  submitted: false;
  liveAuthorized: false;
  plan: PreparedExecution | null;
  reasons: { code: string; message: string }[];
};

export function prepareTradingExecution(input: ExecutionPipelineInput): ExecutionPipelineResult {
  const reasons: { code: string; message: string }[] = [];

  const usingTestnetFixture = input.usingTestnetFixture === true || input.authorization.eligibility.testnetFixture === true;
  const expectedRouter = venueRouter(input.chainId, input.venueId);
  const network = validateTradingNetwork({
    chainId: input.chainId,
    walletChainId: input.walletChainId,
    venueId: input.venueId,
    router: input.router ?? expectedRouter,
    usingTestnetFixture,
  });
  reasons.push(...network.reasons);

  const subjectId = input.authorization.subject?.subjectId?.trim().toLowerCase() ?? "";
  if (!subjectId || subjectId !== input.wallet.toLowerCase()) {
    reasons.push({
      code: "WALLET_IDENTITY_MISMATCH",
      message: "The authenticated wallet does not match the trading authorization subject.",
    });
  }
  if (!authenticatedWalletSubject(input.wallet)) {
    reasons.push({
      code: "WALLET_IDENTITY_MISMATCH",
      message: "Unsigned preparation requires an authenticated wallet identity.",
    });
  }

  if (expectedRouter && input.spender.toLowerCase() !== expectedRouter.toLowerCase()) {
    reasons.push({
      code: "SPENDER_CHAIN_MISMATCH",
      message: "The approval spender does not belong to the selected venue.",
    });
  }
  if (input.venueId === "pairfi-native") {
    if (!input.curve) {
      reasons.push({
        code: "CURVE_REQUIRED",
        message: "Native curve execution requires a bonding curve address.",
      });
    } else if (input.spender.toLowerCase() !== input.curve.toLowerCase()) {
      reasons.push({
        code: "SPENDER_CHAIN_MISMATCH",
        message: "Native curve approvals must spend to the bonding curve.",
      });
    }
  }

  if (input.authorization.eligibility.venueId !== input.venueId) {
    reasons.push({
      code: "VENUE_UNSUPPORTED",
      message: "Eligibility was evaluated for a different venue.",
    });
  }

  if (!marketIdBelongsToVenue(input.authorization.eligibility.marketId, input.chainId, input.venueId)) {
    reasons.push({
      code: "MARKET_CHAIN_MISMATCH",
      message: "The market identifier does not belong to the selected venue.",
    });
  }

  const tokenAddresses = [input.tokenIn.toLowerCase(), input.tokenOut.toLowerCase()];
  if (input.chainId === 46630 && tokenAddresses.some((token) => knownMainnetTradingAddresses().includes(token))) {
    reasons.push({
      code: "ADDRESS_CHAIN_MISMATCH",
      message: "Mainnet contract addresses cannot be used as testnet trade tokens.",
    });
  }
  if (input.chainId === 4663 && tokenAddresses.some((token) => knownTestnetTradingAddresses().includes(token))) {
    reasons.push({
      code: "ADDRESS_CHAIN_MISMATCH",
      message: "Testnet contract addresses cannot be used as mainnet trade tokens.",
    });
  }

  const authorizedSlippage = input.authorization.slippage?.requestedSlippageBps;
  const authorizedOut = input.authorization.slippage?.quotedOut;
  if (authorizedSlippage == null || BigInt(authorizedSlippage) !== input.slippageBps) {
    reasons.push({
      code: "SLIPPAGE_MISMATCH",
      message: "Encoded slippage does not match the authorized quote.",
    });
  }
  if (authorizedOut == null || authorizedOut !== input.quotedOut.toString()) {
    reasons.push({
      code: "QUOTE_MISMATCH",
      message: "Encoded output does not match the authorized quote.",
    });
  }
  const authorizedMinOut = input.authorization.slippage?.minOut;
  if (authorizedMinOut == null || authorizedMinOut !== quoteMinOut(input.quotedOut, input.slippageBps).toString()) {
    reasons.push({
      code: "QUOTE_MISMATCH",
      message: "Encoded minimum output does not match the authorized quote.",
    });
  }

  if (input.venueId === "uniswap-v3") {
    const documentedPair =
      [input.tokenIn.toLowerCase(), input.tokenOut.toLowerCase()].includes(TESTNET_V3_VENUE.weth.toLowerCase()) &&
      [input.tokenIn.toLowerCase(), input.tokenOut.toLowerCase()].includes(TESTNET_V3_VENUE.token.toLowerCase()) &&
      (input.fee ?? TESTNET_V3_VENUE.fee) === TESTNET_V3_VENUE.fee;
    if (!documentedPair) {
      reasons.push({
        code: "VENUE_UNSUPPORTED",
        message: "Unsigned V3 preparation is limited to the documented 46630 WETH/tUSDG 500 pool.",
      });
    }
    if (input.authorization.eligibility.marketId.toLowerCase() !== TESTNET_V3_MARKET_ID) {
      reasons.push({
        code: "MARKET_CHAIN_MISMATCH",
        message: "The market identifier does not bind the documented V3 pool.",
      });
    }
  }

  if (input.venueId === "pairfi-native" && input.curve) {
    if (!input.authorization.eligibility.marketId.toLowerCase().includes(input.curve.toLowerCase())) {
      reasons.push({
        code: "CURVE_REQUIRED",
        message: "Native curve execution requires the market identifier to bind the bonding curve.",
      });
    }
    const curve = input.curve.toLowerCase();
    if (knownMainnetTradingAddresses().includes(curve) || knownTestnetTradingAddresses().includes(curve)) {
      reasons.push({
        code: "ADDRESS_CHAIN_MISMATCH",
        message: "The bonding curve cannot be a shared router, factory, or WETH address.",
      });
    }
  }

  const foreignWeth = otherVenueWeth(input.chainId, input.venueId);
  const tokens = [input.tokenIn.toLowerCase(), input.tokenOut.toLowerCase()];
  if (foreignWeth && tokens.includes(foreignWeth.toLowerCase())) {
    reasons.push({
      code: "VENUE_WETH_MISMATCH",
      message: "This token belongs to a different testnet venue WETH deployment.",
    });
  }

  if (!marketIdBelongsToChain(input.authorization.eligibility.marketId, input.chainId)) {
    reasons.push({
      code: "MARKET_CHAIN_MISMATCH",
      message: "The market identifier does not belong to the selected chain.",
    });
  }

  if (input.authorization.eligibility.chainId !== input.chainId) {
    reasons.push({
      code: "MARKET_CHAIN_MISMATCH",
      message: "Eligibility was evaluated for a different chain.",
    });
  }

  if (input.authorization.mode === "live") {
    reasons.push({
      code: "LIVE_TRADING_DISABLED",
      message: "Live trading is disabled. No transaction will be created.",
    });
  }

  const engineeringPolicy = input.authorization.eligibilityPolicy === "testnet-engineering";
  const allowlistedV3Preparation =
    input.venueId === "uniswap-v3" || input.authorization.eligibility.marketId.toLowerCase() === TESTNET_V3_MARKET_ID;
  if (allowlistedV3Preparation && !engineeringPolicy) {
    reasons.push({
      code: "ENGINEERING_POLICY_REQUIRED",
      message: "Preparation of the allowlisted 46630 V3 pool requires the testnet-engineering policy.",
    });
  }
  if (engineeringPolicy) {
    if (input.chainId !== 46630) {
      reasons.push({
        code: "TESTNET_ENGINEERING_ON_MAINNET",
        message: "Testnet engineering eligibility cannot authorize mainnet trading.",
      });
    }
    if (
      !addressesMatchAllowlist({
        chainId: input.chainId,
        pool: TESTNET_V3_VENUE.pool,
        router: input.router ?? expectedRouter,
        tokenIn: input.tokenIn,
        tokenOut: input.tokenOut,
        fee: input.fee ?? TESTNET_V3_VENUE.fee,
      })
    ) {
      reasons.push({
        code: "ALLOWLIST_MISMATCH",
        message: "The pool, router, tokens, or fee do not match the testnet engineering allowlist.",
      });
    }
    if (!testnetWethInputRequired(input.tokenIn)) {
      reasons.push({
        code: "FIRST_SWAP_WETH_REQUIRED",
        message: "The first controlled testnet swap requires WETH input.",
      });
    }
    if (!testnetSwapAmountAllowed(input.amountIn, input.tokenIn)) {
      reasons.push({
        code: "SWAP_AMOUNT_EXCEEDED",
        message: "The swap is above the 0.0001 WETH testnet engineering maximum.",
      });
    }
    if (input.slippageBps > BigInt(TESTNET_MAX_SLIPPAGE_BPS)) {
      reasons.push({
        code: "SLIPPAGE_EXCEEDED",
        message: "Requested slippage is above the 1% testnet engineering maximum.",
      });
    }
    const nowSeconds = BigInt(Math.floor(input.authorization.eligibility.now.getTime() / 1000));
    if (input.authorization.testnetRisk?.nowSeconds !== nowSeconds) {
      reasons.push({
        code: "ENGINEERING_RISK_CLOCK_MISMATCH",
        message: "Engineering preparation requires testnetRisk.nowSeconds to equal floor(eligibility.now / 1000).",
      });
    }
    if (!testnetDeadlineAllowed(input.deadline, nowSeconds)) {
      reasons.push({
        code: "DEADLINE_INVALID",
        message: "The transaction deadline is missing, expired, or beyond the testnet policy window.",
      });
    }
    if (!isExactApprovalAmount(input.amountIn, input.amountIn)) {
      reasons.push({
        code: "APPROVAL_AMOUNT_MISMATCH",
        message: "ERC-20 approval must equal the exact swap amount.",
      });
    }
    if (input.authorization.eligibility.chainId === 4663) {
      reasons.push({
        code: "TESTNET_ENGINEERING_ON_MAINNET",
        message: "Testnet engineering eligibility cannot authorize mainnet trading.",
      });
    }
    if (input.authorization.testnetEngineering && input.authorization.testnetEngineering.amountIn !== input.amountIn) {
      reasons.push({
        code: "SWAP_AMOUNT_EXCEEDED",
        message: "Encoded swap amount does not match the engineering eligibility amount.",
      });
    }
    const proofOut = input.authorization.testnetEngineering?.proof?.quoteAmountOut ?? null;
    if (proofOut == null || proofOut !== input.quotedOut.toString()) {
      reasons.push({
        code: "EXECUTABLE_QUOTE_MISMATCH",
        message: "Encoded output must equal the verified executable quote.",
      });
    }
    const observedAt = input.authorization.marketData?.observedAt ?? null;
    const eligibilityNow = input.authorization.eligibility.now;
    const nowMs = eligibilityNow.getTime();
    if (
      !(observedAt instanceof Date) ||
      Number.isNaN(observedAt.getTime()) ||
      observedAt.getTime() > nowMs ||
      nowMs - observedAt.getTime() > TESTNET_QUOTE_MAX_AGE_MS
    ) {
      reasons.push({
        code: "MARKET_DATA_STALE",
        message: "Engineering preparation requires a quote that is still within the configured age cap.",
      });
    }
    if (!testnetClockEquals(eligibilityNow, input.authorization.testnetEngineering?.now)) {
      reasons.push({
        code: "ENGINEERING_CLOCK_MISMATCH",
        message: "Engineering preparation requires testnetEngineering.now to equal eligibility.now.",
      });
    }
    if (
      !testnetTimestampWithinAge(
        input.authorization.testnetEngineering?.proof?.verifiedAt,
        eligibilityNow,
        TESTNET_QUOTE_MAX_AGE_MS,
      )
    ) {
      reasons.push({
        code: "EXECUTABLE_QUOTE_STALE",
        message: "Engineering preparation requires an executable quote proof within the 30-second freshness cap.",
      });
    }
    const requestedAge = input.authorization.freshness?.maxAgeMs;
    if (
      input.authorization.freshness != null &&
      (requestedAge == null || requestedAge <= 0 || requestedAge > TESTNET_QUOTE_MAX_AGE_MS)
    ) {
      reasons.push({
        code: "ENGINEERING_FRESHNESS_WIDENED",
        message: "Testnet engineering freshness cannot exceed the configured quote-age cap.",
      });
    }
    const requestedSlippageCap = input.authorization.slippageConfig?.maxSlippageBps;
    const requestedImpactCap = input.authorization.slippageConfig?.maxPriceImpactBps;
    if (
      input.authorization.slippageConfig != null &&
      (requestedSlippageCap == null ||
        requestedImpactCap == null ||
        requestedSlippageCap > TESTNET_MAX_SLIPPAGE_BPS ||
        requestedImpactCap > TESTNET_MAX_PRICE_IMPACT_BPS)
    ) {
      reasons.push({
        code: "ENGINEERING_SLIPPAGE_WIDENED",
        message: "Testnet engineering slippage cannot exceed the configured 1% cap.",
      });
    }
    if (
      input.authorization.testnetRisk &&
      (input.authorization.testnetRisk.amountIn !== input.amountIn ||
        input.authorization.testnetRisk.approvalAmount !== input.amountIn ||
        input.authorization.testnetRisk.tokenIn.trim().toLowerCase() !== input.tokenIn.toLowerCase())
    ) {
      reasons.push({
        code: "APPROVAL_AMOUNT_MISMATCH",
        message: "Engineering risk inputs must bind the exact swap and approval amounts.",
      });
    }
    const dedicated = input.authorization.testnetRisk?.dedicatedWallet?.trim().toLowerCase() ?? "";
    if (!dedicated || dedicated !== input.wallet.toLowerCase()) {
      reasons.push({
        code: "DEDICATED_WALLET_MISSING",
        message: "Unsigned engineering preparation requires the dedicated testnet wallet.",
      });
    }
  }

  const authorization = authorizeTrading({
    ...input.authorization,
    mode: input.authorization.mode === "live" ? "live" : "simulation",
  });
  if (!authorization.authorized) {
    reasons.push(...authorization.reasons);
  }

  if (input.chainId === 4663) {
    reasons.push({
      code: "MAINNET_EXECUTION_DISABLED",
      message: "Mainnet execution is disabled.",
    });
  }

  if (!network.ok || !authorization.authorized || reasons.length > 0) {
    return { prepared: false, submitted: false, liveAuthorized: false, plan: null, reasons };
  }

  let approval;
  let preparedSwap;
  try {
    approval = prepareErc20Approval({
      chainId: input.chainId,
      token: input.tokenIn,
      spender: input.spender,
      amount: input.amountIn,
      swapAmount: input.amountIn,
    });
    preparedSwap = prepareSwapTransaction({
      chainId: input.chainId,
      venueId: input.venueId,
      recipient: input.wallet,
      tokenIn: input.tokenIn,
      tokenOut: input.tokenOut,
      amountIn: input.amountIn,
      quotedOut: input.quotedOut,
      slippageBps: input.slippageBps,
      deadline: input.deadline,
      curve: input.curve,
      router: input.router ?? expectedRouter,
      pool: TESTNET_V3_VENUE.pool,
      fee: input.fee,
      side: input.side,
    });
  } catch (error) {
    return {
      prepared: false,
      submitted: false,
      liveAuthorized: false,
      plan: null,
      reasons: [
        {
          code: "PREPARE_REFUSED",
          message: error instanceof Error ? error.message : "Unsigned preparation was refused.",
        },
      ],
    };
  }

  return {
    prepared: true,
    submitted: false,
    liveAuthorized: false,
    plan: {
      chainId: input.chainId,
      venueId: input.venueId,
      wallet: input.wallet,
      approvals: [approval],
      swap: preparedSwap.swap,
      quote: preparedSwap.quote,
    },
    reasons: [
      {
        code: "SUBMISSION_NOT_APPROVED",
        message: "Unsigned testnet execution is prepared. Signing and submission remain disabled.",
      },
    ],
  };
}

export function refuseExecutionSubmission(chainId: number): SubmissionResult {
  void chainId;
  if (LIVE_TRADING_ENABLED !== false) {
    refuseLiveTransaction({ chainId });
  }
  if (!executionSubmissionAllowed(chainId)) {
    return {
      submitted: false,
      hash: null,
      reason: "Transaction signing and submission are not approved.",
    };
  }
  return {
    submitted: false,
    hash: null,
    reason: "Transaction signing and submission are not approved.",
  };
}

export function refuseGasEstimation(): { refused: true; reason: string } {
  return { refused: true, reason: "Gas estimation requires approved testnet RPC access." };
}

export function refuseWalletSigning(): never {
  throw new Error("Wallet signing is not approved.");
}

export function refuseReceiptConfirmation(): { confirmed: false; reason: string } {
  return { confirmed: false, reason: "Receipt confirmation requires approved testnet RPC access." };
}
