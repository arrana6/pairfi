"use client";

import { useCallback, useState } from "react";
import { useAccount, usePublicClient, useSwitchChain, useWalletClient } from "wagmi";
import type { Abi, Address, Hash, ContractFunctionArgs, ContractFunctionName } from "viem";
import { activeChain } from "@/lib/chain/config";
import { isProtocolConfigured, protocolNotReadyReason, ZERO_ADDRESS } from "@/lib/chain/addresses";
import { humanizeError } from "@/lib/errors";

export type TxStage = "idle" | "preparing" | "wallet" | "submitting" | "pending" | "confirmed" | "failed";

export type TxState = {
  stage: TxStage;
  hash?: Hash;
  error?: string;
  label?: string;
};

export type WriteStep<TAbi extends Abi = Abi> = {
  label: string;
  address: Address;
  abi: TAbi;
  functionName: ContractFunctionName<TAbi, "nonpayable" | "payable">;
  args?: ContractFunctionArgs<TAbi, "nonpayable" | "payable", ContractFunctionName<TAbi, "nonpayable" | "payable">>;
  value?: bigint;
  /** Skip this step when it is not needed (e.g. allowance already sufficient). */
  skip?: () => Promise<boolean>;
};

/**
 * Drives every blockchain transaction through the same lifecycle:
 * preparing → wallet confirmation → submitting → pending → confirmed | failed.
 * Simulates before sending so contract reverts surface as readable messages before the wallet opens.
 */
export function useTransaction() {
  const { address, chainId } = useAccount();
  const { data: walletClient } = useWalletClient();
  const publicClient = usePublicClient();
  const { switchChainAsync } = useSwitchChain();
  const [state, setState] = useState<TxState>({ stage: "idle" });

  const reset = useCallback(() => setState({ stage: "idle" }), []);

  const run = useCallback(
    async (steps: WriteStep[], onConfirmed?: (hash: Hash, stepIndex: number) => void | Promise<void>): Promise<Hash | null> => {
      if (!address || !walletClient || !publicClient) {
        setState({ stage: "failed", error: "Connect your wallet first." });
        return null;
      }
      const notReady = protocolNotReadyReason(activeChain.id);
      if (notReady || !isProtocolConfigured) {
        setState({ stage: "failed", error: notReady ?? protocolNotReadyReason(activeChain.id) ?? "PairFi contracts are not configured." });
        return null;
      }
      for (const step of steps) {
        if (!step.address || step.address === ZERO_ADDRESS) {
          setState({
            stage: "failed",
            error: `A required contract address is missing for "${step.label}". Refusing to send a transaction on the wrong or unconfigured chain.`,
          });
          return null;
        }
      }
      let lastHash: Hash | null = null;
      try {
        if (chainId !== activeChain.id) {
          setState({ stage: "preparing", label: `Switching to ${activeChain.name}` });
          try {
            await switchChainAsync({ chainId: activeChain.id });
          } catch {
            await walletClient.request({
              method: "wallet_addEthereumChain",
              params: [
                {
                  chainId: `0x${activeChain.id.toString(16)}`,
                  chainName: activeChain.name,
                  nativeCurrency: {
                    name: activeChain.nativeCurrency.name,
                    symbol: activeChain.nativeCurrency.symbol,
                    decimals: activeChain.nativeCurrency.decimals,
                  },
                  rpcUrls: [...activeChain.rpcUrls.default.http],
                  blockExplorerUrls: activeChain.blockExplorers?.default.url
                    ? [activeChain.blockExplorers.default.url]
                    : undefined,
                },
              ],
            });
          }
          const walletChain = await walletClient.getChainId();
          if (walletChain !== activeChain.id) {
            throw new Error(
              `Wallet is on chain ${walletChain}, but PairFi is configured for ${activeChain.name} (${activeChain.id}). Switch networks and try again.`,
            );
          }
        }
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i];
          if (step.skip && (await step.skip())) continue;

          setState({ stage: "preparing", label: step.label });
          const { request } = await publicClient.simulateContract({
            account: address,
            address: step.address,
            abi: step.abi,
            functionName: step.functionName,
            args: step.args as readonly unknown[] | undefined,
            value: step.value,
            chain: activeChain,
          } as never);

          setState({ stage: "wallet", label: step.label });
          const hash = await walletClient.writeContract({ ...(request as object), chain: activeChain } as never);
          lastHash = hash;
          setState({ stage: "pending", hash, label: step.label });
          const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
          if (receipt.status !== "success") {
            throw new Error("Transaction reverted on-chain.");
          }
          await onConfirmed?.(hash, i);
        }
        setState({ stage: "confirmed", hash: lastHash ?? undefined, label: steps[steps.length - 1]?.label });
        return lastHash;
      } catch (err) {
        setState({ stage: "failed", error: humanizeError(err), hash: lastHash ?? undefined });
        return null;
      }
    },
    [address, walletClient, publicClient, chainId, switchChainAsync],
  );

  return { state, run, reset, busy: ["preparing", "wallet", "submitting", "pending"].includes(state.stage) };
}
