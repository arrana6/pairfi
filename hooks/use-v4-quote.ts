"use client";

import { activeChain } from "@/lib/chain/config";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import type { V4ExecutionGate } from "@/lib/trading/v4";
import { quoteValidatedExactInput } from "@/lib/trading/v4";

export function useV4ExactInputQuote(params: {
  enabled: boolean;
  gate: V4ExecutionGate;
  tokenIn?: Address;
  amountIn: bigint | null;
}) {
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const { address } = useAccount();
  const ready = params.enabled && params.gate.ok && !!params.tokenIn && !!params.amountIn && params.amountIn > 0n && !!publicClient;

  return useQuery({
    queryKey: [
      "v4-quote",
      params.gate.ok ? params.gate.route.poolId : "blocked",
      params.tokenIn,
      params.amountIn?.toString() ?? "0",
      address,
    ],
    enabled: ready,
    refetchInterval: 5_000,
    queryFn: async () => {
      if (!publicClient || !params.gate.ok || !params.tokenIn || !params.amountIn) {
        throw new Error("V4 quote is not ready.");
      }
      return quoteValidatedExactInput({
        client: publicClient,
        gate: params.gate,
        tokenIn: params.tokenIn,
        amountIn: params.amountIn,
        account: address,
      });
    },
  });
}
