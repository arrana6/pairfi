/**
 * Deterministic offline trading fixtures.
 *
 * These values are labeled test data. They are not production market data,
 * not independently verified live liquidity, and not authorization to trade.
 */
import { TRADING_TERMS_VERSION, type TradingConsentRecord } from "./consent";
import type { ExplicitMarketEligibility, LiquidityThresholdConfig, LiquidityVerification } from "./eligibility";
import type { EmergencyControls } from "./emergency";
import type { MarketDataFreshnessConfig, MarketDataSnapshot } from "./freshness";
import type { SimulationAccount, SimulationRiskConfig } from "./paper-risk";
import type { SlippageImpactConfig, SlippageImpactQuote } from "./slippage-impact";

export const OFFLINE_FIXTURE_LABEL = "offline-trading-fixture" as const;
export const TESTNET_FIXTURE_LIQUIDITY_SOURCE = "offline-testnet-verifier-fixture" as const;
export const TESTNET_FIXTURE_MARKET_DATA_SOURCE = "offline-testnet-trading-fixture" as const;

export const FIXTURE_NOW = new Date("2026-12-18T12:00:00.000Z");
export const FIXTURE_MARKET_ID = "4663:uniswap-v2:0x1111111111111111111111111111111111111111";
export const FIXTURE_UNKNOWN_MARKET_ID = "4663:uniswap-v2:0x2222222222222222222222222222222222222222";
export const FIXTURE_WALLET = "0xabcabcabcabcabcabcabcabcabcabcabcabcabca";

/** Test fixture only. Not a production liquidity floor. */
export const FIXTURE_LIQUIDITY_THRESHOLDS: LiquidityThresholdConfig = {
  minLiquidityUsd: "1000",
  maxVerificationAgeMs: 60_000,
};

/** Test fixture only. Not a production freshness policy. */
export const FIXTURE_FRESHNESS: MarketDataFreshnessConfig = {
  maxAgeMs: 30_000,
};

/** Test fixture only. Not a production slippage policy. */
export const FIXTURE_SLIPPAGE: SlippageImpactConfig = {
  maxSlippageBps: 100,
  maxPriceImpactBps: 150,
};

/** Test fixture only. Not a production risk policy. */
export const FIXTURE_SIMULATION: SimulationRiskConfig = {
  maxOrderNotionalUsd: "100",
  maxPositionNotionalUsd: "250",
  maxDailyRealizedLossUsd: "50",
  marketMaxAgeMs: 30_000,
};

export const FIXTURE_MARKET: ExplicitMarketEligibility = {
  chainId: 4663,
  venueId: "uniswap-v2",
  marketId: FIXTURE_MARKET_ID,
  explicitlyEligible: true,
  established: true,
};

export const FIXTURE_LIQUIDITY: LiquidityVerification = {
  marketId: FIXTURE_MARKET_ID,
  liquidityUsd: "5000",
  verifiedAt: new Date(FIXTURE_NOW.getTime() - 10_000),
  source: "offline-independent-verifier-fixture",
  independent: true,
};

export const FIXTURE_MARKET_DATA: MarketDataSnapshot = {
  marketId: FIXTURE_MARKET_ID,
  observedAt: new Date(FIXTURE_NOW.getTime() - 5_000),
  valid: true,
  source: OFFLINE_FIXTURE_LABEL,
};

export const FIXTURE_QUOTE: SlippageImpactQuote = {
  quotedOut: "1000000",
  minOut: "990000",
  requestedSlippageBps: 100,
  referencePrice: "1.00",
  executionPrice: "1.005",
};

export const FIXTURE_ACCOUNT: SimulationAccount = {
  balanceUsd: "1000",
  openPositionUsd: "0",
  realizedLossTodayUsd: "0",
};

export const FIXTURE_CONTROLS: EmergencyControls = {
  paused: false,
  killed: false,
};

export const FIXTURE_CONSENT: TradingConsentRecord = {
  subjectId: FIXTURE_WALLET,
  subjectKind: "wallet",
  termsVersion: TRADING_TERMS_VERSION,
  termsAcceptedAt: "2026-12-18T11:00:00.000Z",
  lossAcknowledgedAt: "2026-12-18T11:00:00.000Z",
  expiresAt: "2026-12-19T11:00:00.000Z",
  revokedAt: null,
};

export const FIXTURE_PAPER_PRICE_USD = "1.005";

/**
 * Testnet-only fixture market. Must never authorize mainnet 4663.
 * Fixture eligibility is labeled test data and is not the production registry.
 * The market id is deliberately fake and must not be the allowlisted 46630 V3 pool.
 */
export const TESTNET_FIXTURE_MARKET_ID = "46630:uniswap-v3:0x1111111111111111111111111111111111111111";

export const TESTNET_FIXTURE_MARKET: ExplicitMarketEligibility = {
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_FIXTURE_MARKET_ID,
  explicitlyEligible: true,
  established: true,
};

export const TESTNET_FIXTURE_LIQUIDITY: LiquidityVerification = {
  marketId: TESTNET_FIXTURE_MARKET_ID,
  liquidityUsd: "5000",
  verifiedAt: new Date(FIXTURE_NOW.getTime() - 10_000),
  source: TESTNET_FIXTURE_LIQUIDITY_SOURCE,
  independent: true,
};

export const TESTNET_FIXTURE_MARKET_DATA: MarketDataSnapshot = {
  marketId: TESTNET_FIXTURE_MARKET_ID,
  observedAt: new Date(FIXTURE_NOW.getTime() - 5_000),
  valid: true,
  source: TESTNET_FIXTURE_MARKET_DATA_SOURCE,
};
