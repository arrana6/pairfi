/**
 * Offline trading-safety checks. No RPC, database, keys, or transactions.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import {
  AUTHORIZATION_REASON,
  AUTOPILOT_ENABLED,
  CONSENT_REASON,
  ELIGIBILITY_REASON,
  EMERGENCY_REASON,
  FIXTURE_ACCOUNT,
  FIXTURE_CONSENT,
  FIXTURE_CONTROLS,
  FIXTURE_FRESHNESS,
  FIXTURE_LIQUIDITY,
  FIXTURE_LIQUIDITY_THRESHOLDS,
  FIXTURE_MARKET,
  FIXTURE_MARKET_DATA,
  FIXTURE_MARKET_ID,
  FIXTURE_NOW,
  FIXTURE_PAPER_PRICE_USD,
  FIXTURE_QUOTE,
  FIXTURE_SIMULATION,
  FIXTURE_SLIPPAGE,
  FIXTURE_WALLET,
  FRESHNESS_REASON,
  LIVE_TRADING_ENABLED,
  LiveTradingDisabledError,
  PAPER_REASON,
  SLIPPAGE_REASON,
  TRADING_CHAIN_ID,
  TRADING_LOSS_DISCLOSURE,
  TRADING_TERMS_VERSION,
  PersistentConsentStore,
  IDENTIFIED_TESTNET_V3_MARKET,
  TESTNET_V3_MARKET_ID,
  UNCONFIGURED_LIQUIDITY_THRESHOLDS,
  evaluateOfflineTradingAgent,
  identificationGrantsEligibility,
  identifiedPairFiMarketId,
  identifiedTestnetEligibilityRegistry,
  IDENTIFIED_PAIRFI_46630_MARKETS,
  observationToLiquidityVerification,
  recordedTestnetV3LiquidityObservation,
  committedTestnetOraclesAreMocks,
  identifiedV3TokensMatchPairFiQuoteAssets,
  mockOracleGrantsIndependentUsdLiquidity,
  mockOraclePriceToLiquidityUsd,
  TESTNET_ENGINEERING_V3_MARKET,
  TESTNET_FIXTURE_LIQUIDITY,
  TESTNET_FIXTURE_MARKET,
  TESTNET_FIXTURE_MARKET_ID,
  TESTNET_MAX_SWAP_WETH_WEI,
  TESTNET_QUOTE_MAX_AGE_MS,
  TESTNET_RISK_REASON,
  addressesMatchAllowlist,
  testnetSwapAmountAllowed,
  testnetWethInputRequired,
  assertEngineeringProofVerifiedAtNotRestamped,
  balancesGrantExecutableLiquidity,
  engineeringProofFromStoredVerification,
  evaluateTestnetEngineeringEligibility,
  evaluateTestnetEngineeringRisk,
  productionEligibilityFromTestnetEngineering,
  requireFreshStoredEngineeringProof,
  testnetEngineeringEligibilityRegistry,
  testnetRiskClockSeconds,
  walletAuthenticationAuthorizesTrading,
  recordClientTradingConsent,
  readClientConsentStore,
  authorizeTrading,
  consentFromCheckbox,
  currentTradingDisclosures,
  evaluateAutopilotIntent,
  evaluateMarketDataFreshness,
  evaluatePaperOrder,
  evaluateSlippageAndImpact,
  evaluateTradingEligibility,
  executePaperOrder,
  liveTradingStatus,
  loadConsentStore,
  refuseLiveTransaction,
  serializeConsentSnapshot,
  supportedTradingVenueIds,
  validateTradingConsent,
  type ExplicitMarketEligibility,
  type LiquidityThresholdConfig,
  type LiquidityVerification,
  type SimulationAccount,
  type SimulationControls,
  type SimulationRiskConfig,
  type TradingConsentRecord,
  type ExecutableLiquidityProof,
  type TradingEligibilityInput,
} from "../lib/trading/safety";

const NOW = FIXTURE_NOW;
const MARKET_ID = FIXTURE_MARKET_ID;
const UNKNOWN_MARKET = "4663:uniswap-v2:0x2222222222222222222222222222222222222222";
const WALLET = FIXTURE_WALLET;

/** Test fixture only. Not a production liquidity floor. */
const TEST_THRESHOLDS: LiquidityThresholdConfig = FIXTURE_LIQUIDITY_THRESHOLDS;

const TEST_SIMULATION: SimulationRiskConfig = FIXTURE_SIMULATION;

function codes(reasons: readonly { code: string }[]): string[] {
  return reasons.map((reason) => reason.code);
}

function has(reasons: readonly { code: string }[], code: string): boolean {
  return reasons.some((reason) => reason.code === code);
}

function market(overrides: Partial<ExplicitMarketEligibility> = {}): ExplicitMarketEligibility {
  return {
    ...FIXTURE_MARKET,
    ...overrides,
  };
}

function liquidity(overrides: Partial<LiquidityVerification> = {}): LiquidityVerification {
  return {
    ...FIXTURE_LIQUIDITY,
    source: "independent-liquidity-verifier",
    ...overrides,
  };
}

function eligibility(overrides: Partial<TradingEligibilityInput> = {}): TradingEligibilityInput {
  return {
    chainId: TRADING_CHAIN_ID,
    venueId: "uniswap-v2",
    marketId: MARKET_ID,
    registry: [market()],
    liquidity: liquidity(),
    thresholds: TEST_THRESHOLDS,
    now: NOW,
    ...overrides,
  };
}

function consent(overrides: Partial<TradingConsentRecord> = {}): TradingConsentRecord {
  return {
    ...FIXTURE_CONSENT,
    ...overrides,
  };
}

function account(overrides: Partial<SimulationAccount> = {}): SimulationAccount {
  return {
    ...FIXTURE_ACCOUNT,
    ...overrides,
  };
}

function controls(overrides: Partial<SimulationControls> = {}): SimulationControls {
  return { ...FIXTURE_CONTROLS, ...overrides };
}

function authorizedSimulation(overrides: Partial<Parameters<typeof authorizeTrading>[0]> = {}) {
  return authorizeTrading({
    mode: "simulation",
    eligibility: eligibility(),
    consent: consent(),
    subject: { subjectKind: "wallet", subjectId: WALLET },
    emergency: controls(),
    marketData: FIXTURE_MARKET_DATA,
    freshness: FIXTURE_FRESHNESS,
    slippage: FIXTURE_QUOTE,
    slippageConfig: FIXTURE_SLIPPAGE,
    paper: {
      config: TEST_SIMULATION,
      account: account(),
      controls: controls(),
      quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
      orderNotionalUsd: "25",
    },
    ...overrides,
  });
}

function paper(overrides: Partial<Parameters<typeof evaluatePaperOrder>[0]> = {}) {
  return evaluatePaperOrder({
    config: TEST_SIMULATION,
    account: account(),
    controls: controls(),
    quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 5_000), valid: true },
    marketId: MARKET_ID,
    orderNotionalUsd: "25",
    now: NOW,
    ...overrides,
  });
}

function assertDenied(reasons: readonly { code: string }[], code: string) {
  assert.equal(has(reasons, code), true, `expected ${code}, got ${codes(reasons).join(",")}`);
}

const venues = supportedTradingVenueIds();
assert.equal(TRADING_CHAIN_ID, 4663);
assert.deepEqual([...venues].sort(), ["uniswap-v2", "uniswap-v4"]);
assert.equal(LIVE_TRADING_ENABLED, false);
assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
assert.deepEqual(liveTradingStatus(), { liveTradingEnabled: false, execution: "refused" });

const unknown = evaluateTradingEligibility(eligibility({ marketId: UNKNOWN_MARKET, registry: [market()] }));
assert.equal(unknown.eligible, false);
assert.equal(unknown.liveTradingEnabled, false);
assertDenied(unknown.reasons, ELIGIBILITY_REASON.MARKET_UNKNOWN);

for (const chainId of [1, 0]) {
  const decision = evaluateTradingEligibility(eligibility({ chainId, registry: [market({ chainId })] }));
  assert.equal(decision.eligible, false);
  assertDenied(decision.reasons, ELIGIBILITY_REASON.CHAIN_UNSUPPORTED);
}

const testnetOnMainnetVenue = evaluateTradingEligibility(
  eligibility({ chainId: 46630, venueId: "uniswap-v2", marketId: "46630:uniswap-v2:0x1111111111111111111111111111111111111111", registry: [market({ chainId: 46630, venueId: "uniswap-v2", marketId: "46630:uniswap-v2:0x1111111111111111111111111111111111111111" })] }),
);
assert.equal(testnetOnMainnetVenue.eligible, false);
assertDenied(testnetOnMainnetVenue.reasons, ELIGIBILITY_REASON.VENUE_UNSUPPORTED);

const testnetFixtureOnMainnet = evaluateTradingEligibility(eligibility({ testnetFixture: true }));
assert.equal(testnetFixtureOnMainnet.eligible, false);
assertDenied(testnetFixtureOnMainnet.reasons, ELIGIBILITY_REASON.TESTNET_FIXTURE_ON_MAINNET);

for (const venueId of ["uniswap-v3", "pairfi-native", "sushiswap"]) {
  const decision = evaluateTradingEligibility(
    eligibility({ venueId, registry: [market({ venueId })], liquidity: liquidity() }),
  );
  assert.equal(decision.eligible, false);
  assertDenied(decision.reasons, ELIGIBILITY_REASON.VENUE_UNSUPPORTED);
}

const indexerLiquidity = evaluateTradingEligibility(
  eligibility({ liquidity: liquidity({ independent: false, source: "indexer" }) }),
);
assert.equal(indexerLiquidity.eligible, false);
assertDenied(indexerLiquidity.reasons, ELIGIBILITY_REASON.LIQUIDITY_UNVERIFIED);

const cacheLiquidity = evaluateTradingEligibility(
  eligibility({ liquidity: liquidity({ independent: true, source: "cache" }) }),
);
assert.equal(cacheLiquidity.eligible, false);
assertDenied(cacheLiquidity.reasons, ELIGIBILITY_REASON.LIQUIDITY_UNVERIFIED);

const stale = evaluateTradingEligibility(
  eligibility({ liquidity: liquidity({ verifiedAt: new Date(NOW.getTime() - 120_000) }) }),
);
assert.equal(stale.eligible, false);
assertDenied(stale.reasons, ELIGIBILITY_REASON.LIQUIDITY_STALE);

const unknownLiquidity = evaluateTradingEligibility(eligibility({ liquidity: liquidity({ liquidityUsd: null }) }));
assertDenied(unknownLiquidity.reasons, ELIGIBILITY_REASON.LIQUIDITY_UNKNOWN);

const thin = evaluateTradingEligibility(eligibility({ liquidity: liquidity({ liquidityUsd: "999.99" }) }));
assertDenied(thin.reasons, ELIGIBILITY_REASON.LIQUIDITY_INSUFFICIENT);

const unconfigured = evaluateTradingEligibility(eligibility({ thresholds: null }));
assert.equal(unconfigured.eligible, false);
assertDenied(unconfigured.reasons, ELIGIBILITY_REASON.THRESHOLDS_UNCONFIGURED);

const indexedOnly = evaluateTradingEligibility(eligibility({ indexedTokenOnly: true }));
assert.equal(indexedOnly.eligible, false);
assertDenied(indexedOnly.reasons, ELIGIBILITY_REASON.TOKEN_INDEX_NOT_AUTHORIZATION);

const notEstablished = evaluateTradingEligibility(
  eligibility({ registry: [market({ explicitlyEligible: false, established: false })] }),
);
assertDenied(notEstablished.reasons, ELIGIBILITY_REASON.MARKET_NOT_ELIGIBLE);

const eligible = evaluateTradingEligibility(eligibility());
assert.equal(eligible.eligible, true);
assert.equal(eligible.liveTradingEnabled, false);
assert.deepEqual(eligible.reasons, []);

const v4 = evaluateTradingEligibility(
  eligibility({
    venueId: "uniswap-v4",
    marketId: "4663:uniswap-v4:pool",
    registry: [market({ venueId: "uniswap-v4", marketId: "4663:uniswap-v4:pool" })],
    liquidity: liquidity({ marketId: "4663:uniswap-v4:pool" }),
  }),
);
assert.equal(v4.eligible, true);
assert.equal(v4.liveTradingEnabled, false);

assert.equal(consentFromCheckbox({ termsChecked: true, lossChecked: true }), null);

const missingConsent = validateTradingConsent(null, NOW);
assert.equal(missingConsent.accepted, false);
assertDenied(missingConsent.reasons, CONSENT_REASON.CONSENT_MISSING);

const outdated = validateTradingConsent(consent({ termsVersion: "2026-01-01.0" }), NOW);
assert.equal(outdated.accepted, false);
assertDenied(outdated.reasons, CONSENT_REASON.TERMS_OUTDATED);

const noLoss = validateTradingConsent(consent({ lossAcknowledgedAt: null }), NOW);
assert.equal(noLoss.accepted, false);
assertDenied(noLoss.reasons, CONSENT_REASON.LOSS_ACKNOWLEDGEMENT_MISSING);

const expired = validateTradingConsent(consent({ expiresAt: "2026-12-18T11:59:00.000Z" }), NOW);
assertDenied(expired.reasons, CONSENT_REASON.CONSENT_EXPIRED);

const revoked = validateTradingConsent(consent({ revokedAt: "2026-12-18T11:30:00.000Z" }), NOW);
assertDenied(revoked.reasons, CONSENT_REASON.CONSENT_REVOKED);

const anonymous = validateTradingConsent(consent({ subjectKind: "user", subjectId: "anonymous" }), NOW);
assertDenied(anonymous.reasons, CONSENT_REASON.IDENTITY_MISSING);

const accepted = validateTradingConsent(consent(), NOW);
assert.equal(accepted.accepted, true);
assert.deepEqual(accepted.reasons, []);

const userAccepted = validateTradingConsent(
  consent({ subjectKind: "user", subjectId: "user_9f3c" }),
  NOW,
);
assert.equal(userAccepted.accepted, true);

const open = paper();
assert.equal(open.allowed, true);
assert.equal(open.liveExecution, false);
assert.deepEqual(open.reasons, []);

const tooBig = paper({ orderNotionalUsd: "100.01" });
assert.equal(tooBig.allowed, false);
assertDenied(tooBig.reasons, PAPER_REASON.ORDER_SIZE_EXCEEDED);

const exposed = paper({ account: account({ openPositionUsd: "200" }), orderNotionalUsd: "60" });
assert.equal(exposed.allowed, false);
assertDenied(exposed.reasons, PAPER_REASON.EXPOSURE_EXCEEDED);

const dailyLoss = paper({ account: account({ realizedLossTodayUsd: "50" }) });
assert.equal(dailyLoss.allowed, false);
assertDenied(dailyLoss.reasons, PAPER_REASON.DAILY_LOSS_LIMIT);

const broke = paper({ account: account({ balanceUsd: "10" }), orderNotionalUsd: "25" });
assertDenied(broke.reasons, PAPER_REASON.INSUFFICIENT_SIMULATED_BALANCE);

const paused = paper({ controls: controls({ paused: true }) });
assertDenied(paused.reasons, PAPER_REASON.EMERGENCY_PAUSE);

const killed = paper({ controls: controls({ killed: true }) });
assertDenied(killed.reasons, PAPER_REASON.KILL_SWITCH);

const staleQuote = paper({ quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 60_000), valid: true } });
assertDenied(staleQuote.reasons, PAPER_REASON.STALE_OR_INVALID_MARKET);

const invalidQuote = paper({ quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: false } });
assertDenied(invalidQuote.reasons, PAPER_REASON.STALE_OR_INVALID_MARKET);

const unconfiguredSimulation = paper({ config: null });
assert.equal(unconfiguredSimulation.allowed, false);
assert.equal(unconfiguredSimulation.liveExecution, false);
assertDenied(unconfiguredSimulation.reasons, PAPER_REASON.SIMULATION_UNCONFIGURED);

const liveAttempt = paper({ live: true });
assert.equal(liveAttempt.allowed, false);
assert.equal(liveAttempt.liveExecution, false);
assertDenied(liveAttempt.reasons, PAPER_REASON.LIVE_EXECUTION_FORBIDDEN);

assert.throws(() => refuseLiveTransaction({ bypass: true, sign: true, to: WALLET, value: "1" }), LiveTradingDisabledError);
assert.throws(() => refuseLiveTransaction(), (error: unknown) => {
  assert.ok(error instanceof LiveTradingDisabledError);
  assert.equal(error.code, "LIVE_TRADING_DISABLED");
  return true;
});

const checkboxBypass = authorizedSimulation({
  consent: null,
  clientCheckbox: { termsChecked: true, lossChecked: true },
});
assert.equal(checkboxBypass.authorized, false);
assert.equal(checkboxBypass.liveAuthorized, false);
assertDenied(checkboxBypass.reasons, CONSENT_REASON.CLIENT_CHECKBOX_NOT_AUTHORIZATION);
assertDenied(checkboxBypass.reasons, CONSENT_REASON.CONSENT_MISSING);

const flagBypass = authorizedSimulation({
  bypass: true,
});
assert.equal(flagBypass.authorized, false);
assert.equal(flagBypass.liveAuthorized, false);
assertDenied(flagBypass.reasons, AUTHORIZATION_REASON.AUTHORIZATION_BYPASS_REJECTED);

const liveAuthorization = authorizedSimulation({
  mode: "live",
  bypass: true,
});
assert.equal(liveAuthorization.authorized, false);
assert.equal(liveAuthorization.liveAuthorized, false);
assertDenied(liveAuthorization.reasons, AUTHORIZATION_REASON.LIVE_TRADING_DISABLED);
assertDenied(liveAuthorization.reasons, AUTHORIZATION_REASON.AUTHORIZATION_BYPASS_REJECTED);

const simulated = authorizedSimulation();
assert.equal(simulated.authorized, true);
assert.equal(simulated.liveAuthorized, false);
assert.deepEqual(simulated.reasons, []);

const defaultDeny = authorizeTrading({
  mode: "simulation",
  eligibility: eligibility({ thresholds: null, liquidity: null, registry: [] }),
  consent: null,
  subject: { subjectKind: "wallet", subjectId: WALLET },
});
assert.equal(defaultDeny.authorized, false);
assert.equal(defaultDeny.liveAuthorized, false);
assertDenied(defaultDeny.reasons, EMERGENCY_REASON.EMERGENCY_CONTROLS_MISSING);
assertDenied(defaultDeny.reasons, AUTHORIZATION_REASON.SIMULATION_CONTEXT_MISSING);

const missingFreshness = authorizedSimulation({ freshness: null, marketData: null });
assert.equal(missingFreshness.authorized, false);
assertDenied(missingFreshness.reasons, FRESHNESS_REASON.FRESHNESS_UNCONFIGURED);
assertDenied(missingFreshness.reasons, FRESHNESS_REASON.MARKET_DATA_MISSING);

const staleMarketData = evaluateMarketDataFreshness({
  marketId: MARKET_ID,
  snapshot: { ...FIXTURE_MARKET_DATA, observedAt: new Date(NOW.getTime() - 120_000) },
  config: FIXTURE_FRESHNESS,
  now: NOW,
});
assert.equal(staleMarketData.fresh, false);
assertDenied(staleMarketData.reasons, FRESHNESS_REASON.MARKET_DATA_STALE);

const untrustedMarketData = evaluateMarketDataFreshness({
  marketId: MARKET_ID,
  snapshot: { ...FIXTURE_MARKET_DATA, source: "indexer" },
  config: FIXTURE_FRESHNESS,
  now: NOW,
});
assertDenied(untrustedMarketData.reasons, FRESHNESS_REASON.MARKET_DATA_SOURCE_UNTRUSTED);

const missingSlippage = authorizedSimulation({ slippage: null, slippageConfig: null });
assert.equal(missingSlippage.authorized, false);
assertDenied(missingSlippage.reasons, SLIPPAGE_REASON.SLIPPAGE_UNCONFIGURED);

const wideSlippage = evaluateSlippageAndImpact({
  config: FIXTURE_SLIPPAGE,
  quote: { ...FIXTURE_QUOTE, requestedSlippageBps: 300, minOut: "970000" },
});
assert.equal(wideSlippage.allowed, false);
assertDenied(wideSlippage.reasons, SLIPPAGE_REASON.SLIPPAGE_EXCEEDED);

const highImpact = evaluateSlippageAndImpact({
  config: FIXTURE_SLIPPAGE,
  quote: { ...FIXTURE_QUOTE, executionPrice: "1.03" },
});
assert.equal(highImpact.allowed, false);
assertDenied(highImpact.reasons, SLIPPAGE_REASON.PRICE_IMPACT_EXCEEDED);

const truncatedImpact = evaluateSlippageAndImpact({
  config: FIXTURE_SLIPPAGE,
  quote: { ...FIXTURE_QUOTE, executionPrice: "1.01509" },
});
assert.equal(truncatedImpact.allowed, false);
assertDenied(truncatedImpact.reasons, SLIPPAGE_REASON.PRICE_IMPACT_EXCEEDED);

const unknownImpact = evaluateSlippageAndImpact({
  config: FIXTURE_SLIPPAGE,
  quote: { ...FIXTURE_QUOTE, referencePrice: null },
});
assertDenied(unknownImpact.reasons, SLIPPAGE_REASON.PRICE_IMPACT_UNKNOWN);

const disclosures = currentTradingDisclosures();
assert.equal(disclosures.current, true);
assert.equal(TRADING_LOSS_DISCLOSURE.title.includes("partial or total loss"), true);
assert.equal(disclosures.loss.acknowledgement.includes("total loss"), true);

const store = new PersistentConsentStore();
store.persist(consent());
const staleSnapshot = serializeConsentSnapshot(store);
const restored = loadConsentStore(staleSnapshot);
assert.equal(restored.validate("wallet", WALLET, NOW).accepted, true);
restored.persistRevocation("wallet", WALLET, "2026-12-18T11:30:00.000Z");
assert.equal(restored.validate("wallet", WALLET, NOW).accepted, false);
assertDenied(restored.validate("wallet", WALLET, NOW).reasons, CONSENT_REASON.CONSENT_REVOKED);
assert.throws(() => restored.restore(JSON.parse(staleSnapshot)));

const mismatchedConsent = authorizedSimulation({
  consent: consent({ subjectId: "0xdddddddddddddddddddddddddddddddddddddddd" }),
});
assert.equal(mismatchedConsent.authorized, false);
assertDenied(mismatchedConsent.reasons, "CONSENT_SUBJECT_MISMATCH");

const incompleteEmergency = authorizedSimulation({
  emergency: {} as ReturnType<typeof controls>,
});
assert.equal(incompleteEmergency.authorized, false);
assertDenied(incompleteEmergency.reasons, EMERGENCY_REASON.EMERGENCY_CONTROLS_MISSING);

const killedAuth = authorizedSimulation({ emergency: controls({ killed: true }) });
assert.equal(killedAuth.authorized, false);
assertDenied(killedAuth.reasons, EMERGENCY_REASON.KILL_SWITCH);

const pausedAuth = authorizedSimulation({ emergency: controls({ paused: true }) });
assert.equal(pausedAuth.authorized, false);
assertDenied(pausedAuth.reasons, EMERGENCY_REASON.EMERGENCY_PAUSE);

const paperFill = executePaperOrder({
  authorization: {
    mode: "simulation",
    eligibility: eligibility(),
    consent: consent(),
    subject: { subjectKind: "wallet", subjectId: WALLET },
    emergency: controls(),
    marketData: FIXTURE_MARKET_DATA,
    freshness: FIXTURE_FRESHNESS,
    slippage: FIXTURE_QUOTE,
    slippageConfig: FIXTURE_SLIPPAGE,
    paper: {
      config: TEST_SIMULATION,
      account: account(),
      controls: controls(),
      quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
      orderNotionalUsd: "25",
    },
  },
  fillPriceUsd: FIXTURE_PAPER_PRICE_USD,
});
assert.equal(paperFill.filled, true);
assert.equal(paperFill.liveExecution, false);
assert.equal(paperFill.account?.balanceUsd, "975");
assert.equal(paperFill.account?.openPositionUsd, "25");

const mismatchedFill = executePaperOrder({
  authorization: {
    mode: "simulation",
    eligibility: eligibility(),
    consent: consent(),
    subject: { subjectKind: "wallet", subjectId: WALLET },
    emergency: controls(),
    marketData: FIXTURE_MARKET_DATA,
    freshness: FIXTURE_FRESHNESS,
    slippage: FIXTURE_QUOTE,
    slippageConfig: FIXTURE_SLIPPAGE,
    paper: {
      config: TEST_SIMULATION,
      account: account(),
      controls: controls(),
      quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
      orderNotionalUsd: "25",
    },
  },
  fillPriceUsd: "999999",
});
assert.equal(mismatchedFill.filled, false);
assert.equal(mismatchedFill.liveExecution, false);

const livePaper = executePaperOrder({
  authorization: {
    mode: "live",
    eligibility: eligibility(),
    consent: consent(),
    subject: { subjectKind: "wallet", subjectId: WALLET },
    emergency: controls(),
    marketData: FIXTURE_MARKET_DATA,
    freshness: FIXTURE_FRESHNESS,
    slippage: FIXTURE_QUOTE,
    slippageConfig: FIXTURE_SLIPPAGE,
    paper: {
      config: TEST_SIMULATION,
      account: account(),
      controls: controls(),
      quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
      orderNotionalUsd: "25",
    },
  },
  fillPriceUsd: FIXTURE_PAPER_PRICE_USD,
});
assert.equal(livePaper.filled, false);
assert.equal(livePaper.liveExecution, false);

assert.equal(AUTOPILOT_ENABLED, false);
const autopilotLive = evaluateAutopilotIntent({
  requestedMode: "live",
  activate: true,
  authorization: {
    mode: "live",
    eligibility: eligibility(),
    consent: consent(),
    subject: { subjectKind: "wallet", subjectId: WALLET },
    emergency: controls(),
    marketData: FIXTURE_MARKET_DATA,
    freshness: FIXTURE_FRESHNESS,
    slippage: FIXTURE_QUOTE,
    slippageConfig: FIXTURE_SLIPPAGE,
    paper: {
      config: TEST_SIMULATION,
      account: account(),
      controls: controls(),
      quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
      orderNotionalUsd: "25",
    },
  },
});
assert.equal(autopilotLive.autopilotEnabled, false);
assert.equal(autopilotLive.liveExecution, false);
assert.equal(autopilotLive.paperPlanAllowed, false);
assert.equal(autopilotLive.authorization.liveAuthorized, false);

const autopilotPaper = evaluateAutopilotIntent({
  requestedMode: "paper",
  authorization: {
    mode: "simulation",
    eligibility: eligibility(),
    consent: consent(),
    subject: { subjectKind: "wallet", subjectId: WALLET },
    emergency: controls(),
    marketData: FIXTURE_MARKET_DATA,
    freshness: FIXTURE_FRESHNESS,
    slippage: FIXTURE_QUOTE,
    slippageConfig: FIXTURE_SLIPPAGE,
    paper: {
      config: TEST_SIMULATION,
      account: account(),
      controls: controls(),
      quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
      orderNotionalUsd: "25",
    },
  },
});
assert.equal(autopilotPaper.autopilotEnabled, false);
assert.equal(autopilotPaper.liveExecution, false);
assert.equal(autopilotPaper.paperPlanAllowed, true);

const memory = new Map<string, string>();
const storage = {
  getItem(key: string) {
    return memory.get(key) ?? null;
  },
  setItem(key: string, value: string) {
    memory.set(key, value);
  },
};
assert.throws(() =>
  recordClientTradingConsent({
    storage,
    subjectKind: "wallet",
    subjectId: WALLET,
    termsAccepted: true,
    lossAcknowledged: false,
    now: NOW,
  }),
);
recordClientTradingConsent({
  storage,
  subjectKind: "wallet",
  subjectId: WALLET,
  termsAccepted: true,
  lossAcknowledged: true,
  now: NOW,
});
assert.equal(readClientConsentStore(storage).validate("wallet", WALLET, NOW).accepted, true);
assert.equal(consentFromCheckbox({ termsChecked: true, lossChecked: true }), null);

assert.equal(identificationGrantsEligibility(TESTNET_V3_MARKET_ID), false);
assert.equal(IDENTIFIED_TESTNET_V3_MARKET.explicitlyEligible, false);
assert.equal(IDENTIFIED_TESTNET_V3_MARKET.established, false);
const identifiedRegistry = identifiedTestnetEligibilityRegistry();
assert.equal(identifiedRegistry.every((market) => market.explicitlyEligible === false && market.established === false), true);
const observation = recordedTestnetV3LiquidityObservation(NOW);
assert.equal(observation.liquidityUsd, null);
assert.equal(observation.eligibility, "not granted");
const identifiedEligibility = evaluateTradingEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  registry: identifiedRegistry,
  liquidity: observationToLiquidityVerification(observation),
  thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
  now: NOW,
});
assert.equal(identifiedEligibility.eligible, false);
assertDenied(identifiedEligibility.reasons, ELIGIBILITY_REASON.MARKET_NOT_ELIGIBLE);
assertDenied(identifiedEligibility.reasons, ELIGIBILITY_REASON.THRESHOLDS_UNCONFIGURED);
assertDenied(identifiedEligibility.reasons, ELIGIBILITY_REASON.LIQUIDITY_UNKNOWN);

const observationWithoutUsd = evaluateTradingEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  registry: [{ ...IDENTIFIED_TESTNET_V3_MARKET, explicitlyEligible: true, established: true }],
  liquidity: observationToLiquidityVerification(observation),
  thresholds: TEST_THRESHOLDS,
  now: NOW,
});
assert.equal(observationWithoutUsd.eligible, false);
assertDenied(observationWithoutUsd.reasons, ELIGIBILITY_REASON.LIQUIDITY_UNKNOWN);
assert.equal(IDENTIFIED_TESTNET_V3_MARKET.explicitlyEligible, false);

assert.equal(committedTestnetOraclesAreMocks(), true);
assert.equal(identifiedV3TokensMatchPairFiQuoteAssets(), false);
assert.equal(mockOracleGrantsIndependentUsdLiquidity(), false);
assert.equal(mockOraclePriceToLiquidityUsd("3200"), null);
const mockOracleEligibility = evaluateTradingEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  registry: identifiedRegistry,
  liquidity: {
    marketId: TESTNET_V3_MARKET_ID,
    liquidityUsd: mockOraclePriceToLiquidityUsd("3200"),
    verifiedAt: NOW,
    source: "test-mock-oracle",
    independent: false,
  },
  thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
  now: NOW,
});
assert.equal(mockOracleEligibility.eligible, false);
assertDenied(mockOracleEligibility.reasons, ELIGIBILITY_REASON.LIQUIDITY_UNVERIFIED);
assertDenied(mockOracleEligibility.reasons, ELIGIBILITY_REASON.LIQUIDITY_UNKNOWN);

for (const market of IDENTIFIED_PAIRFI_46630_MARKETS) {
  const pairfiEligibility = evaluateTradingEligibility({
    chainId: 46630,
    venueId: "pairfi-native",
    marketId: identifiedPairFiMarketId(market.bondingCurve),
    registry: identifiedRegistry,
    liquidity: null,
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  });
  assert.equal(pairfiEligibility.eligible, false);
  assertDenied(pairfiEligibility.reasons, ELIGIBILITY_REASON.MARKET_NOT_ELIGIBLE);
}

assert.equal(walletAuthenticationAuthorizesTrading({ authenticated: true, connected: true, address: WALLET }), false);

const agentLive = evaluateOfflineTradingAgent({
  requestedMode: "live",
  activate: true,
  authorization: {
    mode: "live",
    eligibility: eligibility(),
    consent: consent(),
    subject: { subjectKind: "wallet", subjectId: WALLET },
    emergency: controls(),
    marketData: FIXTURE_MARKET_DATA,
    freshness: FIXTURE_FRESHNESS,
    slippage: FIXTURE_QUOTE,
    slippageConfig: FIXTURE_SLIPPAGE,
    paper: {
      config: TEST_SIMULATION,
      account: account(),
      controls: controls(),
      quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
      orderNotionalUsd: "25",
    },
  },
});
assert.equal(agentLive.authority.canExecute, false);
assert.equal(agentLive.authority.canPrepareTransaction, false);
assert.equal(agentLive.authority.canSign, false);
assert.equal(agentLive.liveExecution, false);
assert.equal(agentLive.unsignedPlanPrepared, false);
assert.equal(agentLive.paperPlanAllowed, false);

const agentBypass = evaluateOfflineTradingAgent({
  requestedMode: "paper",
  bypassManualSafety: true,
  authorization: {
    mode: "simulation",
    eligibility: eligibility(),
    consent: consent(),
    subject: { subjectKind: "wallet", subjectId: WALLET },
    emergency: controls(),
    marketData: FIXTURE_MARKET_DATA,
    freshness: FIXTURE_FRESHNESS,
    slippage: FIXTURE_QUOTE,
    slippageConfig: FIXTURE_SLIPPAGE,
    paper: {
      config: TEST_SIMULATION,
      account: account(),
      controls: controls(),
      quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
      orderNotionalUsd: "25",
    },
  },
});
assert.equal(agentBypass.paperPlanAllowed, false);
assert.equal(agentBypass.liveExecution, false);

const agentPaper = evaluateOfflineTradingAgent({
  requestedMode: "paper",
  authorization: {
    mode: "simulation",
    eligibility: eligibility(),
    consent: consent(),
    subject: { subjectKind: "wallet", subjectId: WALLET },
    emergency: controls(),
    marketData: FIXTURE_MARKET_DATA,
    freshness: FIXTURE_FRESHNESS,
    slippage: FIXTURE_QUOTE,
    slippageConfig: FIXTURE_SLIPPAGE,
    paper: {
      config: TEST_SIMULATION,
      account: account(),
      controls: controls(),
      quote: { marketId: MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
      orderNotionalUsd: "25",
    },
  },
});
assert.equal(agentPaper.paperPlanAllowed, true);
assert.equal(agentPaper.unsignedPlanPrepared, false);
assert.equal(agentPaper.authority.canBypassManualSafety, false);

const engineeringProof: ExecutableLiquidityProof = {
  marketId: TESTNET_V3_MARKET_ID,
  pool: "0x5964D6621389BfB443E16A26908117F58fbcfcA7",
  inRangeLiquidity: "3993777168442891",
  quoteAmountIn: TESTNET_MAX_SWAP_WETH_WEI.toString(),
  quoteAmountOut: "199652",
  initializedTicksCrossed: 0,
  balancesOnly: false,
  verifiedAt: new Date(NOW.getTime() - 5_000),
  source: "offline-testnet-executable-liquidity-fixture",
  independent: true,
  liquidityUsd: null,
};
const engineeringInput = {
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  pool: "0x5964D6621389BfB443E16A26908117F58fbcfcA7",
  router: "0xf4edb91d541dd1bde41cebbe72bf2d44492adca4",
  tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
  tokenOut: "0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1",
  fee: 500,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  registry: testnetEngineeringEligibilityRegistry(),
  proof: engineeringProof,
  now: NOW,
};
assert.equal(TESTNET_ENGINEERING_V3_MARKET.established, false);
assert.equal(TESTNET_ENGINEERING_V3_MARKET.productionEligible, false);
assert.equal(TESTNET_ENGINEERING_V3_MARKET.testnetEngineeringEligible, true);
assert.equal(productionEligibilityFromTestnetEngineering(), false);
assert.equal(balancesGrantExecutableLiquidity(), false);
const engineeringEligible = evaluateTestnetEngineeringEligibility(engineeringInput);
assert.equal(engineeringEligible.eligible, true);
assert.equal(engineeringEligible.productionEligible, false);
assert.equal(engineeringEligible.established, false);

const balancesOnly = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  proof: { ...engineeringProof, balancesOnly: true, source: "pool-token-balances", independent: false },
});
assert.equal(balancesOnly.eligible, false);
assertDenied(balancesOnly.reasons, "BALANCES_NOT_EXECUTABLE_LIQUIDITY");

const fabricatedUsd = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  proof: { ...engineeringProof, liquidityUsd: "5000" },
});
assert.equal(fabricatedUsd.eligible, false);
assertDenied(fabricatedUsd.reasons, "FABRICATED_USD_LIQUIDITY");

const mockOracleProof = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  proof: { ...engineeringProof, source: "test-mock-oracle", independent: false },
});
assert.equal(mockOracleProof.eligible, false);
assertDenied(mockOracleProof.reasons, "MOCK_ORACLE_NOT_INDEPENDENT");

const oversized = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI * 2n,
  proof: { ...engineeringProof, quoteAmountIn: (TESTNET_MAX_SWAP_WETH_WEI * 2n).toString() },
});
assert.equal(oversized.eligible, false);
assertDenied(oversized.reasons, "SWAP_AMOUNT_EXCEEDED");

const staleExecutableProof = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  proof: { ...engineeringProof, verifiedAt: new Date(NOW.getTime() - 45_000) },
});
assert.equal(staleExecutableProof.eligible, false);
assertDenied(staleExecutableProof.reasons, "EXECUTABLE_QUOTE_STALE");

const mainnetEngineering = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  chainId: 4663,
});
assert.equal(mainnetEngineering.eligible, false);
assertDenied(mainnetEngineering.reasons, "TESTNET_ENGINEERING_ON_MAINNET");

const pairfiLeak = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  tokenIn: "0x7943e237c7F95DA44E0301572D358911207852Fa",
});
assert.equal(pairfiLeak.eligible, false);
assertDenied(pairfiLeak.reasons, "PAIRFI_MOCK_ISOLATION");

const productionStillDenied = evaluateTradingEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  registry: identifiedTestnetEligibilityRegistry(),
  liquidity: observationToLiquidityVerification(observation),
  thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
  now: NOW,
});
assert.equal(productionStillDenied.eligible, false);

const engineeringAuth = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: engineeringInput,
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
    nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 5_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: 30_000 },
  slippage: {
    quotedOut: "199652",
    minOut: "197655",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
});
assert.equal(engineeringAuth.authorized, true);
assert.equal(engineeringAuth.liveAuthorized, false);

const mismatchedDedicatedWallet = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: engineeringInput,
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: "0xdddddddddddddddddddddddddddddddddddddddd",
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
    nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 5_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: 30_000 },
  slippage: {
    quotedOut: "199652",
    minOut: "197655",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
});
assert.equal(mismatchedDedicatedWallet.authorized, false);
assertDenied(mismatchedDedicatedWallet.reasons, "DEDICATED_WALLET_MISMATCH");

const engineeringOnMainnetAuth = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: eligibility(),
  testnetEngineering: { ...engineeringInput, chainId: 4663 },
  testnetRisk: {
    chainId: 4663,
    walletChainId: 4663,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
    nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: FIXTURE_MARKET_DATA,
  freshness: FIXTURE_FRESHNESS,
  slippage: FIXTURE_QUOTE,
});
assert.equal(engineeringOnMainnetAuth.authorized, false);
assertDenied(engineeringOnMainnetAuth.reasons, "TESTNET_ENGINEERING_ON_MAINNET");

const unlimited = evaluateTestnetEngineeringRisk({
  chainId: 46630,
  walletChainId: 46630,
  dedicatedWallet: WALLET,
  tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  approvalAmount: 2n ** 256n - 1n,
  slippageBps: 100,
  deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
  nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
});
assert.equal(unlimited.allowed, false);
assertDenied(unlimited.reasons, TESTNET_RISK_REASON.UNLIMITED_APPROVAL_FORBIDDEN);

const missingWallet = evaluateTestnetEngineeringRisk({
  chainId: 46630,
  walletChainId: 46630,
  dedicatedWallet: null,
  tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
  slippageBps: 100,
  deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
  nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
});
assert.equal(missingWallet.allowed, false);
assertDenied(missingWallet.reasons, TESTNET_RISK_REASON.DEDICATED_WALLET_MISSING);

assert.notEqual(TESTNET_FIXTURE_MARKET_ID, TESTNET_V3_MARKET_ID);
assert.equal(TESTNET_FIXTURE_MARKET.marketId, TESTNET_FIXTURE_MARKET_ID);
assert.equal(TESTNET_FIXTURE_LIQUIDITY.marketId, TESTNET_FIXTURE_MARKET_ID);
const fabricatedRealPoolFixture = evaluateTradingEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  registry: [{ ...TESTNET_FIXTURE_MARKET, marketId: TESTNET_V3_MARKET_ID }],
  liquidity: { ...TESTNET_FIXTURE_LIQUIDITY, marketId: TESTNET_V3_MARKET_ID },
  thresholds: TEST_THRESHOLDS,
  now: NOW,
});
assert.equal(fabricatedRealPoolFixture.eligible, false);
assertDenied(fabricatedRealPoolFixture.reasons, ELIGIBILITY_REASON.ALLOWLISTED_V3_REQUIRES_ENGINEERING_POLICY);
assertDenied(fabricatedRealPoolFixture.reasons, ELIGIBILITY_REASON.MARKET_NOT_ELIGIBLE);

assert.equal(testnetWethInputRequired("0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e"), true);
assert.equal(testnetWethInputRequired("0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1"), false);
assert.equal(testnetSwapAmountAllowed(TESTNET_MAX_SWAP_WETH_WEI, "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e"), true);
assert.equal(testnetSwapAmountAllowed(TESTNET_MAX_SWAP_WETH_WEI, "0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1"), false);
const tusdgSell = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  tokenIn: "0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1",
  tokenOut: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
});
assert.equal(tusdgSell.eligible, false);
assertDenied(tusdgSell.reasons, "FIRST_SWAP_WETH_REQUIRED");
const tusdgSellRisk = evaluateTestnetEngineeringRisk({
  chainId: 46630,
  walletChainId: 46630,
  dedicatedWallet: WALLET,
  tokenIn: "0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1",
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
  slippageBps: 100,
  deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
  nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
});
assert.equal(tusdgSellRisk.allowed, false);
assertDenied(tusdgSellRisk.reasons, TESTNET_RISK_REASON.FIRST_SWAP_WETH_REQUIRED);

assert.equal(
  addressesMatchAllowlist({
    chainId: 46630,
    pool: "0x5964D6621389BfB443E16A26908117F58fbcfcA7",
    router: "0xf4edb91d541dd1bde41cebbe72bf2d44492adca4",
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    tokenOut: "0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1",
    fee: 500,
  }),
  true,
);
assert.equal(addressesMatchAllowlist({ chainId: 46630 }), false);
assert.equal(
  addressesMatchAllowlist({
    chainId: 46630,
    pool: "",
    router: "0xf4edb91d541dd1bde41cebbe72bf2d44492adca4",
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    tokenOut: "0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1",
    fee: 500,
  }),
  false,
);
assert.equal(
  addressesMatchAllowlist({
    chainId: 46630,
    pool: "0x5964D6621389BfB443E16A26908117F58fbcfcA7",
    router: "",
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    tokenOut: "0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1",
    fee: 500,
  }),
  false,
);
assert.equal(
  addressesMatchAllowlist({
    chainId: 46630,
    pool: "0x5964D6621389BfB443E16A26908117F58fbcfcA7",
    router: "0xf4edb91d541dd1bde41cebbe72bf2d44492adca4",
    fee: 500,
  }),
  false,
);
const emptyAllowlist = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  pool: "",
  router: "",
  tokenIn: "",
  tokenOut: "",
});
assert.equal(emptyAllowlist.eligible, false);
assertDenied(emptyAllowlist.reasons, "ALLOWLIST_MISMATCH");

const mismatchedExecutableQuote = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: engineeringInput,
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
    nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 5_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: 30_000 },
  slippage: {
    quotedOut: "200000",
    minOut: "198000",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
});
assert.equal(mismatchedExecutableQuote.authorized, false);
assertDenied(mismatchedExecutableQuote.reasons, "EXECUTABLE_QUOTE_MISMATCH");

const widenedFreshness = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: engineeringInput,
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
    nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 5_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: TESTNET_QUOTE_MAX_AGE_MS * 4 },
  slippage: {
    quotedOut: "199652",
    minOut: "197655",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
});
assert.equal(widenedFreshness.authorized, false);
assertDenied(widenedFreshness.reasons, "ENGINEERING_FRESHNESS_WIDENED");

const widenedSlippage = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: engineeringInput,
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
    nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 5_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: 30_000 },
  slippage: {
    quotedOut: "199652",
    minOut: "197655",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
  slippageConfig: { maxSlippageBps: 500, maxPriceImpactBps: 500 },
});
assert.equal(widenedSlippage.authorized, false);
assertDenied(widenedSlippage.reasons, "ENGINEERING_SLIPPAGE_WIDENED");

const staleEngineeringQuote = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: engineeringInput,
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
    nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 45_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: 30_000 },
  slippage: {
    quotedOut: "199652",
    minOut: "197655",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
});
assert.equal(staleEngineeringQuote.authorized, false);
assertDenied(staleEngineeringQuote.reasons, FRESHNESS_REASON.MARKET_DATA_STALE);

const staleExecutableProofAuth = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: {
    ...engineeringInput,
    proof: { ...engineeringProof, verifiedAt: new Date(NOW.getTime() - 45_000) },
  },
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
    nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 5_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: 30_000 },
  slippage: {
    quotedOut: "199652",
    minOut: "197655",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
});
assert.equal(staleExecutableProofAuth.authorized, false);
assertDenied(staleExecutableProofAuth.reasons, "EXECUTABLE_QUOTE_STALE");

const backdatedEngineeringClock = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: {
    ...engineeringInput,
    now: new Date(NOW.getTime() - 40_000),
    proof: { ...engineeringProof, verifiedAt: new Date(NOW.getTime() - 45_000) },
  },
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
    nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 5_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: 30_000 },
  slippage: {
    quotedOut: "199652",
    minOut: "197655",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
});
assert.equal(backdatedEngineeringClock.authorized, false);
assertDenied(backdatedEngineeringClock.reasons, "ENGINEERING_CLOCK_MISMATCH");
assertDenied(backdatedEngineeringClock.reasons, "EXECUTABLE_QUOTE_STALE");

const oversizedApproval = evaluateTestnetEngineeringRisk({
  chainId: 46630,
  walletChainId: 46630,
  dedicatedWallet: WALLET,
  tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  approvalAmount: TESTNET_MAX_SWAP_WETH_WEI * 2n,
  slippageBps: 100,
  deadline: BigInt(Math.floor(NOW.getTime() / 1000) + 120),
  nowSeconds: BigInt(Math.floor(NOW.getTime() / 1000)),
});
assert.equal(oversizedApproval.allowed, false);
assertDenied(oversizedApproval.reasons, TESTNET_RISK_REASON.APPROVAL_AMOUNT_MISMATCH);

const storedProofVerifiedAt = "2026-12-18T11:59:55.000Z";
const loadedStoredProof = engineeringProofFromStoredVerification({
  ...engineeringProof,
  verifiedAt: storedProofVerifiedAt,
});
assert.equal(loadedStoredProof.verifiedAt?.toISOString(), storedProofVerifiedAt);
assertEngineeringProofVerifiedAtNotRestamped(storedProofVerifiedAt, loadedStoredProof.verifiedAt);
assert.throws(
  () => assertEngineeringProofVerifiedAtNotRestamped(storedProofVerifiedAt, NOW),
  /must not be restamped/,
);
const staleStoredProof = engineeringProofFromStoredVerification({
  ...engineeringProof,
  verifiedAt: new Date(NOW.getTime() - 45_000).toISOString(),
});
assert.throws(() => requireFreshStoredEngineeringProof(staleStoredProof, NOW), /older than 30 seconds/);
assert.equal(requireFreshStoredEngineeringProof(loadedStoredProof, NOW).verifiedAt?.toISOString(), storedProofVerifiedAt);
const restampedStaleProof = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  proof: { ...staleStoredProof, verifiedAt: NOW },
});
assert.equal(restampedStaleProof.eligible, true);
const unstampedStaleProof = evaluateTestnetEngineeringEligibility({
  ...engineeringInput,
  proof: staleStoredProof,
});
assert.equal(unstampedStaleProof.eligible, false);
assertDenied(unstampedStaleProof.reasons, "EXECUTABLE_QUOTE_STALE");

const prepareUnsignedSource = readFileSync("scripts/prepare-unsigned-testnet-swap.ts", "utf8");
assert.equal(prepareUnsignedSource.includes("verifiedAt: now"), false);
assert.equal(prepareUnsignedSource.includes("{ ...proof, verifiedAt: now }"), false);
assert.equal(prepareUnsignedSource.includes("requireFreshStoredEngineeringProof"), true);
assert.equal(prepareUnsignedSource.includes("assertEngineeringProofVerifiedAtNotRestamped"), true);
assert.equal(prepareUnsignedSource.includes("engineeringProofFromStoredVerification"), true);

const eligibilityNowSeconds = testnetRiskClockSeconds(NOW);
const expiredDeadline = eligibilityNowSeconds - 10n;
const backdatedRiskClock = eligibilityNowSeconds - 30n;
assert.equal(expiredDeadline > backdatedRiskClock, true);
assert.equal(expiredDeadline <= eligibilityNowSeconds, true);

const backdatedRiskClockAuth = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: engineeringInput,
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: expiredDeadline,
    nowSeconds: backdatedRiskClock,
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 5_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: 30_000 },
  slippage: {
    quotedOut: "199652",
    minOut: "197655",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
});
assert.equal(backdatedRiskClockAuth.authorized, false);
assertDenied(backdatedRiskClockAuth.reasons, "ENGINEERING_RISK_CLOCK_MISMATCH");
assertDenied(backdatedRiskClockAuth.reasons, TESTNET_RISK_REASON.RISK_CLOCK_MISMATCH);
assertDenied(backdatedRiskClockAuth.reasons, TESTNET_RISK_REASON.DEADLINE_INVALID);

const expiredDeadlineAuth = authorizeTrading({
  mode: "simulation",
  eligibilityPolicy: "testnet-engineering",
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(observation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: NOW,
  },
  testnetEngineering: engineeringInput,
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: expiredDeadline,
    nowSeconds: eligibilityNowSeconds,
  },
  consent: consent(),
  subject: { subjectKind: "wallet", subjectId: WALLET },
  emergency: controls(),
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(NOW.getTime() - 5_000),
    valid: true,
    source: "verified-testnet-quote",
  },
  freshness: { maxAgeMs: 30_000 },
  slippage: {
    quotedOut: "199652",
    minOut: "197655",
    requestedSlippageBps: 100,
    referencePrice: "1996",
    executionPrice: "1996.52",
  },
});
assert.equal(expiredDeadlineAuth.authorized, false);
assertDenied(expiredDeadlineAuth.reasons, TESTNET_RISK_REASON.DEADLINE_INVALID);

const boundRiskClock = evaluateTestnetEngineeringRisk(
  {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: "0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e",
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: expiredDeadline,
    nowSeconds: backdatedRiskClock,
  },
  eligibilityNowSeconds,
);
assert.equal(boundRiskClock.allowed, false);
assertDenied(boundRiskClock.reasons, TESTNET_RISK_REASON.RISK_CLOCK_MISMATCH);
assertDenied(boundRiskClock.reasons, TESTNET_RISK_REASON.DEADLINE_INVALID);

console.log("trading safety offline checks passed");
