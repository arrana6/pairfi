/**
 * Bounded read-only verification of 46630 testnet engineering eligibility.
 *
 * Session authorization may allow this CLI to call the official testnet RPC.
 * In-app gates stay closed: TESTNET_RPC_APPROVED remains false.
 * Pool balances alone are recorded and then rejected as eligibility proof.
 * Executable liquidity requires in-range liquidity plus successful QuoterV2
 * fills. USD notionals are not produced. TEST_MOCK oracles are not used.
 */
import { writeFileSync } from "node:fs";
import { createPublicClient, erc20Abi, formatUnits, getAddress, http } from "viem";
import {
  MAINNET_OFFICIAL_V2,
  TESTNET_PAIRFI_ADDRESSES,
  TESTNET_TRADING_CHAIN_ID,
  TESTNET_V3_VENUE,
} from "../lib/trading/chains";
import { V3_FACTORY_ABI, V3_IMMUTABLE_ABI, V3_POOL_ABI, V3_QUOTER_ABI } from "../lib/trading/v3";
import { TESTNET_RPC_URL } from "../lib/verification/constants";
import { LIVE_TRADING_ENABLED } from "../lib/trading/safety/live-gate";
import { AUTOPILOT_ENABLED } from "../lib/trading/safety/autopilot";
import {
  MAINNET_EXECUTION_ENABLED,
  TESTNET_EXECUTION_ENABLED,
  TESTNET_RPC_APPROVED,
  WALLET_SIGNING_APPROVED,
} from "../lib/trading/execution/gates";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { TESTNET_V3_MARKET_ID } from "../lib/trading/safety/markets";
import {
  TESTNET_ENGINEERING_POLICY,
  TESTNET_MAX_SWAP_WETH_WEI,
  TESTNET_REFERENCE_QUOTE_WETH_WEI,
} from "../lib/trading/safety/testnet-policy";
import { evaluateTestnetEngineeringEligibility, testnetEngineeringEligibilityRegistry } from "../lib/trading/safety/testnet-eligibility";
import { priceImpactBps } from "../lib/trading/safety/slippage-impact";
import { formatTokenAmount, tusdgPerWethPrice } from "../lib/trading/safety/testnet-quote";
import { committedTestnetOraclesAreMocks, mockOracleGrantsIndependentUsdLiquidity } from "../lib/trading/safety/oracles";

const MAX_CALLS = 40;
const OFFICIAL_TESTNET_RPC = "https://rpc.testnet.chain.robinhood.com";
let calls = 0;

function bump(label: string) {
  calls += 1;
  if (calls > MAX_CALLS) throw new Error(`RPC budget exceeded at ${label}`);
}

function refuseRpc(url: string) {
  const lower = url.toLowerCase();
  if (lower.includes("rpc.mainnet.chain.robinhood.com") || lower.includes("mainnet")) {
    throw new Error("Mainnet RPC is forbidden.");
  }
  if (url !== OFFICIAL_TESTNET_RPC) {
    throw new Error("Only the official Robinhood testnet RPC is allowed.");
  }
}

refuseRpc(TESTNET_RPC_URL);
if (TESTNET_TRADING_CHAIN_ID !== 46630) throw new Error("Testnet trading chain must remain 46630.");
if (
  LIVE_TRADING_ENABLED !== false ||
  AUTOPILOT_ENABLED !== false ||
  TESTNET_EXECUTION_ENABLED !== false ||
  MAINNET_EXECUTION_ENABLED !== false ||
  TESTNET_RPC_APPROVED !== false ||
  WALLET_SIGNING_APPROVED !== false ||
  LIVE_PRODUCTION_ACTIVATION_APPROVED !== false
) {
  throw new Error("Refusing engineering verification while a live gate is open.");
}
if (!committedTestnetOraclesAreMocks() || mockOracleGrantsIndependentUsdLiquidity()) {
  throw new Error("TEST_MOCK oracles must remain isolated from engineering eligibility.");
}

const client = createPublicClient({
  transport: http(OFFICIAL_TESTNET_RPC, { timeout: 20_000, retryCount: 1 }),
});

async function bytecode(address: `0x${string}`) {
  bump(`code:${address}`);
  const code = await client.getBytecode({ address });
  return Boolean(code && code !== "0x");
}

async function quote(amountIn: bigint) {
  bump(`quote:${amountIn.toString()}`);
  const result = await client.simulateContract({
    address: TESTNET_V3_VENUE.quoter,
    abi: V3_QUOTER_ABI,
    functionName: "quoteExactInputSingle",
    args: [
      {
        tokenIn: TESTNET_V3_VENUE.weth,
        tokenOut: TESTNET_V3_VENUE.token,
        amountIn,
        fee: TESTNET_V3_VENUE.fee,
        sqrtPriceLimitX96: 0n,
      },
    ],
  });
  return {
    amountOut: result.result[0],
    sqrtPriceX96After: result.result[1],
    initializedTicksCrossed: Number(result.result[2]),
    gasEstimate: result.result[3],
  };
}

async function main() {
  bump("chainId");
  const chainId = await client.getChainId();
  if (chainId !== 46630) throw new Error(`expected chain 46630, got ${chainId}`);
  bump("blockNumber");
  const blockNumber = await client.getBlockNumber();
  bump("block");
  const block = await client.getBlock({ blockNumber });
  const verifiedAt = new Date(Number(block.timestamp) * 1000);

  const required = {
    v3Factory: TESTNET_V3_VENUE.factory,
    v3Quoter: TESTNET_V3_VENUE.quoter,
    v3Router: TESTNET_V3_VENUE.router,
    v3Weth: TESTNET_V3_VENUE.weth,
    v3Pool: TESTNET_V3_VENUE.pool,
    tUsdg: TESTNET_V3_VENUE.token,
  };
  for (const [name, address] of Object.entries(required)) {
    if (!(await bytecode(address))) throw new Error(`${name} has no bytecode`);
  }
  if (await bytecode(MAINNET_OFFICIAL_V2.router)) {
    throw new Error("Official 4663 V2 router unexpectedly has bytecode on 46630.");
  }

  bump("v3.router.factory");
  const routerFactory = getAddress(
    await client.readContract({ address: TESTNET_V3_VENUE.router, abi: V3_IMMUTABLE_ABI, functionName: "factory" }),
  );
  bump("v3.quoter.factory");
  const quoterFactory = getAddress(
    await client.readContract({ address: TESTNET_V3_VENUE.quoter, abi: V3_IMMUTABLE_ABI, functionName: "factory" }),
  );
  bump("v3.router.weth");
  const routerWeth = getAddress(
    await client.readContract({ address: TESTNET_V3_VENUE.router, abi: V3_IMMUTABLE_ABI, functionName: "WETH9" }),
  );
  bump("v3.getPool");
  const pool = getAddress(
    await client.readContract({
      address: TESTNET_V3_VENUE.factory,
      abi: V3_FACTORY_ABI,
      functionName: "getPool",
      args: [TESTNET_V3_VENUE.weth, TESTNET_V3_VENUE.token, TESTNET_V3_VENUE.fee],
    }),
  );
  if (routerFactory !== TESTNET_V3_VENUE.factory || quoterFactory !== TESTNET_V3_VENUE.factory) {
    throw new Error("V3 factory relationship mismatch");
  }
  if (routerWeth !== TESTNET_V3_VENUE.weth) throw new Error("V3 WETH relationship mismatch");
  if (pool !== TESTNET_V3_VENUE.pool) throw new Error(`getPool returned ${pool}`);

  bump("pool.token0");
  const token0 = getAddress(await client.readContract({ address: pool, abi: V3_POOL_ABI, functionName: "token0" }));
  bump("pool.token1");
  const token1 = getAddress(await client.readContract({ address: pool, abi: V3_POOL_ABI, functionName: "token1" }));
  bump("pool.fee");
  const fee = await client.readContract({ address: pool, abi: V3_POOL_ABI, functionName: "fee" });
  bump("pool.factory");
  const poolFactory = getAddress(await client.readContract({ address: pool, abi: V3_POOL_ABI, functionName: "factory" }));
  bump("pool.liquidity");
  const liquidity = await client.readContract({ address: pool, abi: V3_POOL_ABI, functionName: "liquidity" });
  bump("pool.slot0");
  const slot0 = await client.readContract({ address: pool, abi: V3_POOL_ABI, functionName: "slot0" });
  bump("pool.wethBal");
  const wethBalance = await client.readContract({
    address: TESTNET_V3_VENUE.weth,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [pool],
  });
  bump("pool.tokenBal");
  const tokenBalance = await client.readContract({
    address: TESTNET_V3_VENUE.token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [pool],
  });
  bump("weth.symbol");
  const wethSymbol = await client.readContract({ address: TESTNET_V3_VENUE.weth, abi: erc20Abi, functionName: "symbol" });
  bump("weth.decimals");
  const wethDecimals = await client.readContract({ address: TESTNET_V3_VENUE.weth, abi: erc20Abi, functionName: "decimals" });
  bump("token.symbol");
  const tokenSymbol = await client.readContract({ address: TESTNET_V3_VENUE.token, abi: erc20Abi, functionName: "symbol" });
  bump("token.decimals");
  const tokenDecimals = await client.readContract({ address: TESTNET_V3_VENUE.token, abi: erc20Abi, functionName: "decimals" });

  if (token0 !== TESTNET_V3_VENUE.weth || token1 !== TESTNET_V3_VENUE.token) throw new Error("pool token mismatch");
  if (fee !== TESTNET_V3_VENUE.fee) throw new Error("pool fee mismatch");
  if (poolFactory !== TESTNET_V3_VENUE.factory) throw new Error("pool factory mismatch");
  if (slot0[6] !== true) throw new Error("pool is locked");
  if (liquidity <= 0n) throw new Error("in-range liquidity is zero");
  if (wethSymbol !== "WETH" || wethDecimals !== 18) throw new Error("V3 WETH metadata mismatch");
  if (tokenSymbol !== "tUSDG" || tokenDecimals !== 6) throw new Error("tUSDG metadata mismatch");

  const reference = await quote(TESTNET_REFERENCE_QUOTE_WETH_WEI);
  const swap = await quote(TESTNET_MAX_SWAP_WETH_WEI);
  const headroom = await quote(TESTNET_MAX_SWAP_WETH_WEI * 2n);
  if (reference.amountOut <= 0n || swap.amountOut <= 0n || headroom.amountOut <= 0n) {
    throw new Error("QuoterV2 did not return a positive executable fill.");
  }

  const referencePrice = tusdgPerWethPrice(TESTNET_REFERENCE_QUOTE_WETH_WEI, reference.amountOut);
  const executionPrice = tusdgPerWethPrice(TESTNET_MAX_SWAP_WETH_WEI, swap.amountOut);
  const impact = priceImpactBps(referencePrice, executionPrice);
  if (impact == null) throw new Error("price impact could not be calculated");

  const proof = {
    marketId: TESTNET_V3_MARKET_ID,
    pool: TESTNET_V3_VENUE.pool,
    inRangeLiquidity: liquidity.toString(),
    quoteAmountIn: TESTNET_MAX_SWAP_WETH_WEI.toString(),
    quoteAmountOut: swap.amountOut.toString(),
    initializedTicksCrossed: swap.initializedTicksCrossed,
    balancesOnly: false,
    verifiedAt: new Date(),
    source: "verified-testnet-executable-liquidity",
    independent: true,
    liquidityUsd: null,
  };

  const eligibilityNow = new Date();
  const eligibility = evaluateTestnetEngineeringEligibility({
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    pool: TESTNET_V3_VENUE.pool,
    router: TESTNET_V3_VENUE.router,
    tokenIn: TESTNET_V3_VENUE.weth,
    tokenOut: TESTNET_V3_VENUE.token,
    fee: TESTNET_V3_VENUE.fee,
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    registry: testnetEngineeringEligibilityRegistry(),
    proof,
    now: eligibilityNow,
  });

  const balancesOnly = evaluateTestnetEngineeringEligibility({
    chainId: 46630,
    venueId: "uniswap-v3",
    marketId: TESTNET_V3_MARKET_ID,
    pool: TESTNET_V3_VENUE.pool,
    router: TESTNET_V3_VENUE.router,
    tokenIn: TESTNET_V3_VENUE.weth,
    tokenOut: TESTNET_V3_VENUE.token,
    fee: TESTNET_V3_VENUE.fee,
    amountIn: TESTNET_MAX_SWAP_WETH_WEI,
    registry: testnetEngineeringEligibilityRegistry(),
    proof: {
      ...proof,
      balancesOnly: true,
      quoteAmountOut: "0",
      source: "pool-token-balances",
      independent: false,
    },
    now: eligibilityNow,
  });
  if (balancesOnly.eligible) throw new Error("Pool balances alone must not grant engineering eligibility.");

  const report = {
    kind: "testnet-engineering-eligibility-verification",
    rpc: OFFICIAL_TESTNET_RPC,
    chainId,
    blockNumber: blockNumber.toString(),
    verifiedAt: verifiedAt.toISOString(),
    policy: TESTNET_ENGINEERING_POLICY.id,
    allowlist: {
      factory: TESTNET_V3_VENUE.factory,
      quoter: TESTNET_V3_VENUE.quoter,
      router: TESTNET_V3_VENUE.router,
      pool,
      weth: TESTNET_V3_VENUE.weth,
      token: TESTNET_V3_VENUE.token,
      fee,
    },
    isolation: {
      pairfiWeth: TESTNET_PAIRFI_ADDRESSES.weth,
      pairfiRouter: TESTNET_PAIRFI_ADDRESSES.uniswapRouter,
      pairfiExcluded: true,
      mainnetRouterAbsent: true,
    },
    poolState: {
      token0,
      token1,
      factory: poolFactory,
      fee,
      inRangeLiquidity: liquidity.toString(),
      sqrtPriceX96: slot0[0].toString(),
      tick: slot0[1],
      unlocked: slot0[6],
      balances: {
        weth: formatUnits(wethBalance, 18),
        tUSDG: formatUnits(tokenBalance, 6),
        sufficientProof: false,
      },
    },
    quotes: {
      reference: {
        amountIn: TESTNET_REFERENCE_QUOTE_WETH_WEI.toString(),
        amountOut: reference.amountOut.toString(),
        ticksCrossed: reference.initializedTicksCrossed,
        quoterGasEstimate: reference.gasEstimate.toString(),
        priceTusdgPerWeth: referencePrice,
      },
      swap: {
        amountIn: TESTNET_MAX_SWAP_WETH_WEI.toString(),
        amountOut: swap.amountOut.toString(),
        amountOutFormatted: `${formatTokenAmount(swap.amountOut, 6)} tUSDG`,
        ticksCrossed: swap.initializedTicksCrossed,
        quoterGasEstimate: swap.gasEstimate.toString(),
        priceTusdgPerWeth: executionPrice,
      },
      headroom2x: {
        amountIn: (TESTNET_MAX_SWAP_WETH_WEI * 2n).toString(),
        amountOut: headroom.amountOut.toString(),
        ticksCrossed: headroom.initializedTicksCrossed,
      },
    },
    priceImpactBps: impact,
    limits: {
      maxSwapWeth: "0.0001",
      maxSlippageBps: 100,
      technicallyAppropriate: Number(impact) <= 100 && swap.amountOut > 0n && liquidity > 0n,
    },
    proof,
    engineeringEligibility: {
      eligible: eligibility.eligible,
      productionEligible: eligibility.productionEligible,
      established: eligibility.established,
      reasons: eligibility.reasons.map((reason) => reason.code),
    },
    productionEligibility: "not granted",
    liquidityUsd: null,
    mockOraclesUsed: false,
    signing: "not approved",
    submission: "not approved",
    rpcCalls: calls,
  };

  writeFileSync("docs/testnet-46630-engineering-verification.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  if (!eligibility.eligible) {
    throw new Error(`Testnet engineering eligibility failed: ${eligibility.reasons.map((reason) => reason.code).join(",")}`);
  }
  if (Number(impact) > 100) {
    throw new Error(`Price impact ${impact} bps exceeds the 1% engineering cap.`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
