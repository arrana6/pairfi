"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePublicClient } from "wagmi";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import { activeChain } from "@/lib/chain/config";
import { browserTxRecordStore } from "@/lib/tx/confirmation";
import { retryIndexingById } from "@/lib/tx/execute-writes";
import { buildHistory, reconcileSessionRecords, receiptReaderFrom, type TxHistoryEntry } from "@/lib/tx/history";

/**
 * Saved-transaction history for the authenticated account on the active chain.
 * Reconciles pending/unknown/unverified records on mount and whenever the account or connection changes, through a
 * receipt-only reader. It never signs, simulates or submits. Indexing retry runs only via an allowlisted callback id.
 */
export function useTxHistory(options: { indexingCallbackId?: string } = {}) {
  const { address, isConnected } = useTransactionWallet();
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const [entries, setEntries] = useState<TxHistoryEntry[]>([]);
  const [reconciling, setReconciling] = useState(false);
  const generation = useRef(0);
  const account = isConnected && address ? address.toLowerCase() : null;

  const refresh = useCallback(async () => {
    const run = ++generation.current;
    const store = browserTxRecordStore();
    if (!account) {
      setEntries([]);
      return;
    }
    setEntries(buildHistory(store, activeChain.id, account));
    setReconciling(true);
    try {
      const next = await reconcileSessionRecords({ chainId: activeChain.id, account, store, reader: receiptReaderFrom(publicClient) });
      if (run === generation.current) setEntries(next); // ignore results for a previous account/chain
    } catch {
      /* reconciliation is best effort; records stay pending/unverified */
    } finally {
      if (run === generation.current) setReconciling(false);
    }
  }, [account, publicClient]);

  // On mount and whenever the authenticated account or receipt client changes (e.g. wallet reconnect).
  useEffect(() => {
    let cancelled = false;
    const run = ++generation.current;
    reconcileSessionRecords({ chainId: activeChain.id, account, store: browserTxRecordStore(), reader: receiptReaderFrom(publicClient) })
      .then((next) => {
        if (!cancelled && run === generation.current) setEntries(next);
      })
      .catch(() => {
        /* best effort; records stay pending/unverified */
      });
    return () => {
      cancelled = true;
    };
  }, [account, publicClient]);

  const retryIndexing = useCallback(
    async (hash: string) => {
      const entry = entries.find((e) => e.hash === hash.toLowerCase());
      if (!entry || !options.indexingCallbackId || entry.display !== "confirmed") return "not_allowed" as const;
      const result = await retryIndexingById(entry.record, options.indexingCallbackId, { store: browserTxRecordStore() });
      setEntries(buildHistory(browserTxRecordStore(), activeChain.id, account));
      return result;
    },
    [entries, options.indexingCallbackId, account],
  );

  return { entries, reconciling, refresh, retryIndexing };
}
