/**
 * Builds the first controlled 46630 unsigned swap draft under the testnet
 * engineering policy. Encoding is for operator review. Production eligibility,
 * signing, and submission stay refused. A dedicated funded wallet is not
 * invented when none is configured.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { getAddress } from "viem";
import { TESTNET_V3_VENUE } from "../lib/trading/chains";
import { prepareErc20Approval, prepareSwapTransaction, quoteMinOut } from "../lib/trading/execution/prepare";
import { prepareTradingExecution } from "../lib/trading/execution/pipeline";
import { LIVE_TRADING_ENABLED } from "../lib/trading/safety/live-gate";
import {
  MAINNET_EXECUTION_ENABLED,
  TESTNET_EXECUTION_ENABLED,
  TESTNET_RPC_APPROVED,
  WALLET_SIGNING_APPROVED,
} from "../lib/trading/execution/gates";
import { AUTOPILOT_ENABLED } from "../lib/trading/safety/autopilot";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import {
  IDENTIFIED_TESTNET_V3_MARKET,
  TESTNET_V3_MARKET_ID,
  UNCONFIGURED_LIQUIDITY_THRESHOLDS,
  identifiedTestnetEligibilityRegistry,
} from "../lib/trading/safety/markets";
import {
  observationToLiquidityVerification,
  recordedTestnetV3LiquidityObservation,
} from "../lib/trading/safety/liquidity";
import { evaluateTradingEligibility } from "../lib/trading/safety/eligibility";
import {
  assertEngineeringProofVerifiedAtNotRestamped,
  engineeringProofFromStoredVerification,
  evaluateTestnetEngineeringEligibility,
  requireFreshStoredEngineeringProof,
  testnetEngineeringEligibilityRegistry,
  type ExecutableLiquidityProof,
} from "../lib/trading/safety/testnet-eligibility";
import {
  TESTNET_DEADLINE_SECONDS,
  TESTNET_MAX_SLIPPAGE_BPS,
  TESTNET_MAX_SWAP_WETH_WEI,
} from "../lib/trading/safety/testnet-policy";
import { testnetRiskClockSeconds } from "../lib/trading/safety/testnet-risk";
import { formatTokenAmount } from "../lib/trading/safety/testnet-quote";

const encodingWallet = getAddress("0xabcabcabcabcabcabcabcabcabcabcabcabcabca");
const amountIn = TESTNET_MAX_SWAP_WETH_WEI;
const slippageBps = BigInt(TESTNET_MAX_SLIPPAGE_BPS);
const now = new Date();
const deadline = BigInt(Math.floor(now.getTime() / 1000) + TESTNET_DEADLINE_SECONDS);

if (
  LIVE_TRADING_ENABLED !== false ||
  AUTOPILOT_ENABLED !== false ||
  TESTNET_EXECUTION_ENABLED !== false ||
  MAINNET_EXECUTION_ENABLED !== false ||
  TESTNET_RPC_APPROVED !== false ||
  WALLET_SIGNING_APPROVED !== false ||
  LIVE_PRODUCTION_ACTIVATION_APPROVED !== false
) {
  throw new Error("Refusing to prepare a plan while a live gate is open.");
}

const verification = JSON.parse(readFileSync("docs/testnet-46630-engineering-verification.json", "utf8")) as {
  quotes: { swap: { amountOut: string }; reference: { priceTusdgPerWeth: string }; swapPrice?: never };
  priceImpactBps: string;
  proof: ExecutableLiquidityProof & { verifiedAt: string };
  poolState: { inRangeLiquidity: string };
};
const quotedOut = BigInt(verification.quotes.swap.amountOut);
const proof: ExecutableLiquidityProof = requireFreshStoredEngineeringProof(
  engineeringProofFromStoredVerification(verification.proof),
  now,
);
assertEngineeringProofVerifiedAtNotRestamped(verification.proof.verifiedAt, proof.verifiedAt);

const productionEligibility = evaluateTradingEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  registry: identifiedTestnetEligibilityRegistry(),
  liquidity: observationToLiquidityVerification(recordedTestnetV3LiquidityObservation(now)),
  thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
  now,
});
if (productionEligibility.eligible || IDENTIFIED_TESTNET_V3_MARKET.explicitlyEligible || IDENTIFIED_TESTNET_V3_MARKET.established) {
  throw new Error("Production eligibility must remain denied for the identified testnet market.");
}

const engineering = evaluateTestnetEngineeringEligibility({
  chainId: 46630,
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  pool: TESTNET_V3_VENUE.pool,
  router: TESTNET_V3_VENUE.router,
  tokenIn: TESTNET_V3_VENUE.weth,
  tokenOut: TESTNET_V3_VENUE.token,
  fee: TESTNET_V3_VENUE.fee,
  amountIn,
  registry: testnetEngineeringEligibilityRegistry(),
  proof,
  now,
});

const referencePrice = verification.quotes.reference.priceTusdgPerWeth;
const executionPrice = (JSON.parse(readFileSync("docs/testnet-46630-engineering-verification.json", "utf8")) as {
  quotes: { swap: { priceTusdgPerWeth: string } };
}).quotes.swap.priceTusdgPerWeth;

const pipeline = prepareTradingExecution({
  chainId: 46630,
  walletChainId: 46630,
  wallet: encodingWallet,
  venueId: "uniswap-v3",
  router: TESTNET_V3_VENUE.router,
  tokenIn: TESTNET_V3_VENUE.weth,
  tokenOut: TESTNET_V3_VENUE.token,
  amountIn,
  quotedOut,
  slippageBps,
  deadline,
  side: "buy",
  fee: TESTNET_V3_VENUE.fee,
  spender: TESTNET_V3_VENUE.router,
  authorization: {
    mode: "simulation",
    eligibilityPolicy: "testnet-engineering",
    eligibility: {
      chainId: 46630,
      venueId: "uniswap-v3",
      marketId: TESTNET_V3_MARKET_ID,
      registry: identifiedTestnetEligibilityRegistry(),
      liquidity: observationToLiquidityVerification(recordedTestnetV3LiquidityObservation(now)),
      thresholds: UNCONFIGURED_LIQUIDITY_THRESHOLDS,
      now,
    },
    testnetEngineering: {
      chainId: 46630,
      venueId: "uniswap-v3",
      marketId: TESTNET_V3_MARKET_ID,
      pool: TESTNET_V3_VENUE.pool,
      router: TESTNET_V3_VENUE.router,
      tokenIn: TESTNET_V3_VENUE.weth,
      tokenOut: TESTNET_V3_VENUE.token,
      fee: TESTNET_V3_VENUE.fee,
      amountIn,
      registry: testnetEngineeringEligibilityRegistry(),
      proof,
      now,
    },
    testnetRisk: {
      chainId: 46630,
      walletChainId: 46630,
      dedicatedWallet: null,
      tokenIn: TESTNET_V3_VENUE.weth,
      amountIn,
      approvalAmount: amountIn,
      slippageBps: Number(slippageBps),
      deadline,
      nowSeconds: testnetRiskClockSeconds(now),
    },
    consent: null,
    subject: { subjectKind: "wallet", subjectId: encodingWallet },
    emergency: { paused: false, killed: false },
    marketData: {
      marketId: TESTNET_V3_MARKET_ID,
      observedAt: now,
      valid: true,
      source: "verified-testnet-quote",
    },
    freshness: { maxAgeMs: 30_000 },
    slippage: {
      quotedOut: quotedOut.toString(),
      minOut: quoteMinOut(quotedOut, slippageBps).toString(),
      requestedSlippageBps: Number(slippageBps),
      referencePrice,
      executionPrice,
    },
    slippageConfig: { maxSlippageBps: 100, maxPriceImpactBps: 100 },
  },
});
if (pipeline.submitted || pipeline.liveAuthorized) {
  throw new Error("Unsigned draft preparation must not submit or live-authorize.");
}

const approval = prepareErc20Approval({
  chainId: 46630,
  token: TESTNET_V3_VENUE.weth,
  spender: TESTNET_V3_VENUE.router,
  amount: amountIn,
  swapAmount: amountIn,
});
const swap = prepareSwapTransaction({
  chainId: 46630,
  venueId: "uniswap-v3",
  recipient: encodingWallet,
  tokenIn: TESTNET_V3_VENUE.weth,
  tokenOut: TESTNET_V3_VENUE.token,
  amountIn,
  quotedOut,
  slippageBps,
  deadline,
  router: TESTNET_V3_VENUE.router,
  fee: TESTNET_V3_VENUE.fee,
  side: "buy",
});

const plan = {
  kind: "unsigned-testnet-swap-plan",
  status: "awaiting-dedicated-wallet-signing-and-submission-approval",
  policy: "testnet-engineering",
  safetyAuthorized: pipeline.prepared,
  productionEligible: false,
  established: false,
  engineeringEligible: engineering.eligible,
  chainId: 46630,
  rpc: "https://rpc.testnet.chain.robinhood.com",
  venueId: "uniswap-v3",
  marketId: TESTNET_V3_MARKET_ID,
  pool: TESTNET_V3_VENUE.pool,
  router: TESTNET_V3_VENUE.router,
  quoter: TESTNET_V3_VENUE.quoter,
  tokenIn: { address: TESTNET_V3_VENUE.weth, symbol: "WETH", decimals: 18 },
  tokenOut: { address: TESTNET_V3_VENUE.token, symbol: "tUSDG", decimals: 6 },
  fee: TESTNET_V3_VENUE.fee,
  amountIn: amountIn.toString(),
  quotedOut: quotedOut.toString(),
  quotedOutFormatted: `${formatTokenAmount(quotedOut, 6)} tUSDG`,
  slippageBps: Number(slippageBps),
  minOut: quoteMinOut(quotedOut, slippageBps).toString(),
  priceImpactBps: verification.priceImpactBps,
  deadlinePolicySeconds: TESTNET_DEADLINE_SECONDS,
  encodingDeadlineSample: deadline.toString(),
  recipient: "operator-supplied dedicated funded 46630 wallet; sample encoding uses a fixture address only",
  dedicatedWalletConfigured: false,
  encodingWalletFixture: encodingWallet,
  approvals: [
    {
      ...approval,
      value: approval.value.toString(),
      exactAmount: amountIn.toString(),
      unlimited: false,
    },
  ],
  swap: {
    ...swap.swap,
    value: swap.swap.value.toString(),
    path: "SwapRouter02.multicall(deadline, [exactInputSingle])",
  },
  quoteSource: "QuoterV2.quoteExactInputSingle read-only on 46630",
  liquidityObserved: {
    poolLiquidity: verification.poolState.inRangeLiquidity,
    executableQuote: true,
    balancesOnly: false,
    liquidityUsd: null,
    productionEligibility: "not granted",
    engineeringEligibility: engineering.eligible ? "granted for testnet engineering only" : "not granted",
  },
  pipeline: {
    prepared: pipeline.prepared,
    submitted: pipeline.submitted,
    liveAuthorized: pipeline.liveAuthorized,
    reasons: pipeline.reasons.map((reason) => reason.code),
  },
  gates: {
    LIVE_TRADING_ENABLED,
    AUTOPILOT_ENABLED,
    TESTNET_EXECUTION_ENABLED,
    MAINNET_EXECUTION_ENABLED,
    TESTNET_RPC_APPROVED,
    WALLET_SIGNING_APPROVED,
    LIVE_PRODUCTION_ACTIVATION_APPROVED,
    submission: "refused",
  },
  requiredApprovals: [
    "named dedicated funded 46630 test wallet",
    "recorded trading consent for that wallet",
    "WALLET_SIGNING_APPROVED",
    "TESTNET_EXECUTION_ENABLED",
    "exact-amount WETH approval submission",
    "V3 swap submission",
  ],
};

writeFileSync("docs/unsigned-46630-v3-swap-plan.json", `${JSON.stringify(plan, null, 2)}\n`);
console.log("wrote docs/unsigned-46630-v3-swap-plan.json");
console.log(`engineeringEligible=${engineering.eligible} pipeline prepared=${pipeline.prepared} reasons=${pipeline.reasons.map((reason) => reason.code).join(",")}`);
