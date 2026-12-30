/**
 * Testnet engineering policy for Robinhood chain 46630.
 *
 * This policy is limited to controlled testnet engineering. It does not
 * classify a market as an established production market, does not invent USD
 * liquidity, and cannot authorize mainnet execution.
 */
import { TESTNET_TRADING_CHAIN_ID, TESTNET_V3_VENUE } from "@/lib/trading/chains";
import { TESTNET_V3_MARKET_ID } from "./markets";

export const TESTNET_ENGINEERING_POLICY_ID = "46630-v3-weth-tusdg-engineering" as const;

/** 0.0001 WETH in wei. */
export const TESTNET_MAX_SWAP_WETH_WEI = 10n ** 14n;

export const TESTNET_MAX_SLIPPAGE_BPS = 100;
export const TESTNET_MAX_PRICE_IMPACT_BPS = 100;
export const TESTNET_QUOTE_MAX_AGE_MS = 30_000;
export const TESTNET_LIQUIDITY_MAX_AGE_MS = 60_000;
export const TESTNET_DEADLINE_SECONDS = 120;
export const TESTNET_REFERENCE_QUOTE_WETH_WEI = 10n ** 12n;

export const UNLIMITED_ERC20_ALLOWANCE = 2n ** 256n - 1n;

export const TESTNET_ENGINEERING_POLICY = {
  id: TESTNET_ENGINEERING_POLICY_ID,
  chainId: TESTNET_TRADING_CHAIN_ID,
  venueId: "uniswap-v3" as const,
  marketId: TESTNET_V3_MARKET_ID,
  pool: TESTNET_V3_VENUE.pool,
  router: TESTNET_V3_VENUE.router,
  quoter: TESTNET_V3_VENUE.quoter,
  factory: TESTNET_V3_VENUE.factory,
  tokenIn: TESTNET_V3_VENUE.weth,
  tokenOut: TESTNET_V3_VENUE.token,
  fee: TESTNET_V3_VENUE.fee,
  maxSwapWethWei: TESTNET_MAX_SWAP_WETH_WEI,
  maxSlippageBps: TESTNET_MAX_SLIPPAGE_BPS,
  maxPriceImpactBps: TESTNET_MAX_PRICE_IMPACT_BPS,
  quoteMaxAgeMs: TESTNET_QUOTE_MAX_AGE_MS,
  liquidityMaxAgeMs: TESTNET_LIQUIDITY_MAX_AGE_MS,
  deadlineSeconds: TESTNET_DEADLINE_SECONDS,
  exactApprovalsOnly: true,
  dedicatedTestnetWalletRequired: true,
  usdValuationRequired: false,
  establishedProductionMarket: false,
} as const;

export function isUnlimitedApproval(amount: bigint): boolean {
  return amount === UNLIMITED_ERC20_ALLOWANCE;
}

export function isExactApprovalAmount(amount: bigint, swapAmount: bigint): boolean {
  return amount > 0n && amount === swapAmount && !isUnlimitedApproval(amount);
}

export function testnetWethInputRequired(tokenIn: string | null | undefined): boolean {
  return typeof tokenIn === "string" && tokenIn.trim().toLowerCase() === TESTNET_V3_VENUE.weth.toLowerCase();
}

export function testnetSwapAmountAllowed(amountIn: bigint, tokenIn?: string | null): boolean {
  if (!testnetWethInputRequired(tokenIn)) return false;
  return amountIn > 0n && amountIn <= TESTNET_MAX_SWAP_WETH_WEI;
}

export function testnetDeadlineAllowed(deadline: bigint, nowSeconds: bigint): boolean {
  if (deadline <= nowSeconds) return false;
  return deadline - nowSeconds <= BigInt(TESTNET_DEADLINE_SECONDS);
}

export function testnetClockEquals(left: Date | null | undefined, right: Date | null | undefined): boolean {
  if (!(left instanceof Date) || !(right instanceof Date)) return false;
  if (Number.isNaN(left.getTime()) || Number.isNaN(right.getTime())) return false;
  return left.getTime() === right.getTime();
}

export function testnetTimestampWithinAge(
  timestamp: Date | null | undefined,
  now: Date,
  maxAgeMs: number,
): boolean {
  if (!(timestamp instanceof Date) || Number.isNaN(timestamp.getTime())) return false;
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return false;
  if (!Number.isInteger(maxAgeMs) || maxAgeMs <= 0) return false;
  if (timestamp.getTime() > now.getTime()) return false;
  return now.getTime() - timestamp.getTime() <= maxAgeMs;
}

export function addressesMatchAllowlist(input: {
  chainId: number;
  pool?: string | null;
  router?: string | null;
  tokenIn?: string | null;
  tokenOut?: string | null;
  fee?: number | null;
}): boolean {
  if (input.chainId !== TESTNET_TRADING_CHAIN_ID) return false;
  if (!input.pool || input.pool.trim() === "" || input.pool.toLowerCase() !== TESTNET_V3_VENUE.pool.toLowerCase()) return false;
  if (!input.router || input.router.trim() === "" || input.router.toLowerCase() !== TESTNET_V3_VENUE.router.toLowerCase()) {
    return false;
  }
  if (input.fee == null || input.fee !== TESTNET_V3_VENUE.fee) return false;
  if (!input.tokenIn || input.tokenIn.trim() === "" || !input.tokenOut || input.tokenOut.trim() === "") return false;
  const tokens = [input.tokenIn, input.tokenOut].map((value) => value.toLowerCase());
  const allowed = new Set([TESTNET_V3_VENUE.weth.toLowerCase(), TESTNET_V3_VENUE.token.toLowerCase()]);
  return tokens.every((token) => allowed.has(token)) && new Set(tokens).size === tokens.length;
}
