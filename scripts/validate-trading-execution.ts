/**
 * Offline testnet-first execution checks. No RPC, signing, or submission.
 */
import assert from "node:assert/strict";
import { decodeFunctionData, getAddress } from "viem";
import { V3_ROUTER_ABI } from "../lib/trading/v3";

import { readFileSync } from "node:fs";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { verifyCommittedTradingAddresses } from "../lib/trading/address-verify.server";
import {
  MAINNET_OFFICIAL_V2,
  TESTNET_PAIRFI_ADDRESSES,
  TESTNET_V3_VENUE,
  addressesAreChainIsolated,
  chainTradingConfig,
  supportedTradingVenues,
} from "../lib/trading/chains";
import {
  MAINNET_EXECUTION_ENABLED,
  TESTNET_EXECUTION_ENABLED,
  TESTNET_RPC_APPROVED,
  WALLET_SIGNING_APPROVED,
  offlineGasEstimator,
  offlineReceiptConfirmer,
  offlineTransactionSubmitter,
  prepareSwapTransaction,
  prepareTradingExecution,
  refuseExecutionSubmission,
  refuseGasEstimation,
  refuseReceiptConfirmation,
  validateTradingNetwork,
} from "../lib/trading/execution";
import { AUTOPILOT_ENABLED } from "../lib/trading/safety/autopilot";
import {
  FIXTURE_ACCOUNT,
  FIXTURE_CONSENT,
  FIXTURE_CONTROLS,
  FIXTURE_FRESHNESS,
  FIXTURE_QUOTE,
  FIXTURE_SIMULATION,
  FIXTURE_SLIPPAGE,
  FIXTURE_WALLET,
  LIVE_TRADING_ENABLED,
  TESTNET_FIXTURE_LIQUIDITY,
  TESTNET_FIXTURE_MARKET,
  TESTNET_FIXTURE_MARKET_DATA,
  TESTNET_FIXTURE_MARKET_ID,
  TESTNET_V3_MARKET_ID,
  UNCONFIGURED_LIQUIDITY_THRESHOLDS,
  evaluateTradingEligibility,
  identifiedTestnetEligibilityRegistry,
  TESTNET_MAX_SWAP_WETH_WEI,
  observationToLiquidityVerification,
  recordedTestnetV3LiquidityObservation,
  testnetEngineeringEligibilityRegistry,
} from "../lib/trading/safety";
import { prepareErc20Approval } from "../lib/trading/execution/prepare";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const WALLET = getAddress(FIXTURE_WALLET);
const TOKEN_IN = TESTNET_V3_VENUE.weth;
const TOKEN_OUT = getAddress("0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1");
const PAIRFI_WETH = getAddress("0x7943e237c7F95DA44E0301572D358911207852Fa");

assert.equal(LIVE_TRADING_ENABLED, false);
assert.equal(AUTOPILOT_ENABLED, false);
assert.equal(TESTNET_EXECUTION_ENABLED, false);
assert.equal(MAINNET_EXECUTION_ENABLED, false);
assert.equal(TESTNET_RPC_APPROVED, false);
assert.equal(WALLET_SIGNING_APPROVED, false);
assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
assert.equal(addressesAreChainIsolated(), true);
assert.deepEqual([...supportedTradingVenues(46630)].sort(), ["pairfi-native", "pairfi-test-v2", "uniswap-v3"]);
assert.deepEqual([...supportedTradingVenues(4663)].sort(), ["uniswap-v2", "uniswap-v4"]);
assert.equal(chainTradingConfig(46630)?.v2Kind, "TEST_MOCK_AMM");
assert.equal(chainTradingConfig(4663)?.pairfiFactoryKind, "UNDEPLOYED");
assert.equal(chainTradingConfig(4663)?.v4?.universalRouter.toLowerCase(), "0x8876789976decbfcbbbe364623c63652db8c0904");

const verified = verifyCommittedTradingAddresses();
assert.equal(verified.ok, true, verified.details.join("; "));

const mainnetRouterOnTestnet = validateTradingNetwork({
  chainId: 46630,
  walletChainId: 46630,
  venueId: "uniswap-v3",
  router: MAINNET_OFFICIAL_V2.router,
});
assert.equal(mainnetRouterOnTestnet.ok, false);

const testnetRouterOnMainnet = validateTradingNetwork({
  chainId: 4663,
  walletChainId: 4663,
  venueId: "uniswap-v2",
  router: TESTNET_PAIRFI_ADDRESSES.uniswapRouter,
});
assert.equal(testnetRouterOnMainnet.ok, false);

const walletMismatch = validateTradingNetwork({
  chainId: 46630,
  walletChainId: 4663,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
});
assert.equal(walletMismatch.ok, false);

const walletOmitted = validateTradingNetwork({
  chainId: 46630,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
});
assert.equal(walletOmitted.ok, false);

const v3WithMockRouter = validateTradingNetwork({
  chainId: 46630,
  walletChainId: 46630,
  venueId: "uniswap-v3",
  router: TESTNET_PAIRFI_ADDRESSES.uniswapRouter,
});
assert.equal(v3WithMockRouter.ok, false);

const fixtureOnMainnet = validateTradingNetwork({
  chainId: 4663,
  walletChainId: 4663,
  venueId: "uniswap-v2",
  router: MAINNET_OFFICIAL_V2.router,
  usingTestnetFixture: true,
});
assert.equal(fixtureOnMainnet.ok, false);

assert.notEqual(TESTNET_FIXTURE_MARKET_ID, TESTNET_V3_MARKET_ID);
assert.equal(TESTNET_FIXTURE_MARKET_ID.includes("0x5964d6621389bfb443e16a26908117f58fbcfca7"), false);

const testnetEligible = evaluateTradingEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_FIXTURE_MARKET_ID,
  registry: [TESTNET_FIXTURE_MARKET],
  liquidity: TESTNET_FIXTURE_LIQUIDITY,
  thresholds: { minLiquidityUsd: "1000", maxVerificationAgeMs: 60_000 },
  now: NOW,
});
assert.equal(testnetEligible.eligible, true);

const fabricatedRealPoolEligibility = evaluateTradingEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  registry: [{ ...TESTNET_FIXTURE_MARKET, marketId: TESTNET_V3_MARKET_ID, explicitlyEligible: true, established: true }],
  liquidity: { ...TESTNET_FIXTURE_LIQUIDITY, marketId: TESTNET_V3_MARKET_ID, liquidityUsd: "5000" },
  thresholds: { minLiquidityUsd: "1000", maxVerificationAgeMs: 60_000 },
  now: NOW,
});
assert.equal(fabricatedRealPoolEligibility.eligible, false);

const productionObservation = recordedTestnetV3LiquidityObservation(NOW);
const productionEligibility = evaluateTradingEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  registry: identifiedTestnetEligibilityRegistry(),
  liquidity: observationToLiquidityVerification(productionObservation),
  thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
  now: NOW,
});
assert.equal(productionEligibility.eligible, false);

const leakedFixture = evaluateTradingEligibility({
  chainId: 4663,
  venueId: "uniswap-v2",
  marketId: TESTNET_FIXTURE_MARKET_ID,
  registry: [{ ...TESTNET_FIXTURE_MARKET, chainId: 4663, venueId: "uniswap-v2" }],
  liquidity: { ...TESTNET_FIXTURE_LIQUIDITY },
  thresholds: { minLiquidityUsd: "1000", maxVerificationAgeMs: 60_000 },
  testnetFixture: true,
  now: NOW,
});
assert.equal(leakedFixture.eligible, false);

const rewrittenFixture = evaluateTradingEligibility({
  chainId: 4663,
  venueId: "uniswap-v2",
  marketId: "4663:uniswap-v2:0x5964d6621389bfb443e16a26908117f58fbcfca7",
  registry: [{ chainId: 4663, venueId: "uniswap-v2", marketId: "4663:uniswap-v2:0x5964d6621389bfb443e16a26908117f58fbcfca7", explicitlyEligible: true, established: true }],
  liquidity: { ...TESTNET_FIXTURE_LIQUIDITY, marketId: "4663:uniswap-v2:0x5964d6621389bfb443e16a26908117f58fbcfca7" },
  thresholds: { minLiquidityUsd: "1000", maxVerificationAgeMs: 60_000 },
  now: NOW,
});
assert.equal(rewrittenFixture.eligible, false);

const authorization = {
  mode: "simulation" as const,
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_FIXTURE_MARKET_ID,
    registry: [TESTNET_FIXTURE_MARKET],
    liquidity: TESTNET_FIXTURE_LIQUIDITY,
    thresholds: { minLiquidityUsd: "1000", maxVerificationAgeMs: 60_000 },
    now: NOW,
  },
  consent: FIXTURE_CONSENT,
  subject: { subjectKind: "wallet" as const, subjectId: FIXTURE_WALLET },
  emergency: FIXTURE_CONTROLS,
  marketData: TESTNET_FIXTURE_MARKET_DATA,
  freshness: FIXTURE_FRESHNESS,
  slippage: FIXTURE_QUOTE,
  slippageConfig: FIXTURE_SLIPPAGE,
  paper: {
    config: FIXTURE_SIMULATION,
    account: FIXTURE_ACCOUNT,
    controls: FIXTURE_CONTROLS,
    quote: { marketId: TESTNET_FIXTURE_MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
    orderNotionalUsd: "25",
  },
};

const prepared = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: 10n ** 16n,
  quotedOut: 1_000_000n,
  slippageBps: 100n,
  deadline: 1_800_000_000n,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization,
  usingTestnetFixture: true,
});
assert.equal(prepared.prepared, false);
assert.equal(prepared.submitted, false);
assert.equal(prepared.liveAuthorized, false);
assert.equal(prepared.plan, null);

const defaultRealPoolPrepare = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: 10n ** 16n,
  quotedOut: 1_000_000n,
  slippageBps: 100n,
  deadline: 1_800_000_000n,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...authorization,
    eligibility: {
      ...authorization.eligibility,
      marketId: TESTNET_V3_MARKET_ID,
      registry: [{ ...TESTNET_FIXTURE_MARKET, marketId: TESTNET_V3_MARKET_ID }],
      liquidity: { ...TESTNET_FIXTURE_LIQUIDITY, marketId: TESTNET_V3_MARKET_ID },
    },
    marketData: { ...TESTNET_FIXTURE_MARKET_DATA, marketId: TESTNET_V3_MARKET_ID },
    paper: {
      ...authorization.paper,
      quote: { marketId: TESTNET_V3_MARKET_ID, quotedAt: new Date(NOW.getTime() - 1_000), valid: true },
    },
  },
  usingTestnetFixture: true,
});
assert.equal(defaultRealPoolPrepare.prepared, false);
assert.equal(
  defaultRealPoolPrepare.reasons.some((reason) => reason.code === "ENGINEERING_POLICY_REQUIRED"),
  true,
);

const productionPipeline = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: 10n ** 14n,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: 1_800_000_000n,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...authorization,
    eligibility: {
      chainId: 46630,
      venueId: "uniswap-v3",
      marketId: TESTNET_V3_MARKET_ID,
      registry: identifiedTestnetEligibilityRegistry(),
      liquidity: observationToLiquidityVerification(productionObservation),
      thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
      now: NOW,
    },
    slippage: { ...FIXTURE_QUOTE, quotedOut: "199652", minOut: "197655" },
  },
});
assert.equal(productionPipeline.prepared, false);
assert.equal(productionPipeline.submitted, false);
assert.equal(productionPipeline.liveAuthorized, false);

const engineeringNow = NOW;
const engineeringDeadline = BigInt(Math.floor(engineeringNow.getTime() / 1000) + 120);
const engineeringAuthorization = {
  mode: "simulation" as const,
  eligibilityPolicy: "testnet-engineering" as const,
  eligibility: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    registry: identifiedTestnetEligibilityRegistry(),
    liquidity: observationToLiquidityVerification(productionObservation),
    thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
    now: engineeringNow,
  },
  testnetEngineering: {
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    pool: TESTNET_V3_VENUE.pool,
    router: TESTNET_V3_VENUE.router,
    tokenIn: TOKEN_IN,
    tokenOut: TOKEN_OUT,
    fee: 500,
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    registry: testnetEngineeringEligibilityRegistry(),
    proof: {
      marketId: TESTNET_V3_MARKET_ID,
      pool: TESTNET_V3_VENUE.pool,
      inRangeLiquidity: "3993777168442891",
      quoteAmountIn: TESTNET_MAX_SWAP_WETH_WEI.toString(),
      quoteAmountOut: "199652",
      initializedTicksCrossed: 0,
      balancesOnly: false,
      verifiedAt: new Date(engineeringNow.getTime() - 5_000),
      source: "offline-testnet-executable-liquidity-fixture",
      independent: true,
      liquidityUsd: null,
    },
    now: engineeringNow,
  },
  testnetRisk: {
    chainId: 46630,
    walletChainId: 46630,
    dedicatedWallet: WALLET,
    tokenIn: TOKEN_IN,
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    approvalAmount: TESTNET_MAX_SWAP_WETH_WEI,
    slippageBps: 100,
    deadline: engineeringDeadline,
    nowSeconds: BigInt(Math.floor(engineeringNow.getTime() / 1000)),
  },
  consent: FIXTURE_CONSENT,
  subject: { subjectKind: "wallet" as const, subjectId: FIXTURE_WALLET },
  emergency: FIXTURE_CONTROLS,
  marketData: {
    marketId: TESTNET_V3_MARKET_ID,
    observedAt: new Date(engineeringNow.getTime() - 5_000),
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
  slippageConfig: { maxSlippageBps: 100, maxPriceImpactBps: 100 },
};

const engineeringPrepared = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: engineeringAuthorization,
});
assert.equal(engineeringPrepared.prepared, true);
assert.equal(engineeringPrepared.submitted, false);
assert.equal(engineeringPrepared.liveAuthorized, false);

const engineeringTusdgSell = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_OUT,
  tokenOut: TOKEN_IN,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "sell",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...engineeringAuthorization,
    testnetEngineering: {
      ...engineeringAuthorization.testnetEngineering,
      tokenIn: TOKEN_OUT,
      tokenOut: TOKEN_IN,
    },
    testnetRisk: {
      ...engineeringAuthorization.testnetRisk,
      tokenIn: TOKEN_OUT,
    },
  },
});
assert.equal(engineeringTusdgSell.prepared, false);
assert.equal(
  engineeringTusdgSell.reasons.some((reason) => reason.code === "FIRST_SWAP_WETH_REQUIRED"),
  true,
);

const engineeringQuoteMismatch = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 200000n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...engineeringAuthorization,
    slippage: { ...engineeringAuthorization.slippage, quotedOut: "200000", minOut: "198000" },
  },
});
assert.equal(engineeringQuoteMismatch.prepared, false);
assert.equal(
  engineeringQuoteMismatch.reasons.some((reason) => reason.code === "EXECUTABLE_QUOTE_MISMATCH"),
  true,
);

const engineeringWidenedFreshness = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...engineeringAuthorization,
    freshness: { maxAgeMs: 120_000 },
  },
});
assert.equal(engineeringWidenedFreshness.prepared, false);
assert.equal(
  engineeringWidenedFreshness.reasons.some((reason) => reason.code === "ENGINEERING_FRESHNESS_WIDENED"),
  true,
);

const engineeringStaleQuote = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...engineeringAuthorization,
    marketData: {
      ...engineeringAuthorization.marketData,
      observedAt: new Date(engineeringNow.getTime() - 45_000),
    },
  },
});
assert.equal(engineeringStaleQuote.prepared, false);

const engineeringStaleProof = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...engineeringAuthorization,
    testnetEngineering: {
      ...engineeringAuthorization.testnetEngineering,
      proof: {
        ...engineeringAuthorization.testnetEngineering.proof,
        verifiedAt: new Date(engineeringNow.getTime() - 45_000),
      },
    },
  },
});
assert.equal(engineeringStaleProof.prepared, false);
assert.equal(
  engineeringStaleProof.reasons.some((reason) => reason.code === "EXECUTABLE_QUOTE_STALE"),
  true,
);

const engineeringBackdatedClock = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...engineeringAuthorization,
    testnetEngineering: {
      ...engineeringAuthorization.testnetEngineering,
      now: new Date(engineeringNow.getTime() - 40_000),
      proof: {
        ...engineeringAuthorization.testnetEngineering.proof,
        verifiedAt: new Date(engineeringNow.getTime() - 45_000),
      },
    },
  },
});
assert.equal(engineeringBackdatedClock.prepared, false);
assert.equal(
  engineeringBackdatedClock.reasons.some((reason) => reason.code === "ENGINEERING_CLOCK_MISMATCH"),
  true,
);
assert.equal(
  engineeringBackdatedClock.reasons.some((reason) => reason.code === "EXECUTABLE_QUOTE_STALE"),
  true,
);

const engineeringNowSeconds = BigInt(Math.floor(engineeringNow.getTime() / 1000));
const engineeringExpiredDeadline = engineeringNowSeconds - 10n;
const engineeringBackdatedRiskClock = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringExpiredDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...engineeringAuthorization,
    testnetRisk: {
      ...engineeringAuthorization.testnetRisk,
      deadline: engineeringExpiredDeadline,
      nowSeconds: engineeringNowSeconds - 30n,
    },
  },
});
assert.equal(engineeringBackdatedRiskClock.prepared, false);
assert.equal(
  engineeringBackdatedRiskClock.reasons.some((reason) => reason.code === "ENGINEERING_RISK_CLOCK_MISMATCH"),
  true,
);
assert.equal(
  engineeringBackdatedRiskClock.reasons.some((reason) => reason.code === "DEADLINE_INVALID"),
  true,
);

const engineeringExpiredDeadlinePrepare = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringExpiredDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    ...engineeringAuthorization,
    testnetRisk: {
      ...engineeringAuthorization.testnetRisk,
      deadline: engineeringExpiredDeadline,
      nowSeconds: engineeringNowSeconds,
    },
  },
});
assert.equal(engineeringExpiredDeadlinePrepare.prepared, false);
assert.equal(
  engineeringExpiredDeadlinePrepare.reasons.some((reason) => reason.code === "DEADLINE_INVALID"),
  true,
);

const engineeringEmptyRouter = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: "" as typeof TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: engineeringAuthorization,
});
assert.equal(engineeringEmptyRouter.prepared, false);

const engineeringOversized = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI * 2n,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization: engineeringAuthorization,
});
assert.equal(engineeringOversized.prepared, false);

const engineeringMainnet = prepareTradingExecution({
  chainId: 4663,
  walletChainId: 4663,
  wallet: WALLET,
  venueId: "uniswap-v2",
  router: MAINNET_OFFICIAL_V2.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: engineeringDeadline,
  side: "buy",
  spender: MAINNET_OFFICIAL_V2.router,
  authorization: {
    ...engineeringAuthorization,
    eligibility: { ...engineeringAuthorization.eligibility, chainId: 4663 },
  },
});
assert.equal(engineeringMainnet.prepared, false);

assert.throws(() =>
  prepareErc20Approval({
    chainId: 46630,
    token: TOKEN_IN,
    spender: TESTNET_V3_VENUE.router,
    amount: 2n ** 256n - 1n,
    swapAmount: TESTNET_MAX_SWAP_WETH_WEI,
  }),
);
assert.throws(() =>
  prepareErc20Approval({
    chainId: 46630,
    token: TOKEN_IN,
    spender: TESTNET_V3_VENUE.router,
    amount: TESTNET_MAX_SWAP_WETH_WEI * 2n,
    swapAmount: TESTNET_MAX_SWAP_WETH_WEI,
  }),
);
const exactApproval = prepareErc20Approval({
  chainId: 46630,
  token: TOKEN_IN,
  spender: TESTNET_V3_VENUE.router,
  amount: TESTNET_MAX_SWAP_WETH_WEI,
  swapAmount: TESTNET_MAX_SWAP_WETH_WEI,
});
assert.equal(exactApproval.chainId, 46630);

const foreignWeth = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: PAIRFI_WETH,
  tokenOut: TOKEN_OUT,
  amountIn: 10n ** 16n,
  quotedOut: 1_000_000n,
  slippageBps: 100n,
  deadline: 1_800_000_000n,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization,
  usingTestnetFixture: true,
});
assert.equal(foreignWeth.prepared, false);

const walletIdentityMismatch = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: getAddress("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"),
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: 10n ** 16n,
  quotedOut: 1_000_000n,
  slippageBps: 100n,
  deadline: 1_800_000_000n,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization,
  usingTestnetFixture: true,
});
assert.equal(walletIdentityMismatch.prepared, false);

const slippageMismatch = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: WALLET,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: 10n ** 16n,
  quotedOut: 1_000_000n,
  slippageBps: 5000n,
  deadline: 1_800_000_000n,
  side: "buy",
  fee: 500,
  spender: TESTNET_V3_VENUE.router,
  authorization,
  usingTestnetFixture: true,
});
assert.equal(slippageMismatch.prepared, false);

const mainnetAttempt = prepareTradingExecution({
  chainId: 4663,
  walletChainId: 4663,
  wallet: WALLET,
  venueId: "uniswap-v2",
  router: MAINNET_OFFICIAL_V2.router,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: 10n ** 16n,
  quotedOut: 1_000_000n,
  slippageBps: 100n,
  deadline: 1_800_000_000n,
  side: "buy",
  spender: MAINNET_OFFICIAL_V2.router,
  authorization: {
    ...authorization,
    eligibility: {
      ...authorization.eligibility,
      chainId: 4663,
      venueId: "uniswap-v2",
      marketId: "4663:uniswap-v2:0x1111111111111111111111111111111111111111",
    },
  },
});
assert.equal(mainnetAttempt.prepared, false);
assert.equal(mainnetAttempt.submitted, false);

const v3 = prepareSwapTransaction({
  chainId: 46630,
  venueId: "uniswap-v3",
  recipient: WALLET,
  tokenIn: TOKEN_IN,
  tokenOut: TOKEN_OUT,
  amountIn: TESTNET_MAX_SWAP_WETH_WEI,
  quotedOut: 199652n,
  slippageBps: 100n,
  deadline: 1_800_000_000n,
  router: TESTNET_V3_VENUE.router,
  pool: TESTNET_V3_VENUE.pool,
  fee: 500,
  side: "buy",
});
assert.equal(v3.swap.to, TESTNET_V3_VENUE.router);
assert.equal(v3.quote.minOut, 197655n);
assert.equal(v3.quote.pool, TESTNET_V3_VENUE.pool);
assert.throws(() =>
  prepareSwapTransaction({
    chainId: 46630,
    venueId: "uniswap-v3",
    recipient: WALLET,
    tokenIn: TOKEN_IN,
    tokenOut: TOKEN_OUT,
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    quotedOut: 199652n,
    slippageBps: 100n,
    deadline: 1_800_000_000n,
    router: TESTNET_V3_VENUE.router,
    fee: 3000,
    side: "buy",
  }),
);
assert.throws(() =>
  prepareSwapTransaction({
    chainId: 46630,
    venueId: "uniswap-v3",
    recipient: WALLET,
    tokenIn: TOKEN_IN,
    tokenOut: TOKEN_OUT,
    amountIn: 10n ** 16n,
    quotedOut: 199652n,
    slippageBps: 100n,
    deadline: 1_800_000_000n,
    router: TESTNET_V3_VENUE.router,
    fee: 500,
    side: "buy",
  }),
);
assert.throws(() =>
  prepareSwapTransaction({
    chainId: 46630,
    venueId: "uniswap-v3",
    recipient: WALLET,
    tokenIn: TOKEN_OUT,
    tokenOut: TOKEN_IN,
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    quotedOut: 199652n,
    slippageBps: 100n,
    deadline: 1_800_000_000n,
    router: TESTNET_V3_VENUE.router,
    fee: 500,
    side: "sell",
  }),
);
assert.throws(() =>
  prepareSwapTransaction({
    chainId: 46630,
    venueId: "uniswap-v3",
    recipient: WALLET,
    tokenIn: TOKEN_IN,
    tokenOut: TOKEN_OUT,
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    quotedOut: 199652n,
    slippageBps: 100n,
    deadline: 1_800_000_000n,
    router: TESTNET_V3_VENUE.router,
    pool: getAddress("0x1111111111111111111111111111111111111111"),
    fee: 500,
    side: "buy",
  }),
);
const decodedV3 = decodeFunctionData({ abi: V3_ROUTER_ABI, data: v3.swap.data });
assert.equal(decodedV3.functionName, "multicall");
assert.equal(decodedV3.args[0], 1_800_000_000n);

const unsignedPlan = JSON.parse(readFileSync("docs/unsigned-46630-v3-swap-plan.json", "utf8")) as {
  status: string;
  safetyAuthorized: boolean;
  productionEligible: boolean;
  established: boolean;
  dedicatedWalletConfigured: boolean;
  liquidityObserved: { productionEligibility: string; liquidityUsd: string | null; balancesOnly: boolean };
};
assert.equal(unsignedPlan.status, "awaiting-dedicated-wallet-signing-and-submission-approval");
assert.equal(unsignedPlan.safetyAuthorized, false);
assert.equal(unsignedPlan.productionEligible, false);
assert.equal(unsignedPlan.established, false);
assert.equal(unsignedPlan.dedicatedWalletConfigured, false);
assert.equal(unsignedPlan.liquidityObserved.productionEligibility, "not granted");
assert.equal(unsignedPlan.liquidityObserved.liquidityUsd, null);
assert.equal(unsignedPlan.liquidityObserved.balancesOnly, false);

const identifiedMarkets = JSON.parse(readFileSync("docs/testnet-46630-identified-markets.json", "utf8")) as {
  explicitlyEligible: boolean;
  established: boolean;
  v3: {
    observedLiquidity: { liquidityUsd: string | null; independentUsdSource: boolean };
    committedOracles: { independentUsdSource: boolean; coversIdentifiedV3Market: boolean; oracleKind: string };
  };
};
assert.equal(identifiedMarkets.explicitlyEligible, false);
assert.equal(identifiedMarkets.established, false);
assert.equal(identifiedMarkets.v3.observedLiquidity.liquidityUsd, null);
assert.equal(identifiedMarkets.v3.observedLiquidity.independentUsdSource, false);
assert.equal(identifiedMarkets.v3.committedOracles.independentUsdSource, false);
assert.equal(identifiedMarkets.v3.committedOracles.coversIdentifiedV3Market, false);
assert.equal(identifiedMarkets.v3.committedOracles.oracleKind, "TEST_MOCK_AGGREGATOR");

assert.equal(refuseExecutionSubmission(46630).submitted, false);
assert.equal(refuseGasEstimation().refused, true);
assert.equal(refuseReceiptConfirmation().confirmed, false);

void (async () => {
  assert.equal((await offlineGasEstimator.estimate({ chainId: 46630, to: TOKEN_IN, data: "0x", value: 0n, label: "gas" })).refused, true);
  assert.equal((await offlineTransactionSubmitter.submit({ chainId: 46630, to: TOKEN_IN, data: "0x", value: 0n, label: "submit" })).submitted, false);
  assert.equal((await offlineReceiptConfirmer.confirm("0x11", 46630)).confirmed, false);
  console.log("trading execution offline checks passed");
})();
