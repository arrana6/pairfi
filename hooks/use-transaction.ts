"use client";

import { useCallback, useState } from "react";
import { usePublicClient } from "wagmi";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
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
  const { address, walletClient, getSigningClient } = useTransactionWallet();
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const [state, setState] = useState<TxState>({ stage: "idle" });

  const reset = useCallback(() => setState({ stage: "idle" }), []);

  const run = useCallback(
    async (steps: WriteStep[], onConfirmed?: (hash: Hash, stepIndex: number) => void | Promise<void>): Promise<Hash | null> => {
      if (!address || !walletClient || !publicClient) {
        setState({ stage: "failed", error: "Sign in or connect your wallet first." });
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
        setState({ stage: "preparing", label: `Checking wallet on ${activeChain.name}` });
        await getSigningClient(address, true);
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

          const signer = await getSigningClient(address);
          setState({ stage: "wallet", label: step.label });
          const hash = await signer.writeContract({ ...(request as object), chain: activeChain } as never);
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
        const message = humanizeError(err);
        const rejected = /rejected in wallet/i.test(message);
        const simulated = !lastHash && !rejected;
        setState({
          stage: "failed",
          error: simulated
            ? message.startsWith("Transaction failed")
              ? "Transaction simulation failed. Refresh the quote and try again."
              : `Transaction simulation failed. ${message}`
            : message,
          hash: lastHash ?? undefined,
        });
        return null;
      }
    },
    [address, walletClient, publicClient, getSigningClient],
  );

  return { state, run, reset, busy: ["preparing", "wallet", "submitting", "pending"].includes(state.stage) };
}
