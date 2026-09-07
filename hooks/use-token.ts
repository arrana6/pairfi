"use client";

import { erc20Abi, type Address } from "viem";
import { useAccount, useReadContract, useReadContracts } from "wagmi";

export function useTokenBalance(token: Address | undefined, owner?: Address) {
  const { address } = useAccount();
  const who = owner ?? address;
  return useReadContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: who ? [who] : undefined,
    query: { enabled: Boolean(token && who), refetchInterval: 6_000 },
  });
}

export function useAllowance(token: Address | undefined, spender: Address | undefined) {
  const { address } = useAccount();
  return useReadContract({
    address: token,
    abi: erc20Abi,
    functionName: "allowance",
    args: address && spender ? [address, spender] : undefined,
    query: { enabled: Boolean(token && spender && address), refetchInterval: 6_000 },
  });
}

export function useTokenMeta(token: Address | undefined) {
  return useReadContracts({
    contracts: token
      ? [
          { address: token, abi: erc20Abi, functionName: "symbol" },
          { address: token, abi: erc20Abi, functionName: "decimals" },
          { address: token, abi: erc20Abi, functionName: "name" },
        ]
      : [],
    query: { enabled: Boolean(token), staleTime: 60_000 },
  });
}
