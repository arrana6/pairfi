"use client";

import { useCallback, useState } from "react";
import { useAccount, usePublicClient, useSwitchChain, useWalletClient } from "wagmi";
import type { Abi, Address, Hash, ContractFunctionArgs, ContractFunctionName } from "viem";
import { activeChain } from "@/lib/chain/config";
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
      let lastHash: Hash | null = null;
      try {
        if (chainId !== activeChain.id) {
          setState({ stage: "preparing", label: `Switching to ${activeChain.name}` });
          await switchChainAsync({ chainId: activeChain.id });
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
          const hash = await walletClient.writeContract(request as never);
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
