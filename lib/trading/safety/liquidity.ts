/**
 * Independent liquidity observations from verified testnet reads.
 *
 * Token balances and in-range liquidity can be recorded. USD notionals are
 * omitted unless an independent USD source exists. Observed liquidity never
 * grants eligibility and never authorizes execution.
 */
import { TESTNET_TRADING_CHAIN_ID, TESTNET_V3_VENUE } from "@/lib/trading/chains";
import type { LiquidityVerification } from "./eligibility";
import { TESTNET_V3_MARKET_ID } from "./markets";

export const INDEPENDENT_LIQUIDITY_SOURCE = "independent-liquidity-verifier" as const;

export type IndependentLiquidityObservation = {
  chainId: number;
  marketId: string;
  pool: string;
  poolLiquidity: string;
  token0Amount: string;
  token1Amount: string;
  token0Symbol: string;
  token1Symbol: string;
  verifiedAt: Date;
  source: typeof INDEPENDENT_LIQUIDITY_SOURCE;
  independent: true;
  liquidityUsd: null;
  eligibility: "not granted";
};

export function observationToLiquidityVerification(
  observation: IndependentLiquidityObservation,
): LiquidityVerification {
  return {
    marketId: observation.marketId,
    liquidityUsd: observation.liquidityUsd,
    verifiedAt: observation.verifiedAt,
    source: observation.source,
    independent: observation.independent === true && observation.chainId === TESTNET_TRADING_CHAIN_ID,
  };
}

export function recordedTestnetV3LiquidityObservation(verifiedAt: Date): IndependentLiquidityObservation {
  return {
    chainId: TESTNET_TRADING_CHAIN_ID,
    marketId: TESTNET_V3_MARKET_ID,
    pool: TESTNET_V3_VENUE.pool,
    poolLiquidity: "3993777168442891",
    token0Amount: "0.105333162864012544",
    token1Amount: "5244.078813",
    token0Symbol: "WETH",
    token1Symbol: "tUSDG",
    verifiedAt,
    source: INDEPENDENT_LIQUIDITY_SOURCE,
    independent: true,
    liquidityUsd: null,
    eligibility: "not granted",
  };
}

export function fabricatedUsdLiquidity(_observation: IndependentLiquidityObservation, _usd: string): null {
  return null;
}
