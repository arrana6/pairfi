import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { UniversalRouterAbi } from "@/lib/abis/UniversalRouter";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import {
  isUniswapV4InfrastructureConfigured,
  uniswapV4Infrastructure,
  type UniswapV4Infrastructure,
} from "@/lib/chain/uniswap";
import {
  V4_FEATURE_DISABLED,
  V4_UNSUPPORTED_ROUTER,
  V4_WRONG_CHAIN,
} from "./constants";
import { encodeExactInputSingle } from "./encode";
import { quoteExactInputSingle, type V4ExactInputQuote } from "./quote";
import {
  otherCurrency,
  reconstructPoolKey,
  zeroForOne,
  type V4RoutingBlocked,
  type V4RoutingInput,
  type V4RoutingReady,
} from "./pool-key";
import { amountOutMinimum } from "./slippage";

export type V4ExecutionGate =
  | { ok: true; route: V4RoutingReady; infra: UniswapV4Infrastructure }
  | {
      ok: false;
      code: "FEATURE_DISABLED" | "WRONG_CHAIN" | "UNSUPPORTED_ROUTER" | V4RoutingBlocked["code"];
      message: string;
    };

export function validateV4Execution(params: {
  enabled: boolean;
  chainId: number;
  input: V4RoutingInput;
}): V4ExecutionGate {
  if (!params.enabled) return { ok: false, code: "FEATURE_DISABLED", message: V4_FEATURE_DISABLED };
  if (params.chainId !== ROBINHOOD_CHAIN_ID) {
    return { ok: false, code: "WRONG_CHAIN", message: V4_WRONG_CHAIN };
  }
  const infra = uniswapV4Infrastructure(params.chainId);
  if (!isUniswapV4InfrastructureConfigured(infra) || !infra) {
    return { ok: false, code: "UNSUPPORTED_ROUTER", message: V4_UNSUPPORTED_ROUTER };
  }
  const route = reconstructPoolKey(params.input);
  if (!route.ok) return route;
  return { ok: true, route, infra };
}

export function v4Erc20Spender(infra: UniswapV4Infrastructure): Address {
  return infra.permit2;
}

export function v4SwapSpender(infra: UniswapV4Infrastructure): Address {
  return infra.universalRouter;
}

export async function quoteValidatedExactInput(params: {
  client: PublicClient;
  gate: Extract<V4ExecutionGate, { ok: true }>;
  tokenIn: Address;
  amountIn: bigint;
  account?: Address;
}): Promise<V4ExactInputQuote> {
  const tokenIn = getAddress(params.tokenIn);
  const zfo = zeroForOne(params.gate.route.poolKey, tokenIn);
  const quoted = await quoteExactInputSingle(params.client, params.gate.infra.quoter, {
    poolKey: params.gate.route.poolKey,
    zeroForOne: zfo,
    amountIn: params.amountIn,
    account: params.account,
  });
  return { ...quoted, poolId: params.gate.route.poolId };
}

export function buildExactInputSwap(params: {
  route: V4RoutingReady;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  quotedOut: bigint;
  slippageBps: bigint;
  nowSeconds: bigint;
  deadlineSeconds: bigint;
}): { commands: Hex; inputs: Hex[]; deadline: bigint; amountOutMinimum: bigint } {
  const minOut = amountOutMinimum(params.quotedOut, params.slippageBps);
  const tokenIn = getAddress(params.tokenIn);
  const tokenOut = getAddress(params.tokenOut);
  if (tokenOut !== otherCurrency(params.route.poolKey, tokenIn)) {
    throw new Error("Output token is not the other currency in this V4 pool.");
  }
  const encoded = encodeExactInputSingle({
    poolKey: params.route.poolKey,
    zeroForOne: zeroForOne(params.route.poolKey, tokenIn),
    amountIn: params.amountIn,
    amountOutMinimum: minOut,
    tokenIn,
    tokenOut,
    deadline: params.nowSeconds + params.deadlineSeconds,
  });
  return { ...encoded, amountOutMinimum: minOut };
}

export async function simulateExactInputSwap(params: {
  client: PublicClient;
  infra: UniswapV4Infrastructure;
  account: Address;
  commands: Hex;
  inputs: Hex[];
  deadline: bigint;
}): Promise<void> {
  await params.client.simulateContract({
    account: params.account,
    address: params.infra.universalRouter,
    abi: UniversalRouterAbi,
    functionName: "execute",
    args: [params.commands, params.inputs, params.deadline],
  });
}

export function routingInputFromMarket(market: {
  base?: { address?: string | null };
  quote?: { address?: string | null; decimals?: number | null };
  v4?: V4RoutingInput["v4"];
  baseDecimals?: number | null;
}): V4RoutingInput {
  return {
    baseToken: market.base?.address,
    quoteToken: market.quote?.address,
    baseDecimals: market.baseDecimals ?? 18,
    quoteDecimals: market.quote?.decimals,
    v4: market.v4,
  };
}
