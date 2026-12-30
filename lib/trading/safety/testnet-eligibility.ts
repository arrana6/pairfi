/**
 * Testnet engineering eligibility for the allowlisted 46630 V3 WETH/tUSDG pool.
 *
 * Operator approval covers controlled testnet engineering only. The market is
 * not an established production market. Eligibility requires verified
 * executable V3 liquidity, a fresh quote, and token-denominated limits.
 * Pool token balances alone are not proof. USD notionals are not required and
 * must not be fabricated. TEST_MOCK oracles cannot verify this market.
 */
import { TESTNET_PAIRFI_ADDRESSES, TESTNET_TRADING_CHAIN_ID, TESTNET_V3_VENUE } from "@/lib/trading/chains";
import { LIVE_TRADING_ENABLED } from "./live-gate";
import { TESTNET_V3_MARKET_ID } from "./markets";
import {
  TESTNET_ENGINEERING_POLICY,
  TESTNET_LIQUIDITY_MAX_AGE_MS,
  TESTNET_QUOTE_MAX_AGE_MS,
  addressesMatchAllowlist,
  testnetSwapAmountAllowed,
  testnetTimestampWithinAge,
  testnetWethInputRequired,
} from "./testnet-policy";

export const TESTNET_ENGINEERING_REASON = {
  CHAIN_UNSUPPORTED: "CHAIN_UNSUPPORTED",
  TESTNET_ENGINEERING_ON_MAINNET: "TESTNET_ENGINEERING_ON_MAINNET",
  VENUE_UNSUPPORTED: "VENUE_UNSUPPORTED",
  MARKET_NOT_ALLOWLISTED: "MARKET_NOT_ALLOWLISTED",
  MARKET_NOT_ENGINEERING_ELIGIBLE: "MARKET_NOT_ENGINEERING_ELIGIBLE",
  PRODUCTION_CLASSIFICATION_FORBIDDEN: "PRODUCTION_CLASSIFICATION_FORBIDDEN",
  ALLOWLIST_MISMATCH: "ALLOWLIST_MISMATCH",
  PAIRFI_MOCK_ISOLATION: "PAIRFI_MOCK_ISOLATION",
  EXECUTABLE_LIQUIDITY_UNVERIFIED: "EXECUTABLE_LIQUIDITY_UNVERIFIED",
  BALANCES_NOT_EXECUTABLE_LIQUIDITY: "BALANCES_NOT_EXECUTABLE_LIQUIDITY",
  EXECUTABLE_LIQUIDITY_INSUFFICIENT: "EXECUTABLE_LIQUIDITY_INSUFFICIENT",
  EXECUTABLE_LIQUIDITY_STALE: "EXECUTABLE_LIQUIDITY_STALE",
  EXECUTABLE_QUOTE_STALE: "EXECUTABLE_QUOTE_STALE",
  QUOTE_FAILED: "QUOTE_FAILED",
  SWAP_AMOUNT_EXCEEDED: "SWAP_AMOUNT_EXCEEDED",
  FIRST_SWAP_WETH_REQUIRED: "FIRST_SWAP_WETH_REQUIRED",
  FABRICATED_USD_LIQUIDITY: "FABRICATED_USD_LIQUIDITY",
  MOCK_ORACLE_NOT_INDEPENDENT: "MOCK_ORACLE_NOT_INDEPENDENT",
  LIVE_TRADING_DISABLED: "LIVE_TRADING_DISABLED",
} as const;

export type TestnetEngineeringReasonCode = (typeof TESTNET_ENGINEERING_REASON)[keyof typeof TESTNET_ENGINEERING_REASON];

export type TestnetEngineeringReason = {
  code: TestnetEngineeringReasonCode;
  message: string;
};

export type TestnetEngineeringMarket = {
  chainId: number;
  venueId: string;
  marketId: string;
  pool: string;
  router: string;
  testnetEngineeringEligible: boolean;
  established: false;
  productionEligible: false;
};

export type ExecutableLiquidityProof = {
  marketId: string;
  pool: string;
  inRangeLiquidity: string;
  quoteAmountIn: string;
  quoteAmountOut: string;
  initializedTicksCrossed: number | null;
  balancesOnly: boolean;
  verifiedAt: Date | null;
  source: string;
  independent: boolean;
  liquidityUsd: string | null;
};

export type TestnetEngineeringEligibilityInput = {
  chainId: number;
  venueId: string;
  marketId: string;
  pool: string;
  router: string;
  tokenIn: string;
  tokenOut: string;
  fee: number;
  amountIn: bigint;
  registry: readonly TestnetEngineeringMarket[];
  proof: ExecutableLiquidityProof | null;
  now: Date;
};

export type TestnetEngineeringEligibilityDecision = {
  eligible: boolean;
  productionEligible: false;
  established: false;
  liveTradingEnabled: false;
  reasons: TestnetEngineeringReason[];
};

const REASON_MESSAGE: Record<TestnetEngineeringReasonCode, string> = {
  CHAIN_UNSUPPORTED: "Testnet engineering eligibility is limited to Robinhood testnet 46630.",
  TESTNET_ENGINEERING_ON_MAINNET: "Testnet engineering eligibility cannot authorize mainnet trading.",
  VENUE_UNSUPPORTED: "Testnet engineering eligibility is limited to the allowlisted Uniswap V3 venue.",
  MARKET_NOT_ALLOWLISTED: "This market is not the allowlisted 46630 V3 WETH/tUSDG pool.",
  MARKET_NOT_ENGINEERING_ELIGIBLE: "This market is not approved for testnet engineering eligibility.",
  PRODUCTION_CLASSIFICATION_FORBIDDEN: "Testnet engineering markets cannot be classified as established production markets.",
  ALLOWLIST_MISMATCH: "The pool, router, tokens, or fee do not match the testnet engineering allowlist.",
  PAIRFI_MOCK_ISOLATION: "PairFi mock contracts cannot enter the V3 testnet engineering allowlist.",
  EXECUTABLE_LIQUIDITY_UNVERIFIED: "Executable V3 liquidity has not been independently verified.",
  BALANCES_NOT_EXECUTABLE_LIQUIDITY: "Pool token balances alone are not proof of executable V3 liquidity.",
  EXECUTABLE_LIQUIDITY_INSUFFICIENT: "Verified executable liquidity cannot fill the requested swap.",
  EXECUTABLE_LIQUIDITY_STALE: "Executable liquidity verification is missing or no longer recent.",
  EXECUTABLE_QUOTE_STALE: "The executable quote proof is missing or older than the 30-second engineering freshness cap.",
  QUOTE_FAILED: "A fresh executable quote is required before testnet engineering eligibility.",
  SWAP_AMOUNT_EXCEEDED: "The swap amount is above the testnet engineering maximum.",
  FIRST_SWAP_WETH_REQUIRED: "The first controlled testnet swap requires WETH input of at most 0.0001 WETH.",
  FABRICATED_USD_LIQUIDITY: "Testnet engineering eligibility cannot use fabricated USD liquidity.",
  MOCK_ORACLE_NOT_INDEPENDENT: "TEST_MOCK oracles cannot verify testnet engineering liquidity.",
  LIVE_TRADING_DISABLED: "Live trading is disabled.",
};

const EXECUTABLE_LIQUIDITY_SOURCES = new Set([
  "verified-testnet-executable-liquidity",
  "offline-testnet-executable-liquidity-fixture",
]);

const MOCK_ORACLE_SOURCES = new Set(["test-mock-oracle", "test_mock", "test-mock-aggregator", "pairfi-test-mock-oracle"]);

function reason(code: TestnetEngineeringReasonCode): TestnetEngineeringReason {
  return { code, message: REASON_MESSAGE[code] };
}

function push(reasons: TestnetEngineeringReason[], code: TestnetEngineeringReasonCode) {
  if (!reasons.some((item) => item.code === code)) reasons.push(reason(code));
}

function positiveIntegerString(value: string | null | undefined): boolean {
  if (value == null || !/^[0-9]+$/.test(value.trim())) return false;
  return BigInt(value.trim()) > 0n;
}

export const TESTNET_ENGINEERING_V3_MARKET: TestnetEngineeringMarket = {
  chainId: TESTNET_TRADING_CHAIN_ID,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  pool: TESTNET_V3_VENUE.pool,
  router: TESTNET_V3_VENUE.router,
  testnetEngineeringEligible: true,
  established: false,
  productionEligible: false,
};

export function testnetEngineeringEligibilityRegistry(): TestnetEngineeringMarket[] {
  return [TESTNET_ENGINEERING_V3_MARKET];
}

export function balancesGrantExecutableLiquidity(): false {
  return false;
}

export function evaluateTestnetEngineeringEligibility(
  input: TestnetEngineeringEligibilityInput,
): TestnetEngineeringEligibilityDecision {
  const reasons: TestnetEngineeringReason[] = [];

  if (LIVE_TRADING_ENABLED !== false) {
    push(reasons, TESTNET_ENGINEERING_REASON.LIVE_TRADING_DISABLED);
  }

  if (input.chainId === 4663) {
    push(reasons, TESTNET_ENGINEERING_REASON.TESTNET_ENGINEERING_ON_MAINNET);
  }
  if (input.chainId !== TESTNET_TRADING_CHAIN_ID) {
    push(reasons, TESTNET_ENGINEERING_REASON.CHAIN_UNSUPPORTED);
  }
  if (input.venueId !== "uniswap-v3") {
    push(reasons, TESTNET_ENGINEERING_REASON.VENUE_UNSUPPORTED);
  }
  if (input.marketId.toLowerCase() !== TESTNET_V3_MARKET_ID) {
    push(reasons, TESTNET_ENGINEERING_REASON.MARKET_NOT_ALLOWLISTED);
  }

  const pairfi = [
    TESTNET_PAIRFI_ADDRESSES.factory,
    TESTNET_PAIRFI_ADDRESSES.uniswapFactory,
    TESTNET_PAIRFI_ADDRESSES.uniswapRouter,
    TESTNET_PAIRFI_ADDRESSES.weth,
  ].map((value) => value.toLowerCase());
  const used = [input.pool, input.router, input.tokenIn, input.tokenOut].map((value) => value.toLowerCase());
  if (used.some((value) => pairfi.includes(value))) {
    push(reasons, TESTNET_ENGINEERING_REASON.PAIRFI_MOCK_ISOLATION);
  }

  if (
    !addressesMatchAllowlist({
      chainId: input.chainId,
      pool: input.pool,
      router: input.router,
      tokenIn: input.tokenIn,
      tokenOut: input.tokenOut,
      fee: input.fee,
    })
  ) {
    push(reasons, TESTNET_ENGINEERING_REASON.ALLOWLIST_MISMATCH);
  }

  const registered = input.registry.find(
    (market) =>
      market.chainId === input.chainId &&
      market.venueId === input.venueId &&
      market.marketId.toLowerCase() === input.marketId.toLowerCase(),
  );
  if (!registered || registered.testnetEngineeringEligible !== true) {
    push(reasons, TESTNET_ENGINEERING_REASON.MARKET_NOT_ENGINEERING_ELIGIBLE);
  }
  if (registered && (registered.established !== false || registered.productionEligible !== false)) {
    push(reasons, TESTNET_ENGINEERING_REASON.PRODUCTION_CLASSIFICATION_FORBIDDEN);
  }

  if (!testnetWethInputRequired(input.tokenIn)) {
    push(reasons, TESTNET_ENGINEERING_REASON.FIRST_SWAP_WETH_REQUIRED);
  }
  if (!testnetSwapAmountAllowed(input.amountIn, input.tokenIn)) {
    push(reasons, TESTNET_ENGINEERING_REASON.SWAP_AMOUNT_EXCEEDED);
  }

  const proof = input.proof;
  const source = proof?.source.trim().toLowerCase() ?? "";
  if (MOCK_ORACLE_SOURCES.has(source) || source.includes("mock")) {
    push(reasons, TESTNET_ENGINEERING_REASON.MOCK_ORACLE_NOT_INDEPENDENT);
  }
  if (proof?.liquidityUsd != null) {
    push(reasons, TESTNET_ENGINEERING_REASON.FABRICATED_USD_LIQUIDITY);
  }
  if (proof?.balancesOnly === true || balancesGrantExecutableLiquidity()) {
    push(reasons, TESTNET_ENGINEERING_REASON.BALANCES_NOT_EXECUTABLE_LIQUIDITY);
  }

  const independent =
    proof != null &&
    proof.independent === true &&
    proof.balancesOnly === false &&
    proof.marketId.toLowerCase() === input.marketId.toLowerCase() &&
    proof.pool.toLowerCase() === TESTNET_V3_VENUE.pool.toLowerCase() &&
    EXECUTABLE_LIQUIDITY_SOURCES.has(source);
  if (!independent) {
    push(reasons, TESTNET_ENGINEERING_REASON.EXECUTABLE_LIQUIDITY_UNVERIFIED);
  }

  if (!proof || !positiveIntegerString(proof.inRangeLiquidity) || !positiveIntegerString(proof.quoteAmountOut)) {
    push(reasons, TESTNET_ENGINEERING_REASON.EXECUTABLE_LIQUIDITY_INSUFFICIENT);
  }
  if (!proof || proof.quoteAmountIn !== input.amountIn.toString() || !positiveIntegerString(proof.quoteAmountOut)) {
    push(reasons, TESTNET_ENGINEERING_REASON.QUOTE_FAILED);
  }

  const verifiedAt = proof?.verifiedAt ?? null;
  if (!testnetTimestampWithinAge(verifiedAt, input.now, TESTNET_LIQUIDITY_MAX_AGE_MS)) {
    push(reasons, TESTNET_ENGINEERING_REASON.EXECUTABLE_LIQUIDITY_STALE);
  }
  if (!testnetTimestampWithinAge(verifiedAt, input.now, TESTNET_QUOTE_MAX_AGE_MS)) {
    push(reasons, TESTNET_ENGINEERING_REASON.EXECUTABLE_QUOTE_STALE);
  }

  const blocking = reasons.filter((item) => item.code !== TESTNET_ENGINEERING_REASON.LIVE_TRADING_DISABLED);
  return {
    eligible: blocking.length === 0,
    productionEligible: false,
    established: false,
    liveTradingEnabled: false,
    reasons,
  };
}

export function productionEligibilityFromTestnetEngineering(): false {
  void TESTNET_ENGINEERING_POLICY;
  return false;
}

export type StoredExecutableLiquidityProof = Omit<ExecutableLiquidityProof, "verifiedAt"> & {
  verifiedAt: Date | string | null;
};

function parseStoredVerifiedAt(value: Date | string | null | undefined): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Load a stored engineering proof without replacing its verification timestamp. */
export function engineeringProofFromStoredVerification(stored: StoredExecutableLiquidityProof): ExecutableLiquidityProof {
  return {
    ...stored,
    verifiedAt: parseStoredVerifiedAt(stored.verifiedAt),
  };
}

export function assertEngineeringProofVerifiedAtNotRestamped(
  storedVerifiedAt: Date | string | null | undefined,
  usedVerifiedAt: Date | null | undefined,
): void {
  const stored = parseStoredVerifiedAt(storedVerifiedAt);
  if (
    stored == null ||
    !(usedVerifiedAt instanceof Date) ||
    Number.isNaN(usedVerifiedAt.getTime()) ||
    stored.getTime() !== usedVerifiedAt.getTime()
  ) {
    throw new Error("Engineering proof verifiedAt must not be restamped.");
  }
}

export function requireFreshStoredEngineeringProof(
  proof: ExecutableLiquidityProof,
  now: Date,
): ExecutableLiquidityProof {
  if (!testnetTimestampWithinAge(proof.verifiedAt, now, TESTNET_QUOTE_MAX_AGE_MS)) {
    throw new Error(
      "Stored engineering proof is older than 30 seconds. Run a new bounded read-only 46630 verification.",
    );
  }
  return proof;
}
