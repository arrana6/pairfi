export {
  TRADING_AGENT_AUTHORITY,
  evaluateOfflineTradingAgent,
  type OfflineTradingAgentDecision,
  type OfflineTradingAgentIntent,
} from "./agent";
export {
  AUTOPILOT_ENABLED,
  AUTOPILOT_REASON,
  evaluateAutopilotIntent,
  type AutopilotDecision,
  type AutopilotIntent,
} from "./autopilot";
export {
  AUTHORIZATION_REASON,
  authorizeTrading,
  type TradingAuthorizationDecision,
  type TradingAuthorizationInput,
} from "./authorize";
export {
  CONSENT_REASON,
  TRADING_TERMS,
  TRADING_TERMS_VERSION,
  ConsentLedger,
  consentFromCheckbox,
  identityIsAuthenticated,
  validateTradingConsent,
  type ClientConsentCheckbox,
  type ConsentDecision,
  type TradingConsentRecord,
} from "./consent";
export {
  loadConsentStore,
  parseConsentSnapshot,
  serializeConsentSnapshot,
  PersistentConsentStore,
  type ConsentSnapshot,
} from "./consent-store";
export {
  TRADING_CONSENT_STORAGE_KEY,
  readClientConsentStore,
  recordClientTradingConsent,
  writeClientConsentStore,
  type ConsentStorage,
} from "./consent-client";
export {
  TRADING_DISCLOSURES,
  TRADING_LOSS_DISCLOSURE,
  currentTradingDisclosures,
} from "./disclosures";
export {
  ELIGIBILITY_REASON,
  TRADING_CHAIN_ID,
  evaluateTradingEligibility,
  supportedTradingVenueIds,
  type EligibilityDecision,
  type ExplicitMarketEligibility,
  type LiquidityThresholdConfig,
  type LiquidityVerification,
  type TradingEligibilityInput,
} from "./eligibility";
export {
  EMERGENCY_REASON,
  emergencyControlsReady,
  evaluateEmergencyStop,
  type EmergencyControls,
  type EmergencyDecision,
} from "./emergency";
export {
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
  FIXTURE_UNKNOWN_MARKET_ID,
  FIXTURE_WALLET,
  OFFLINE_FIXTURE_LABEL,
  TESTNET_FIXTURE_LIQUIDITY,
  TESTNET_FIXTURE_LIQUIDITY_SOURCE,
  TESTNET_FIXTURE_MARKET,
  TESTNET_FIXTURE_MARKET_DATA,
  TESTNET_FIXTURE_MARKET_DATA_SOURCE,
  TESTNET_FIXTURE_MARKET_ID,
} from "./fixtures";
export {
  FRESHNESS_REASON,
  evaluateMarketDataFreshness,
  freshnessConfigReady,
  type FreshnessDecision,
  type MarketDataFreshnessConfig,
  type MarketDataSnapshot,
} from "./freshness";
export {
  INDEPENDENT_LIQUIDITY_SOURCE,
  fabricatedUsdLiquidity,
  observationToLiquidityVerification,
  recordedTestnetV3LiquidityObservation,
  type IndependentLiquidityObservation,
} from "./liquidity";
export {
  TESTNET_ASSET_REGISTRY,
  TESTNET_FEED_ORACLE_KIND,
  TESTNET_ORACLE_ADAPTER,
  TESTNET_ORACLE_KIND,
  TESTNET_PAIRFI_QUOTE_FEEDS,
  committedTestnetOraclesAreMocks,
  identifiedV3TokensMatchPairFiQuoteAssets,
  mockOracleGrantsIndependentUsdLiquidity,
  mockOraclePriceToLiquidityUsd,
} from "./oracles";
export {
  LIVE_TRADING_ENABLED,
  LiveTradingDisabledError,
  liveTradingStatus,
  refuseLiveTransaction,
} from "./live-gate";
export {
  IDENTIFIED_PAIRFI_46630_MARKETS,
  IDENTIFIED_TESTNET_V3_MARKET,
  TESTNET_V3_MARKET_ID,
  UNCONFIGURED_LIQUIDITY_THRESHOLDS,
  identificationGrantsEligibility,
  identifiedPairFiMarketId,
  identifiedTestnetEligibilityRegistry,
} from "./markets";
export {
  PAPER_ENGINE_REASON,
  executePaperOrder,
  type PaperEngineResult,
  type PaperFill,
} from "./paper-engine";
export {
  PAPER_REASON,
  evaluatePaperOrder,
  simulationConfigReady,
  type PaperOrderInput,
  type PaperRiskDecision,
  type SimulationAccount,
  type SimulationControls,
  type SimulationRiskConfig,
} from "./paper-risk";
export {
  authenticatedWalletSubject,
  consentRecordingRequiresWallet,
  walletAuthenticationAuthorizesTrading,
  type WalletAuthSnapshot,
} from "./wallet-auth";
export {
  SLIPPAGE_REASON,
  evaluateSlippageAndImpact,
  priceImpactBps,
  priceImpactExceeds,
  slippageConfigReady,
  type SlippageImpactConfig,
  type SlippageImpactDecision,
  type SlippageImpactQuote,
} from "./slippage-impact";
export {
  TESTNET_ENGINEERING_REASON,
  TESTNET_ENGINEERING_V3_MARKET,
  assertEngineeringProofVerifiedAtNotRestamped,
  balancesGrantExecutableLiquidity,
  engineeringProofFromStoredVerification,
  evaluateTestnetEngineeringEligibility,
  productionEligibilityFromTestnetEngineering,
  requireFreshStoredEngineeringProof,
  testnetEngineeringEligibilityRegistry,
  type ExecutableLiquidityProof,
  type StoredExecutableLiquidityProof,
  type TestnetEngineeringEligibilityDecision,
  type TestnetEngineeringEligibilityInput,
  type TestnetEngineeringMarket,
} from "./testnet-eligibility";
export {
  TESTNET_DEADLINE_SECONDS,
  TESTNET_ENGINEERING_POLICY,
  TESTNET_ENGINEERING_POLICY_ID,
  TESTNET_LIQUIDITY_MAX_AGE_MS,
  TESTNET_MAX_PRICE_IMPACT_BPS,
  TESTNET_MAX_SLIPPAGE_BPS,
  TESTNET_MAX_SWAP_WETH_WEI,
  TESTNET_QUOTE_MAX_AGE_MS,
  TESTNET_REFERENCE_QUOTE_WETH_WEI,
  UNLIMITED_ERC20_ALLOWANCE,
  addressesMatchAllowlist,
  isExactApprovalAmount,
  isUnlimitedApproval,
  testnetClockEquals,
  testnetDeadlineAllowed,
  testnetSwapAmountAllowed,
  testnetTimestampWithinAge,
  testnetWethInputRequired,
} from "./testnet-policy";
export {
  TESTNET_RISK_REASON,
  evaluateTestnetEngineeringRisk,
  testnetRiskClockSeconds,
  type TestnetEngineeringRiskDecision,
  type TestnetEngineeringRiskInput,
} from "./testnet-risk";
export { formatTokenAmount, tusdgPerWethPrice } from "./testnet-quote";
