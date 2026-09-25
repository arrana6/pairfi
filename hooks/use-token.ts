"use client";

import { activeChain } from "@/lib/chain/config";

import { erc20Abi, type Address } from "viem";
import { useAccount, useReadContract, useReadContracts } from "wagmi";
import { Permit2Abi } from "@/lib/abis/Permit2";

export function useTokenBalance(token: Address | undefined, owner?: Address) {
  const { address } = useAccount();
  const who = owner ?? address;
  return useReadContract({
    chainId: activeChain.id,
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
    chainId: activeChain.id,
    address: token,
    abi: erc20Abi,
    functionName: "allowance",
    args: address && spender ? [address, spender] : undefined,
    query: { enabled: Boolean(token && spender && address), refetchInterval: 6_000 },
  });
}

export function usePermit2Allowance(
  permit2: Address | undefined,
  token: Address | undefined,
  spender: Address | undefined,
) {
  const { address } = useAccount();
  return useReadContract({
    chainId: activeChain.id,
    address: permit2,
    abi: Permit2Abi,
    functionName: "allowance",
    args: address && token && spender ? [address, token, spender] : undefined,
    query: { enabled: Boolean(permit2 && token && spender && address), refetchInterval: 6_000 },
  });
}

export function useTokenMeta(token: Address | undefined) {
  return useReadContracts({
    contracts: token
      ? [
          { chainId: activeChain.id, address: token, abi: erc20Abi, functionName: "symbol" },
          { chainId: activeChain.id, address: token, abi: erc20Abi, functionName: "decimals" },
          { chainId: activeChain.id, address: token, abi: erc20Abi, functionName: "name" },
        ]
      : [],
    query: { enabled: Boolean(token), staleTime: 60_000 },
  });
}
