/**
 * Server-side trading eligibility. Default deny.
 *
 * Token indexing, discovery rows, and chain presence never authorize a market.
 * A market qualifies only when the chain, venue, explicit eligibility record,
 * and independent liquidity verification all pass. Liquidity floors are caller
 * configuration. This module does not embed a production threshold.
 *
 * A positive decision still does not enable live trading.
 */
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { parsePlain } from "@/lib/decimal-plain";
import { cmpPrice } from "@/lib/discovery/pricing";
import {
  MAINNET_TRADING_CHAIN_ID,
  TESTNET_TRADING_CHAIN_ID,
  TESTNET_V3_VENUE,
  addressListedIn,
  isSupportedTradingChain,
  knownTestnetTradingAddresses,
  marketIdBelongsToChain,
  marketIdBelongsToVenue,
  supportedTradingVenues,
} from "@/lib/trading/chains";
import { LIVE_TRADING_ENABLED } from "./live-gate";

const ALLOWLISTED_TESTNET_V3_MARKET_ID =
  `${TESTNET_TRADING_CHAIN_ID}:uniswap-v3:${TESTNET_V3_VENUE.pool.toLowerCase()}`;

/** Mainnet chain id retained for existing callers. Testnet 46630 is also supported. */
export const TRADING_CHAIN_ID = ROBINHOOD_CHAIN_ID;
export const MAINNET_ELIGIBILITY_CHAIN_ID = MAINNET_TRADING_CHAIN_ID;

export const ELIGIBILITY_REASON = {
  CHAIN_UNSUPPORTED: "CHAIN_UNSUPPORTED",
  VENUE_UNSUPPORTED: "VENUE_UNSUPPORTED",
  MARKET_UNKNOWN: "MARKET_UNKNOWN",
  MARKET_NOT_ELIGIBLE: "MARKET_NOT_ELIGIBLE",
  ALLOWLISTED_V3_REQUIRES_ENGINEERING_POLICY: "ALLOWLISTED_V3_REQUIRES_ENGINEERING_POLICY",
  LIQUIDITY_UNVERIFIED: "LIQUIDITY_UNVERIFIED",
  LIQUIDITY_UNKNOWN: "LIQUIDITY_UNKNOWN",
  LIQUIDITY_STALE: "LIQUIDITY_STALE",
  LIQUIDITY_INSUFFICIENT: "LIQUIDITY_INSUFFICIENT",
  THRESHOLDS_UNCONFIGURED: "THRESHOLDS_UNCONFIGURED",
  TOKEN_INDEX_NOT_AUTHORIZATION: "TOKEN_INDEX_NOT_AUTHORIZATION",
  MARKET_CHAIN_MISMATCH: "MARKET_CHAIN_MISMATCH",
  TESTNET_FIXTURE_ON_MAINNET: "TESTNET_FIXTURE_ON_MAINNET",
  LIVE_TRADING_DISABLED: "LIVE_TRADING_DISABLED",
} as const;

export type EligibilityReasonCode = (typeof ELIGIBILITY_REASON)[keyof typeof ELIGIBILITY_REASON];

export type EligibilityReason = {
  code: EligibilityReasonCode;
  message: string;
};

/** Operator-supplied floors. Null fields mean "not configured" and deny. */
export type LiquidityThresholdConfig = {
  minLiquidityUsd: string | null;
  maxVerificationAgeMs: number | null;
};

export type ExplicitMarketEligibility = {
  chainId: number;
  venueId: string;
  marketId: string;
  explicitlyEligible: boolean;
  established: boolean;
};

export type LiquidityVerification = {
  marketId: string;
  liquidityUsd: string | null;
  verifiedAt: Date | null;
  source: string;
  independent: boolean;
};

export type TradingEligibilityInput = {
  chainId: number;
  venueId: string;
  marketId: string;
  registry: readonly ExplicitMarketEligibility[];
  liquidity: LiquidityVerification | null;
  thresholds: LiquidityThresholdConfig | null;
  /** True when the only evidence is token identification or an index hit. */
  indexedTokenOnly?: boolean;
  /** True when the eligibility inputs came from a testnet fixture or policy. */
  testnetFixture?: boolean;
  now: Date;
};

export type EligibilityDecision = {
  eligible: boolean;
  liveTradingEnabled: false;
  reasons: EligibilityReason[];
};

const REASON_MESSAGE: Record<EligibilityReasonCode, string> = {
  CHAIN_UNSUPPORTED: "Trading is limited to Robinhood testnet 46630 and mainnet 4663.",
  VENUE_UNSUPPORTED: "This DEX venue is not supported for trading.",
  MARKET_UNKNOWN: "This market is not an explicitly registered established market.",
  MARKET_NOT_ELIGIBLE: "This market is not explicitly eligible for trading.",
  ALLOWLISTED_V3_REQUIRES_ENGINEERING_POLICY:
    "The allowlisted 46630 V3 pool cannot receive production eligibility from fixtures or fabricated USD liquidity.",
  LIQUIDITY_UNVERIFIED: "Liquidity has not been independently verified.",
  LIQUIDITY_UNKNOWN: "Verified liquidity is missing or not a usable amount.",
  LIQUIDITY_STALE: "Liquidity verification is missing or no longer recent.",
  LIQUIDITY_INSUFFICIENT: "Independently verified liquidity is below the configured floor.",
  THRESHOLDS_UNCONFIGURED: "Liquidity thresholds are not configured.",
  TOKEN_INDEX_NOT_AUTHORIZATION: "Token identification or indexing does not authorize trading.",
  MARKET_CHAIN_MISMATCH: "The market identifier does not belong to the selected chain.",
  TESTNET_FIXTURE_ON_MAINNET: "Testnet fixtures cannot authorize mainnet trading.",
  LIVE_TRADING_DISABLED: "Live trading is disabled.",
};

const INDEPENDENT_LIQUIDITY_SOURCES = new Set([
  "independent-liquidity-verifier",
  "offline-independent-verifier-fixture",
  "offline-testnet-verifier-fixture",
]);

const TESTNET_FIXTURE_SOURCES = new Set(["offline-testnet-verifier-fixture", "offline-testnet-trading-fixture"]);

export function supportedTradingVenueIds(chainId = TRADING_CHAIN_ID): readonly string[] {
  return supportedTradingVenues(chainId);
}

function reason(code: EligibilityReasonCode): EligibilityReason {
  return { code, message: REASON_MESSAGE[code] };
}

function push(reasons: EligibilityReason[], code: EligibilityReasonCode) {
  if (!reasons.some((item) => item.code === code)) reasons.push(reason(code));
}

function positiveUsd(value: string | null | undefined): boolean {
  if (value == null) return false;
  const parsed = parsePlain(value);
  if (!parsed || parsed.neg || parsed.unscaled <= 0n) return false;
  return cmpPrice(value, "0") > 0;
}

function thresholdsReady(thresholds: LiquidityThresholdConfig | null): thresholds is LiquidityThresholdConfig & {
  minLiquidityUsd: string;
  maxVerificationAgeMs: number;
} {
  if (!thresholds) return false;
  if (!positiveUsd(thresholds.minLiquidityUsd)) return false;
  const age = thresholds.maxVerificationAgeMs;
  return typeof age === "number" && Number.isInteger(age) && age > 0;
}

/**
 * Evaluate whether a market may be considered at all.
 * Eligible is false unless every requirement passes. Live trading stays off.
 */
export function evaluateTradingEligibility(input: TradingEligibilityInput): EligibilityDecision {
  const reasons: EligibilityReason[] = [];

  if (LIVE_TRADING_ENABLED !== false) {
    push(reasons, ELIGIBILITY_REASON.LIVE_TRADING_DISABLED);
  }

  if (!isSupportedTradingChain(input.chainId)) {
    push(reasons, ELIGIBILITY_REASON.CHAIN_UNSUPPORTED);
  }

  const venueAllowed = supportedTradingVenueIds(input.chainId).includes(input.venueId);
  if (!venueAllowed) {
    push(reasons, ELIGIBILITY_REASON.VENUE_UNSUPPORTED);
  }

  if (!marketIdBelongsToChain(input.marketId, input.chainId) || !marketIdBelongsToVenue(input.marketId, input.chainId, input.venueId)) {
    push(reasons, ELIGIBILITY_REASON.MARKET_CHAIN_MISMATCH);
  }

  const liquiditySource = input.liquidity?.source.trim().toLowerCase() ?? "";
  if (
    input.chainId === MAINNET_TRADING_CHAIN_ID &&
    (input.testnetFixture === true ||
      TESTNET_FIXTURE_SOURCES.has(liquiditySource) ||
      addressListedIn(input.marketId, knownTestnetTradingAddresses()))
  ) {
    push(reasons, ELIGIBILITY_REASON.TESTNET_FIXTURE_ON_MAINNET);
  }

  const registered = input.registry.find(
    (market) =>
      market.chainId === input.chainId &&
      market.venueId === input.venueId &&
      market.marketId === input.marketId,
  );
  if (!registered) {
    push(reasons, ELIGIBILITY_REASON.MARKET_UNKNOWN);
  } else if (!registered.explicitlyEligible || !registered.established) {
    push(reasons, ELIGIBILITY_REASON.MARKET_NOT_ELIGIBLE);
  }

  if (input.marketId.toLowerCase() === ALLOWLISTED_TESTNET_V3_MARKET_ID) {
    push(reasons, ELIGIBILITY_REASON.ALLOWLISTED_V3_REQUIRES_ENGINEERING_POLICY);
    push(reasons, ELIGIBILITY_REASON.MARKET_NOT_ELIGIBLE);
  }

  if (input.indexedTokenOnly) {
    push(reasons, ELIGIBILITY_REASON.TOKEN_INDEX_NOT_AUTHORIZATION);
  }

  if (!thresholdsReady(input.thresholds)) {
    push(reasons, ELIGIBILITY_REASON.THRESHOLDS_UNCONFIGURED);
  }

  const liquidity = input.liquidity;
  const source = liquidity?.source.trim().toLowerCase() ?? "";
  const independent =
    liquidity != null &&
    liquidity.independent === true &&
    liquidity.marketId === input.marketId &&
    INDEPENDENT_LIQUIDITY_SOURCES.has(source);
  if (!independent) {
    push(reasons, ELIGIBILITY_REASON.LIQUIDITY_UNVERIFIED);
  }

  if (!liquidity || !positiveUsd(liquidity.liquidityUsd)) {
    push(reasons, ELIGIBILITY_REASON.LIQUIDITY_UNKNOWN);
  }

  const verifiedAt = liquidity?.verifiedAt ?? null;
  if (!(verifiedAt instanceof Date) || Number.isNaN(verifiedAt.getTime()) || verifiedAt.getTime() > input.now.getTime()) {
    push(reasons, ELIGIBILITY_REASON.LIQUIDITY_STALE);
  } else if (
    thresholdsReady(input.thresholds) &&
    input.now.getTime() - verifiedAt.getTime() > input.thresholds.maxVerificationAgeMs
  ) {
    push(reasons, ELIGIBILITY_REASON.LIQUIDITY_STALE);
  }

  if (
    independent &&
    liquidity &&
    positiveUsd(liquidity.liquidityUsd) &&
    thresholdsReady(input.thresholds) &&
    cmpPrice(liquidity.liquidityUsd as string, input.thresholds.minLiquidityUsd) < 0
  ) {
    push(reasons, ELIGIBILITY_REASON.LIQUIDITY_INSUFFICIENT);
  }

  const blocking = reasons.filter((item) => item.code !== ELIGIBILITY_REASON.LIVE_TRADING_DISABLED);
  return {
    eligible: blocking.length === 0,
    liveTradingEnabled: false,
    reasons,
  };
}
