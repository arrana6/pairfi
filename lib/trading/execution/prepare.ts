/**
 * Unsigned transaction preparation. Reuses existing curve, mock V2, V3, and V4
 * encoders. Nothing here signs or submits.
 */
import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { BondingCurveAbi } from "@/lib/abis/BondingCurve";
import { MockUniswapV2RouterAbi } from "@/lib/abis/MockUniswapV2Router";
import { amountOutMinimum } from "@/lib/trading/v4/slippage";
import { V3_ROUTER_ABI } from "@/lib/trading/v3";
import {
  MAINNET_TRADING_CHAIN_ID,
  TESTNET_TRADING_CHAIN_ID,
  TESTNET_V3_VENUE,
  knownMainnetTradingAddresses,
  knownTestnetTradingAddresses,
  venueRouter,
  type TradingVenueId,
} from "@/lib/trading/chains";
import { MAINNET_EXECUTION_ENABLED } from "./gates";
import {
  addressesMatchAllowlist,
  isUnlimitedApproval,
  testnetSwapAmountAllowed,
  testnetWethInputRequired,
} from "@/lib/trading/safety/testnet-policy";
import type { SwapQuote, UnsignedTransaction } from "./types";

const OFFICIAL_V2_ROUTER_ABI = [
  {
    type: "function",
    name: "swapExactTokensForTokens",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amountIn", type: "uint256" },
      { name: "amountOutMin", type: "uint256" },
      { name: "path", type: "address[]" },
      { name: "to", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "amounts", type: "uint256[]" }],
  },
] as const;

export function prepareErc20Approval(input: {
  chainId: number;
  token: Address;
  spender: Address;
  amount: bigint;
  swapAmount: bigint;
}): UnsignedTransaction {
  if (input.chainId === TESTNET_TRADING_CHAIN_ID && knownMainnetTradingAddresses().includes(input.spender.toLowerCase())) {
    throw new Error("Mainnet contracts cannot be approved on Robinhood testnet.");
  }
  if (input.chainId === MAINNET_TRADING_CHAIN_ID && knownTestnetTradingAddresses().includes(input.spender.toLowerCase())) {
    throw new Error("Testnet contracts cannot be approved on Robinhood mainnet.");
  }
  if (input.amount <= 0n || input.swapAmount <= 0n) {
    throw new Error("ERC-20 approvals must use a positive exact amount.");
  }
  if (isUnlimitedApproval(input.amount) || isUnlimitedApproval(input.swapAmount)) {
    throw new Error("Unlimited ERC-20 approvals are forbidden.");
  }
  if (input.amount !== input.swapAmount) {
    throw new Error("ERC-20 approval amount must equal the intended swap amount.");
  }
  return {
    chainId: input.chainId,
    to: input.token,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [input.spender, input.amount],
    }),
    value: 0n,
    label: "Approve token",
  };
}

export function quoteMinOut(quotedOut: bigint, slippageBps: bigint): bigint {
  return amountOutMinimum(quotedOut, slippageBps);
}

export function prepareSwapTransaction(input: {
  chainId: number;
  venueId: TradingVenueId;
  recipient: Address;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  quotedOut: bigint;
  slippageBps: bigint;
  deadline: bigint;
  curve?: Address | null;
  router?: Address | null;
  pool?: Address | null;
  fee?: number;
  side: "buy" | "sell";
}): { quote: SwapQuote; swap: UnsignedTransaction } {
  if (input.chainId === MAINNET_TRADING_CHAIN_ID && MAINNET_EXECUTION_ENABLED === false) {
    throw new Error("Mainnet execution is disabled.");
  }
  const minOut = quoteMinOut(input.quotedOut, input.slippageBps);
  const quote: SwapQuote = {
    chainId: input.chainId,
    venueId: input.venueId,
    amountIn: input.amountIn,
    amountOut: input.quotedOut,
    minOut,
    expiresAt: Number(input.deadline) * 1000,
  };

  if (input.venueId === "pairfi-native") {
    if (input.chainId !== TESTNET_TRADING_CHAIN_ID) {
      throw new Error("PairFi native curve execution is configured only for Robinhood testnet.");
    }
    if (!input.curve) throw new Error("Bonding curve address is required.");
    const data =
      input.side === "buy"
        ? encodeFunctionData({
            abi: BondingCurveAbi,
            functionName: "buy",
            args: [input.amountIn, minOut, input.deadline],
          })
        : encodeFunctionData({
            abi: BondingCurveAbi,
            functionName: "sell",
            args: [input.amountIn, minOut, input.deadline],
          });
    return {
      quote,
      swap: { chainId: input.chainId, to: input.curve, data, value: 0n, label: input.side === "buy" ? "Curve buy" : "Curve sell" },
    };
  }

  if (input.venueId === "pairfi-test-v2" || input.venueId === "uniswap-v2") {
    if (input.venueId === "pairfi-test-v2" && input.chainId !== TESTNET_TRADING_CHAIN_ID) {
      throw new Error("PairFi mock V2 execution is configured only for Robinhood testnet.");
    }
    if (input.venueId === "uniswap-v2" && input.chainId !== MAINNET_TRADING_CHAIN_ID) {
      throw new Error("Official Uniswap V2 execution is configured only for Robinhood mainnet.");
    }
    const expectedRouter = venueRouter(input.chainId, input.venueId);
    if (!expectedRouter) throw new Error("V2 router address is required.");
    if (input.router && input.router.toLowerCase() !== expectedRouter.toLowerCase()) {
      throw new Error("The V2 router does not belong to the selected chain.");
    }
    const data = encodeFunctionData({
      abi: input.venueId === "uniswap-v2" ? OFFICIAL_V2_ROUTER_ABI : MockUniswapV2RouterAbi,
      functionName: "swapExactTokensForTokens",
      args: [input.amountIn, minOut, [input.tokenIn, input.tokenOut], input.recipient, input.deadline],
    });
    return {
      quote,
      swap: { chainId: input.chainId, to: expectedRouter, data, value: 0n, label: "V2 swap" },
    };
  }

  if (input.venueId === "uniswap-v3") {
    if (input.chainId !== TESTNET_TRADING_CHAIN_ID) {
      throw new Error("Uniswap V3 execution is configured only for Robinhood testnet.");
    }
    const expectedRouter = venueRouter(input.chainId, input.venueId);
    if (!expectedRouter) throw new Error("V3 router address is required.");
    if (input.router && input.router.toLowerCase() !== expectedRouter.toLowerCase()) {
      throw new Error("The V3 router does not belong to Robinhood testnet.");
    }
    if (input.deadline <= 0n) {
      throw new Error("V3 swaps require a deadline enforced by SwapRouter02 multicall.");
    }
    if (!testnetWethInputRequired(input.tokenIn)) {
      throw new Error("Uniswap V3 unsigned preparation requires allowlisted V3 WETH input.");
    }
    if (!testnetSwapAmountAllowed(input.amountIn, input.tokenIn)) {
      throw new Error("Uniswap V3 unsigned preparation is limited to 0.0001 WETH.");
    }
    const router = expectedRouter;
    const fee = input.fee ?? TESTNET_V3_VENUE.fee;
    const pool = input.pool ?? TESTNET_V3_VENUE.pool;
    if (
      input.tokenOut.toLowerCase() !== TESTNET_V3_VENUE.token.toLowerCase() ||
      fee !== TESTNET_V3_VENUE.fee ||
      pool.toLowerCase() !== TESTNET_V3_VENUE.pool.toLowerCase() ||
      !addressesMatchAllowlist({
        chainId: input.chainId,
        pool,
        router: input.router ?? router,
        tokenIn: input.tokenIn,
        tokenOut: input.tokenOut,
        fee,
      })
    ) {
      throw new Error("Uniswap V3 unsigned preparation is limited to the documented 46630 WETH/tUSDG 500 pool.");
    }
    const swapData = encodeFunctionData({
      abi: V3_ROUTER_ABI,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: input.tokenIn,
          tokenOut: input.tokenOut,
          fee,
          recipient: input.recipient,
          amountIn: input.amountIn,
          amountOutMinimum: minOut,
          sqrtPriceLimitX96: 0n,
        },
      ],
    });
    const data = encodeFunctionData({
      abi: V3_ROUTER_ABI,
      functionName: "multicall",
      args: [input.deadline, [swapData]],
    });
    return {
      quote: { ...quote, pool: TESTNET_V3_VENUE.pool },
      swap: { chainId: input.chainId, to: router, data, value: 0n, label: "V3 swap" },
    };
  }

  throw new Error("V4 unsigned preparation stays on the existing V4 routing helpers and is not enabled here.");
}

export function encodeCall(to: Address, data: Hex, chainId: number, label: string): UnsignedTransaction {
  return { chainId, to, data, value: 0n, label };
}
