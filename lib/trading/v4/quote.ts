import type { Address, PublicClient } from "viem";
import { V4QuoterAbi } from "@/lib/abis/V4Quoter";
import type { V4PoolKey } from "./pool-key";

export type V4ExactInputQuote = {
  amountIn: bigint;
  amountOut: bigint;
  gasEstimate: bigint;
  zeroForOne: boolean;
  poolId: `0x${string}`;
};

export async function quoteExactInputSingle(
  client: PublicClient,
  quoter: Address,
  params: {
    poolKey: V4PoolKey;
    zeroForOne: boolean;
    amountIn: bigint;
    hookData?: `0x${string}`;
    account?: Address;
  },
): Promise<V4ExactInputQuote> {
  if (params.amountIn <= 0n || params.amountIn > (1n << 128n) - 1n) {
    throw new Error("Invalid quote input amount.");
  }
  const { result } = await client.simulateContract({
    address: quoter,
    abi: V4QuoterAbi,
    functionName: "quoteExactInputSingle",
    args: [
      {
        poolKey: params.poolKey,
        zeroForOne: params.zeroForOne,
        exactAmount: params.amountIn,
        hookData: params.hookData ?? "0x",
      },
    ],
    ...(params.account ? { account: params.account } : {}),
  });
  const [amountOut, gasEstimate] = result;
  if (amountOut === 0n) throw new Error("Quoter returned zero output.");
  return {
    amountIn: params.amountIn,
    amountOut,
    gasEstimate,
    zeroForOne: params.zeroForOne,
    poolId: "0x",
  };
}
