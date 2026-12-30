"use client";

import { useMemo } from "react";
import { usePublicClient } from "wagmi";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import { useTxHistoryCore, type TxHistoryReconcile, type TxHistoryRetry } from "@/hooks/use-tx-history-core";
import { activeChain } from "@/lib/chain/config";
import { browserTxRecordStore, subscribeTxRecords } from "@/lib/tx/confirmation";
import { retryIndexingById } from "@/lib/tx/execute-writes";
import { reconcileSessionRecordsDetailed, receiptReaderFrom } from "@/lib/tx/history";

const reconcile: TxHistoryReconcile = (input) => reconcileSessionRecordsDetailed(input);
const retry: TxHistoryRetry = (record, callbackId, opts) => retryIndexingById(record, callbackId, opts);

/**
 * Saved-transaction history for the connected account on the active chain only. Records load immediately as hints and
 * are reconciled through a receipt-only reader. It never signs, simulates or submits. Indexing retry runs only via an
 * allowlisted callback id, after re-verifying the current account and chain.
 */
export function useTxHistory(options: { indexingCallbackId?: string } = {}) {
  const { address, isConnected, chainId } = useTransactionWallet();
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const account = isConnected && address ? address.toLowerCase() : null;
  // History is shown only while the wallet is on the active chain; another chain shows nothing rather than stale rows.
  const onChain = chainId === activeChain.id;
  const scope = useMemo(() => (account && onChain ? { account, chainId: activeChain.id } : null), [account, onChain]);
  const reader = useMemo(() => receiptReaderFrom(publicClient), [publicClient]);
  const store = useMemo(() => browserTxRecordStore(), []);
  return useTxHistoryCore({ scope, store, reader, reconcile, retry, indexingCallbackId: options.indexingCallbackId, subscribe: subscribeTxRecords });
}
