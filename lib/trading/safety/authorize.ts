/**
 * Single authorization entry. Live mode and bypass flags never succeed.
 * Simulation can succeed only after emergency, eligibility, freshness,
 * recorded consent, slippage/impact, and paper risk controls all pass.
 */
import { consentFromCheckbox, validateTradingConsent, type ClientConsentCheckbox, type ConsentReason, type TradingConsentRecord } from "./consent";
import { evaluateEmergencyStop, type EmergencyControls, type EmergencyReason } from "./emergency";
import { evaluateTradingEligibility, type EligibilityReason, type TradingEligibilityInput } from "./eligibility";
import { evaluateMarketDataFreshness, type FreshnessReason, type MarketDataFreshnessConfig, type MarketDataSnapshot } from "./freshness";
import { LIVE_TRADING_ENABLED, refuseLiveTransaction } from "./live-gate";
import { evaluatePaperOrder, type PaperOrderInput, type PaperReason } from "./paper-risk";
import { evaluateSlippageAndImpact, type SlippageImpactConfig, type SlippageImpactQuote, type SlippageReason } from "./slippage-impact";
import {
  evaluateTestnetEngineeringEligibility,
  type TestnetEngineeringEligibilityInput,
  type TestnetEngineeringReason,
} from "./testnet-eligibility";
import {
  evaluateTestnetEngineeringRisk,
  testnetRiskClockSeconds,
  type TestnetEngineeringRiskInput,
  type TestnetRiskReason,
} from "./testnet-risk";
import {
  TESTNET_MAX_PRICE_IMPACT_BPS,
  TESTNET_MAX_SLIPPAGE_BPS,
  TESTNET_QUOTE_MAX_AGE_MS,
  testnetClockEquals,
  testnetTimestampWithinAge,
} from "./testnet-policy";

export const AUTHORIZATION_REASON = {
  LIVE_TRADING_DISABLED: "LIVE_TRADING_DISABLED",
  AUTHORIZATION_BYPASS_REJECTED: "AUTHORIZATION_BYPASS_REJECTED",
  SIMULATION_CONTEXT_MISSING: "SIMULATION_CONTEXT_MISSING",
  CONSENT_SUBJECT_MISMATCH: "CONSENT_SUBJECT_MISMATCH",
  DEDICATED_WALLET_MISMATCH: "DEDICATED_WALLET_MISMATCH",
  TESTNET_ENGINEERING_ON_MAINNET: "TESTNET_ENGINEERING_ON_MAINNET",
  TESTNET_ENGINEERING_CONTEXT_MISSING: "TESTNET_ENGINEERING_CONTEXT_MISSING",
  EXECUTABLE_QUOTE_MISMATCH: "EXECUTABLE_QUOTE_MISMATCH",
  ENGINEERING_FRESHNESS_WIDENED: "ENGINEERING_FRESHNESS_WIDENED",
  ENGINEERING_SLIPPAGE_WIDENED: "ENGINEERING_SLIPPAGE_WIDENED",
  ENGINEERING_CLOCK_MISMATCH: "ENGINEERING_CLOCK_MISMATCH",
  ENGINEERING_RISK_CLOCK_MISMATCH: "ENGINEERING_RISK_CLOCK_MISMATCH",
  EXECUTABLE_QUOTE_STALE: "EXECUTABLE_QUOTE_STALE",
} as const;

export type AuthorizationReason = {
  code: string;
  message: string;
};

export type TradingAuthorizationInput = {
  mode: "live" | "simulation";
  /** Ignored as permission. Any true value is rejected. */
  bypass?: boolean;
  eligibility: TradingEligibilityInput;
  /**
   * Default production path keeps established-market and USD liquidity rules.
   * Testnet engineering is a separate 46630-only policy and never authorizes mainnet.
   */
  eligibilityPolicy?: "production" | "testnet-engineering";
  testnetEngineering?: TestnetEngineeringEligibilityInput | null;
  testnetRisk?: TestnetEngineeringRiskInput | null;
  consent: TradingConsentRecord | null;
  /** Authenticated trader. Consent must belong to this subject. */
  subject?: { subjectKind: "user" | "wallet"; subjectId: string } | null;
  /** Present only to prove UI state cannot replace a stored record. */
  clientCheckbox?: ClientConsentCheckbox | null;
  paper?: Omit<PaperOrderInput, "now" | "marketId" | "live"> | null;
  emergency?: EmergencyControls | null;
  marketData?: MarketDataSnapshot | null;
  freshness?: MarketDataFreshnessConfig | null;
  slippage?: SlippageImpactQuote | null;
  slippageConfig?: SlippageImpactConfig | null;
};

export type TradingAuthorizationDecision = {
  authorized: boolean;
  liveAuthorized: false;
  mode: "live" | "simulation";
  reasons: AuthorizationReason[];
};

function fromEligibility(reasons: EligibilityReason[]): AuthorizationReason[] {
  return reasons.filter((item) => item.code !== "LIVE_TRADING_DISABLED").map((item) => ({ code: item.code, message: item.message }));
}

function fromConsent(reasons: ConsentReason[]): AuthorizationReason[] {
  return reasons.map((item) => ({ code: item.code, message: item.message }));
}

function fromPaper(reasons: PaperReason[]): AuthorizationReason[] {
  return reasons.filter((item) => item.code !== "LIVE_EXECUTION_FORBIDDEN").map((item) => ({ code: item.code, message: item.message }));
}

function fromCoded(reasons: readonly { code: string; message: string }[]): AuthorizationReason[] {
  return reasons.map((item) => ({ code: item.code, message: item.message }));
}

function fromTestnetEligibility(reasons: TestnetEngineeringReason[]): AuthorizationReason[] {
  return reasons.filter((item) => item.code !== "LIVE_TRADING_DISABLED").map((item) => ({ code: item.code, message: item.message }));
}

function fromTestnetRisk(reasons: TestnetRiskReason[]): AuthorizationReason[] {
  return reasons.map((item) => ({ code: item.code, message: item.message }));
}

export function authorizeTrading(input: TradingAuthorizationInput): TradingAuthorizationDecision {
  const reasons: AuthorizationReason[] = [];
  const now = input.eligibility.now;

  if (input.mode === "live" || LIVE_TRADING_ENABLED !== false) {
    reasons.push({
      code: AUTHORIZATION_REASON.LIVE_TRADING_DISABLED,
      message: "Live trading is disabled. No transaction will be created.",
    });
    try {
      refuseLiveTransaction({ mode: input.mode, bypass: input.bypass === true });
    } catch {
      // Refusal is the successful outcome for a live attempt.
    }
  }

  if (input.bypass === true) {
    reasons.push({
      code: AUTHORIZATION_REASON.AUTHORIZATION_BYPASS_REJECTED,
      message: "Authorization bypass is rejected.",
    });
  }

  if (input.clientCheckbox && consentFromCheckbox(input.clientCheckbox) == null && !input.consent) {
    reasons.push({
      code: "CLIENT_CHECKBOX_NOT_AUTHORIZATION",
      message: "A checkbox on the page does not authorize trading.",
    });
  }

  const emergency = evaluateEmergencyStop(input.emergency ?? input.paper?.controls ?? null);
  reasons.push(...fromCoded(emergency.reasons as EmergencyReason[]));

  const engineeringPolicy = input.eligibilityPolicy === "testnet-engineering";
  if (engineeringPolicy && (input.eligibility.chainId === 4663 || input.testnetEngineering?.chainId === 4663)) {
    reasons.push({
      code: AUTHORIZATION_REASON.TESTNET_ENGINEERING_ON_MAINNET,
      message: "Testnet engineering eligibility cannot authorize mainnet trading.",
    });
  }

  const productionEligibility = evaluateTradingEligibility(input.eligibility);
  if (engineeringPolicy && !testnetClockEquals(now, input.testnetEngineering?.now)) {
    reasons.push({
      code: AUTHORIZATION_REASON.ENGINEERING_CLOCK_MISMATCH,
      message: "Testnet engineering authorization requires the engineering clock to equal eligibility.now.",
    });
  }
  const eligibilityNowSeconds = testnetRiskClockSeconds(now);
  if (engineeringPolicy && input.testnetRisk?.nowSeconds !== eligibilityNowSeconds) {
    reasons.push({
      code: AUTHORIZATION_REASON.ENGINEERING_RISK_CLOCK_MISMATCH,
      message: "Testnet engineering authorization requires testnetRisk.nowSeconds to equal floor(eligibility.now / 1000).",
    });
  }
  if (
    engineeringPolicy &&
    !testnetTimestampWithinAge(input.testnetEngineering?.proof?.verifiedAt, now, TESTNET_QUOTE_MAX_AGE_MS)
  ) {
    reasons.push({
      code: AUTHORIZATION_REASON.EXECUTABLE_QUOTE_STALE,
      message: "Engineering authorization requires an executable quote proof within the 30-second freshness cap.",
    });
  }
  const testnetEligibility = engineeringPolicy
    ? input.testnetEngineering
      ? evaluateTestnetEngineeringEligibility({ ...input.testnetEngineering, now })
      : null
    : null;
  if (engineeringPolicy && !input.testnetEngineering) {
    reasons.push({
      code: AUTHORIZATION_REASON.TESTNET_ENGINEERING_CONTEXT_MISSING,
      message: "Testnet engineering authorization requires an explicit engineering eligibility context.",
    });
  }
  const eligibilityEligible = engineeringPolicy ? testnetEligibility?.eligible === true : productionEligibility.eligible;
  if (engineeringPolicy) {
    reasons.push(...fromTestnetEligibility(testnetEligibility?.reasons ?? []));
  } else {
    reasons.push(...fromEligibility(productionEligibility.reasons));
  }
  const marketDataSource = input.marketData?.source.trim().toLowerCase() ?? "";
  if (
    input.eligibility.chainId === 4663 &&
    (engineeringPolicy ||
      input.eligibility.testnetFixture === true ||
      input.eligibility.liquidity?.source.trim().toLowerCase() === "offline-testnet-verifier-fixture" ||
      input.eligibility.liquidity?.source.trim().toLowerCase() === "verified-testnet-executable-liquidity" ||
      marketDataSource === "offline-testnet-trading-fixture" ||
      marketDataSource === "verified-testnet-quote")
  ) {
    reasons.push({
      code: "TESTNET_FIXTURE_ON_MAINNET",
      message: "Testnet fixtures cannot authorize mainnet trading.",
    });
  }

  let freshnessConfig = input.freshness ?? null;
  if (engineeringPolicy) {
    const requestedAge = input.freshness?.maxAgeMs;
    if (
      input.freshness != null &&
      (requestedAge == null || !Number.isInteger(requestedAge) || requestedAge <= 0 || requestedAge > TESTNET_QUOTE_MAX_AGE_MS)
    ) {
      reasons.push({
        code: AUTHORIZATION_REASON.ENGINEERING_FRESHNESS_WIDENED,
        message: "Testnet engineering freshness cannot exceed the configured quote-age cap.",
      });
    }
    freshnessConfig = {
      maxAgeMs:
        requestedAge != null && Number.isInteger(requestedAge) && requestedAge > 0 && requestedAge <= TESTNET_QUOTE_MAX_AGE_MS
          ? requestedAge
          : TESTNET_QUOTE_MAX_AGE_MS,
    };
  }
  const freshness = evaluateMarketDataFreshness({
    marketId: input.eligibility.marketId,
    snapshot: input.marketData ?? null,
    config: freshnessConfig,
    now,
  });
  reasons.push(...fromCoded(freshness.reasons as FreshnessReason[]));

  const consent = validateTradingConsent(input.consent, now);
  reasons.push(...fromConsent(consent.reasons));
  const subject = input.subject;
  const consentBound =
    subject != null &&
    input.consent != null &&
    input.consent.subjectKind === subject.subjectKind &&
    input.consent.subjectId.trim().toLowerCase() === subject.subjectId.trim().toLowerCase();
  if (!consentBound) {
    reasons.push({
      code: AUTHORIZATION_REASON.CONSENT_SUBJECT_MISMATCH,
      message: "Recorded consent does not belong to the authenticated trader.",
    });
  }
  if (engineeringPolicy) {
    const dedicated = input.testnetRisk?.dedicatedWallet?.trim().toLowerCase() ?? "";
    const subjectId = subject?.subjectId.trim().toLowerCase() ?? "";
    if (!dedicated || !subjectId || dedicated !== subjectId) {
      reasons.push({
        code: AUTHORIZATION_REASON.DEDICATED_WALLET_MISMATCH,
        message: "Testnet engineering authorization requires the dedicated wallet to match the authenticated trader.",
      });
    }
  }

  let slippageConfig = input.slippageConfig ?? null;
  if (engineeringPolicy) {
    const requestedSlippage = input.slippageConfig?.maxSlippageBps;
    const requestedImpact = input.slippageConfig?.maxPriceImpactBps;
    if (
      input.slippageConfig != null &&
      (requestedSlippage == null ||
        requestedImpact == null ||
        requestedSlippage > TESTNET_MAX_SLIPPAGE_BPS ||
        requestedImpact > TESTNET_MAX_PRICE_IMPACT_BPS)
    ) {
      reasons.push({
        code: AUTHORIZATION_REASON.ENGINEERING_SLIPPAGE_WIDENED,
        message: "Testnet engineering slippage cannot exceed the configured 1% cap.",
      });
    }
    slippageConfig = {
      maxSlippageBps:
        requestedSlippage != null && requestedSlippage > 0 && requestedSlippage <= TESTNET_MAX_SLIPPAGE_BPS
          ? requestedSlippage
          : TESTNET_MAX_SLIPPAGE_BPS,
      maxPriceImpactBps:
        requestedImpact != null && requestedImpact > 0 && requestedImpact <= TESTNET_MAX_PRICE_IMPACT_BPS
          ? requestedImpact
          : TESTNET_MAX_PRICE_IMPACT_BPS,
    };
    const proofOut = input.testnetEngineering?.proof?.quoteAmountOut ?? null;
    const authorizedOut = input.slippage?.quotedOut ?? null;
    if (proofOut == null || authorizedOut == null || proofOut !== authorizedOut) {
      reasons.push({
        code: AUTHORIZATION_REASON.EXECUTABLE_QUOTE_MISMATCH,
        message: "Authorized output must equal the verified executable quote.",
      });
    }
  }
  const slippage = evaluateSlippageAndImpact({
    config: slippageConfig,
    quote: input.slippage ?? null,
  });
  reasons.push(...fromCoded(slippage.reasons as SlippageReason[]));

  let paperAllowed = false;
  let testnetRiskAllowed = false;
  if (input.mode === "simulation") {
    if (engineeringPolicy) {
      const testnetRisk = evaluateTestnetEngineeringRisk(input.testnetRisk ?? null, eligibilityNowSeconds);
      reasons.push(...fromTestnetRisk(testnetRisk.reasons));
      testnetRiskAllowed = testnetRisk.allowed;
    } else if (!input.paper) {
      reasons.push({
        code: AUTHORIZATION_REASON.SIMULATION_CONTEXT_MISSING,
        message: "Simulation cannot run without an explicit risk configuration.",
      });
    } else {
      const paper = evaluatePaperOrder({
        ...input.paper,
        marketId: input.eligibility.marketId,
        now,
        live: false,
      });
      reasons.push(...fromPaper(paper.reasons));
      paperAllowed = paper.allowed;
    }
  }

  const simulationAllowed =
    input.mode === "simulation" &&
    input.bypass !== true &&
    emergency.stopped === false &&
    eligibilityEligible &&
    freshness.fresh &&
    consent.accepted &&
    consentBound &&
    slippage.allowed &&
    (engineeringPolicy ? testnetRiskAllowed : paperAllowed) &&
    reasons.length === 0;

  return {
    authorized: simulationAllowed,
    liveAuthorized: false,
    mode: input.mode,
    reasons,
  };
}
