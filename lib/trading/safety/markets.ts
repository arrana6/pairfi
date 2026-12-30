/**
 * Identified testnet markets and the default-deny eligibility registry.
 *
 * Chain presence, bytecode, quotes, and observed pool balances identify a
 * market. They do not establish it and they do not grant production eligibility.
 * Production thresholds stay unconfigured until a separate operator decision.
 * Testnet engineering eligibility is a separate 46630-only policy and does not
 * classify this market as established.
 */
import { TESTNET_TRADING_CHAIN_ID, TESTNET_V3_VENUE } from "@/lib/trading/chains";
import type { ExplicitMarketEligibility, LiquidityThresholdConfig } from "./eligibility";

export const TESTNET_V3_MARKET_ID =
  `${TESTNET_TRADING_CHAIN_ID}:uniswap-v3:${TESTNET_V3_VENUE.pool.toLowerCase()}` as const;

/** PairFi 46630 markets observed on 2026-12-22. Identification only. */
export const IDENTIFIED_PAIRFI_46630_MARKETS = [
  {
    pairId: "0xf1bd069091a35e027646eddd40325b46038f1fd8a4afa7cef6969c5d6702f2f7",
    bondingCurve: "0x9734a6718ba471bD4584D43a21980F247e7EAc32",
    status: 2,
    ammPool: "0x0000000000000000000000000000000000000000",
  },
  {
    pairId: "0x3cb078a26441279b2b869e4273312e0e0ce13a79448683024af4f07f374a8092",
    bondingCurve: "0x4533fCB4bB3DFF1907861aC6Edf30A34F3ecd961",
    status: 2,
    ammPool: "0x0000000000000000000000000000000000000000",
  },
  {
    pairId: "0x2eddebc72cc75102c0bd2fccab6c5b7607d0abc54d881b96c1694e4dd2391168",
    bondingCurve: "0xa6ede1A36aB4e2331e6Cc5c549f82C6E3464f3f2",
    status: 2,
    ammPool: "0x0000000000000000000000000000000000000000",
  },
  {
    pairId: "0x437a261aa08f39d8f24c56bfefc27888d4b0f253ad43dc1c1f00a0eb613dddbe",
    bondingCurve: "0x07C0148262818B54aED8D10B39D2eCb774017a7B",
    status: 2,
    ammPool: "0x0000000000000000000000000000000000000000",
  },
  {
    pairId: "0xd5d2fd4fdc4fcd67803e07fc74990a492cee1f25852c5de48fa1cc39a55a2ba0",
    bondingCurve: "0x29A4C61E05515E6039290Ad61F1CE33e9BaD09f1",
    status: 2,
    ammPool: "0x0000000000000000000000000000000000000000",
  },
] as const;

export const IDENTIFIED_TESTNET_V3_MARKET: ExplicitMarketEligibility = {
  chainId: TESTNET_TRADING_CHAIN_ID,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  explicitlyEligible: false,
  established: false,
};

export function identifiedPairFiMarketId(bondingCurve: string): string {
  return `${TESTNET_TRADING_CHAIN_ID}:pairfi-native:${bondingCurve.toLowerCase()}`;
}

export function identifiedTestnetEligibilityRegistry(): ExplicitMarketEligibility[] {
  const pairfi = IDENTIFIED_PAIRFI_46630_MARKETS.map((market) => ({
    chainId: TESTNET_TRADING_CHAIN_ID,
    venueId: "pairfi-native",
    marketId: identifiedPairFiMarketId(market.bondingCurve),
    explicitlyEligible: false,
    established: false,
  }));
  return [IDENTIFIED_TESTNET_V3_MARKET, ...pairfi];
}

/** Production floors are unset. Null fields deny eligibility. */
export const UNCONFIGURED_LIQUIDITY_THRESHOLDS: LiquidityThresholdConfig = {
  minLiquidityUsd: null,
  maxVerificationAgeMs: null,
};

export function identificationGrantsEligibility(_marketId: string): false {
  return false;
}
