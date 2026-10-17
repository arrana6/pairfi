"use client";

import { useCallback, useState } from "react";
import { usePublicClient } from "wagmi";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import type { Hash } from "viem";
import { activeChain } from "@/lib/chain/config";
import { executeWriteSteps, type TxState, type WriteStep } from "@/lib/tx/execute-writes";

export type { TxStage, TxState, WriteStep } from "@/lib/tx/execute-writes";

/**
 * Drives every blockchain transaction through the same lifecycle:
 * preparing → wallet confirmation → submitting → pending → confirmed | failed.
 * Simulates before sending so contract reverts surface as readable messages before the wallet opens.
 * Hosted Preview refuses Launch, Buy, Sell, graduation, and secondary-pair writes before any RPC.
 */
export function useTransaction() {
  const { address, walletClient, getSigningClient } = useTransactionWallet();
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const [state, setState] = useState<TxState>({ stage: "idle" });

  const reset = useCallback(() => setState({ stage: "idle" }), []);

  const run = useCallback(
    (steps: WriteStep[], onConfirmed?: (hash: Hash, stepIndex: number) => void | Promise<void>): Promise<Hash | null> =>
      executeWriteSteps({
        address,
        walletClient,
        publicClient,
        getSigningClient,
        steps,
        onConfirmed,
        setState,
      }),
    [address, walletClient, publicClient, getSigningClient],
  );

  return { state, run, reset, busy: ["preparing", "wallet", "submitting", "pending"].includes(state.stage) };
}
