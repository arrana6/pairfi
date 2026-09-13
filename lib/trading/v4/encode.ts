import { concatHex, encodeAbiParameters, toHex, type Address, type Hex } from "viem";
import { UR_COMMAND, V4_ACTION } from "./constants";
import type { V4PoolKey } from "./pool-key";

const exactInputSingleType = {
  type: "tuple",
  components: [
    {
      name: "poolKey",
      type: "tuple",
      components: [
        { name: "currency0", type: "address" },
        { name: "currency1", type: "address" },
        { name: "fee", type: "uint24" },
        { name: "tickSpacing", type: "int24" },
        { name: "hooks", type: "address" },
      ],
    },
    { name: "zeroForOne", type: "bool" },
    { name: "amountIn", type: "uint128" },
    { name: "amountOutMinimum", type: "uint128" },
    { name: "minHopPriceX36", type: "uint256" },
    { name: "hookData", type: "bytes" },
  ],
} as const;

export type ExactInputSingleSwap = {
  poolKey: V4PoolKey;
  zeroForOne: boolean;
  amountIn: bigint;
  amountOutMinimum: bigint;
  tokenIn: Address;
  tokenOut: Address;
  deadline: bigint;
};

/**
 * Universal Router v2.1.1 exact-input single-pool ERC20 swap.
 * Commands: V4_SWAP.
 * Actions: SWAP_EXACT_IN_SINGLE + SETTLE_ALL + TAKE_ALL.
 * SETTLE_ALL pays from msgSender via Permit2 (V4SwapRouter._pay).
 * minHopPriceX36 = 0 skips the per-hop price check (valid in v2.1.1 V4Router).
 */
export function encodeExactInputSingle(swap: ExactInputSingleSwap): {
  commands: Hex;
  inputs: Hex[];
  deadline: bigint;
} {
  if (swap.amountIn <= 0n || swap.amountIn > (1n << 128n) - 1n) {
    throw new Error("Invalid exact-input amount.");
  }
  if (swap.amountOutMinimum <= 0n || swap.amountOutMinimum > (1n << 128n) - 1n) {
    throw new Error("Invalid minimum output.");
  }
  if (swap.deadline <= 0n) throw new Error("Deadline must be a Unix timestamp in seconds.");

  const actions = concatHex([
    toHex(V4_ACTION.SWAP_EXACT_IN_SINGLE, { size: 1 }),
    toHex(V4_ACTION.SETTLE_ALL, { size: 1 }),
    toHex(V4_ACTION.TAKE_ALL, { size: 1 }),
  ]);

  const swapParams = encodeAbiParameters(
    [exactInputSingleType],
    [
      {
        poolKey: swap.poolKey,
        zeroForOne: swap.zeroForOne,
        amountIn: swap.amountIn,
        amountOutMinimum: swap.amountOutMinimum,
        minHopPriceX36: 0n,
        hookData: "0x",
      },
    ],
  );
  const settleParams = encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }],
    [swap.tokenIn, swap.amountIn],
  );
  const takeParams = encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }],
    [swap.tokenOut, swap.amountOutMinimum],
  );
  const v4Input = encodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes[]" }],
    [actions, [swapParams, settleParams, takeParams]],
  );

  return {
    commands: toHex(UR_COMMAND.V4_SWAP, { size: 1 }),
    inputs: [v4Input],
    deadline: swap.deadline,
  };
}
