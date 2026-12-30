/**
 * Bounded read-only verification of the 46630 trading venues.
 *
 * Session authorization may allow this CLI to call the official testnet RPC.
 * In-app gates stay closed: TESTNET_RPC_APPROVED remains false.
 * Refuses mainnet RPC, chain 4663, signing, and submission.
 */
import { createPublicClient, erc20Abi, formatUnits, getAddress, http, parseAbi } from "viem";
import { PairFiFactoryAbi } from "../lib/abis/PairFiFactory";
import { PairRegistryAbi } from "../lib/abis/PairRegistry";
import { LiquidityManagerAbi } from "../lib/abis/LiquidityManager";
import { MockUniswapV2RouterAbi } from "../lib/abis/MockUniswapV2Router";
import {
  MAINNET_OFFICIAL_V2,
  TESTNET_PAIRFI_ADDRESSES,
  TESTNET_TRADING_CHAIN_ID,
  TESTNET_V3_VENUE,
} from "../lib/trading/chains";
import { V3_FACTORY_ABI, V3_IMMUTABLE_ABI, V3_POOL_ABI, V3_QUOTER_ABI } from "../lib/trading/v3";
import { TESTNET_RPC_URL } from "../lib/verification/constants";
import {
  LIVE_TRADING_ENABLED,
} from "../lib/trading/safety/live-gate";
import { AUTOPILOT_ENABLED } from "../lib/trading/safety/autopilot";
import {
  MAINNET_EXECUTION_ENABLED,
  TESTNET_EXECUTION_ENABLED,
  TESTNET_RPC_APPROVED,
  WALLET_SIGNING_APPROVED,
} from "../lib/trading/execution/gates";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";

const MAX_CALLS = 80;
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
  throw new Error("Refusing venue verification while a live gate is open.");
}

const client = createPublicClient({
  transport: http(OFFICIAL_TESTNET_RPC, { timeout: 20_000, retryCount: 1 }),
});

const mockFactoryAbi = parseAbi([
  "function getPair(address,address) view returns (address)",
  "function allPairsLength() view returns (uint256)",
]);

async function bytecode(address: `0x${string}`) {
  bump(`code:${address}`);
  const code = await client.getBytecode({ address });
  return Boolean(code && code !== "0x");
}

async function main() {
  bump("chainId");
  const chainId = await client.getChainId();
  if (chainId !== 46630) throw new Error(`expected chain 46630, got ${chainId}`);
  bump("blockNumber");
  const blockNumber = await client.getBlockNumber();

  const required = {
    pairfiFactory: TESTNET_PAIRFI_ADDRESSES.factory,
    mockV2Factory: TESTNET_PAIRFI_ADDRESSES.uniswapFactory,
    mockV2Router: TESTNET_PAIRFI_ADDRESSES.uniswapRouter,
    pairfiWeth: TESTNET_PAIRFI_ADDRESSES.weth,
    v3Factory: TESTNET_V3_VENUE.factory,
    v3Quoter: TESTNET_V3_VENUE.quoter,
    v3Router: TESTNET_V3_VENUE.router,
    v3Weth: TESTNET_V3_VENUE.weth,
    v3Pool: TESTNET_V3_VENUE.pool,
    tUsdg: TESTNET_V3_VENUE.token,
  };
  const present: Record<string, boolean> = {};
  for (const [name, address] of Object.entries(required)) {
    present[name] = await bytecode(address);
    if (!present[name]) throw new Error(`${name} has no bytecode`);
  }

  const officialV2RouterPresent = await bytecode(MAINNET_OFFICIAL_V2.router);
  const officialV2FactoryPresent = await bytecode(MAINNET_OFFICIAL_V2.factory);
  if (officialV2RouterPresent || officialV2FactoryPresent) {
    throw new Error("Official 4663 V2 contracts unexpectedly have bytecode on 46630.");
  }

  bump("pairRegistry");
  const pairRegistry = getAddress(
    await client.readContract({ address: TESTNET_PAIRFI_ADDRESSES.factory, abi: PairFiFactoryAbi, functionName: "pairRegistry" }),
  );
  bump("liquidityManager");
  const liquidityManager = getAddress(
    await client.readContract({
      address: TESTNET_PAIRFI_ADDRESSES.factory,
      abi: PairFiFactoryAbi,
      functionName: "liquidityManager",
    }),
  );
  bump("lm.router");
  const lmRouter = getAddress(
    await client.readContract({ address: liquidityManager, abi: LiquidityManagerAbi, functionName: "router" }),
  );
  bump("lm.factory");
  const lmFactory = getAddress(
    await client.readContract({ address: liquidityManager, abi: LiquidityManagerAbi, functionName: "uniswapFactory" }),
  );
  bump("mockRouter.factory");
  const mockRouterFactory = getAddress(
    await client.readContract({
      address: TESTNET_PAIRFI_ADDRESSES.uniswapRouter,
      abi: MockUniswapV2RouterAbi,
      functionName: "factory",
    }),
  );
  if (lmRouter !== TESTNET_PAIRFI_ADDRESSES.uniswapRouter) throw new Error("liquidity manager router mismatch");
  if (lmFactory !== TESTNET_PAIRFI_ADDRESSES.uniswapFactory) throw new Error("liquidity manager factory mismatch");
  if (mockRouterFactory !== TESTNET_PAIRFI_ADDRESSES.uniswapFactory) throw new Error("mock router factory mismatch");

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

  bump("pool.fee");
  const poolFee = await client.readContract({ address: TESTNET_V3_VENUE.pool, abi: V3_POOL_ABI, functionName: "fee" });
  bump("pool.factory");
  const poolFactory = getAddress(await client.readContract({ address: TESTNET_V3_VENUE.pool, abi: V3_POOL_ABI, functionName: "factory" }));
  if (poolFee !== TESTNET_V3_VENUE.fee) throw new Error(`pool fee ${poolFee} does not match documented fee`);
  if (poolFactory !== TESTNET_V3_VENUE.factory) throw new Error("pool factory mismatch");
  bump("pool.liquidity");
  const liquidity = await client.readContract({ address: TESTNET_V3_VENUE.pool, abi: V3_POOL_ABI, functionName: "liquidity" });
  bump("pool.token0");
  const token0 = getAddress(await client.readContract({ address: TESTNET_V3_VENUE.pool, abi: V3_POOL_ABI, functionName: "token0" }));
  bump("pool.token1");
  const token1 = getAddress(await client.readContract({ address: TESTNET_V3_VENUE.pool, abi: V3_POOL_ABI, functionName: "token1" }));
  bump("pool.wethBal");
  const wethBalance = await client.readContract({
    address: TESTNET_V3_VENUE.weth,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [TESTNET_V3_VENUE.pool],
  });
  bump("pool.tokenBal");
  const tokenBalance = await client.readContract({
    address: TESTNET_V3_VENUE.token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [TESTNET_V3_VENUE.pool],
  });
  bump("token.symbol");
  const tokenSymbol = await client.readContract({ address: TESTNET_V3_VENUE.token, abi: erc20Abi, functionName: "symbol" });
  bump("token.decimals");
  const tokenDecimals = await client.readContract({ address: TESTNET_V3_VENUE.token, abi: erc20Abi, functionName: "decimals" });

  const buyIn = 10n ** 14n;
  bump("quote.buy");
  const buyQuote = await client.simulateContract({
    address: TESTNET_V3_VENUE.quoter,
    abi: V3_QUOTER_ABI,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn: TESTNET_V3_VENUE.weth, tokenOut: TESTNET_V3_VENUE.token, amountIn: buyIn, fee: TESTNET_V3_VENUE.fee, sqrtPriceLimitX96: 0n }],
  });
  const buyOut = buyQuote.result[0];
  bump("quote.sell");
  const sellQuote = await client.simulateContract({
    address: TESTNET_V3_VENUE.quoter,
    abi: V3_QUOTER_ABI,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn: TESTNET_V3_VENUE.token, tokenOut: TESTNET_V3_VENUE.weth, amountIn: buyOut / 2n, fee: TESTNET_V3_VENUE.fee, sqrtPriceLimitX96: 0n }],
  });

  bump("mock.allPairsLength");
  const mockPairs = await client.readContract({
    address: TESTNET_PAIRFI_ADDRESSES.uniswapFactory,
    abi: mockFactoryAbi,
    functionName: "allPairsLength",
  });
  const pairfiUsdg = getAddress("0x7E955252E15c84f5768B83c41a71F9eba181802F");
  bump("mock.getPair");
  const mockWethPair = getAddress(
    await client.readContract({
      address: TESTNET_PAIRFI_ADDRESSES.uniswapFactory,
      abi: mockFactoryAbi,
      functionName: "getPair",
      args: [TESTNET_PAIRFI_ADDRESSES.weth, pairfiUsdg],
    }),
  );
  bump("pairCount");
  const pairCount = await client.readContract({ address: pairRegistry, abi: PairRegistryAbi, functionName: "pairCount" });
  const inspected = [];
  const limit = pairCount > 8n ? 8n : pairCount;
  for (let i = 0n; i < limit; i++) {
    bump(`pairIdAt:${i}`);
    const pairId = await client.readContract({ address: pairRegistry, abi: PairRegistryAbi, functionName: "pairIdAt", args: [i] });
    bump(`getPair:${i}`);
    const pair = await client.readContract({ address: pairRegistry, abi: PairRegistryAbi, functionName: "getPair", args: [pairId] });
    inspected.push({
      pairId,
      baseToken: pair.baseToken,
      quoteAsset: pair.quoteAsset,
      bondingCurve: pair.bondingCurve,
      ammPool: pair.ammPool,
      status: Number(pair.status),
    });
  }

  const report = {
    rpc: OFFICIAL_TESTNET_RPC,
    chainId,
    blockNumber: blockNumber.toString(),
    bytecode: present,
    officialV2AbsentOn46630: { router: !officialV2RouterPresent, factory: !officialV2FactoryPresent },
    pairfi: {
      pairRegistry,
      liquidityManager,
      mockRouterFactory,
      mockAllPairsLength: mockPairs.toString(),
      mockWethPair,
      registryPairCount: pairCount.toString(),
      marketsIdentified: inspected,
      eligibility: "not granted",
    },
    v3: {
      pool,
      fee: poolFee,
      factory: poolFactory,
      token0,
      token1,
      liquidity: liquidity.toString(),
      weth: formatUnits(wethBalance, 18),
      token: `${formatUnits(tokenBalance, tokenDecimals)} ${tokenSymbol}`,
      buy: { amountIn: buyIn.toString(), amountOut: buyOut.toString(), quoterGasEstimate: buyQuote.result[3].toString() },
      sell: { amountIn: (buyOut / 2n).toString(), amountOut: sellQuote.result[0].toString(), quoterGasEstimate: sellQuote.result[3].toString() },
    },
    signing: "not approved",
    submission: "not approved",
    eligibility: "not granted",
    liquidityUsd: null,
    rpcCalls: calls,
  };
  console.log(JSON.stringify(report, (_, value) => (typeof value === "bigint" ? value.toString() : value), 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
