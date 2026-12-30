/**
 * Session transaction history and refresh reconciliation.
 * Read-only by construction: the only chain access is a ReceiptReader exposing getTransactionReceipt. This module
 * never simulates, signs, submits, or touches a wallet client.
 */
import type { Hash } from "viem";
import { sessionVerification, type IndexingStatus, type RawReceipt, type TxRecord, type TxRecordStore } from "@/lib/tx/confirmation";
import { reconcileTransaction } from "@/lib/tx/execute-writes";

export type ReceiptReader = { getTransactionReceipt(args: { hash: Hash }): Promise<RawReceipt | null> };

/** Narrow any client to a receipt-only reader; nothing else on the client is reachable through the result. */
export function receiptReaderFrom(client: { getTransactionReceipt: (args: { hash: Hash }) => Promise<unknown> } | null | undefined): ReceiptReader | null {
  if (!client) return null;
  const read = client.getTransactionReceipt.bind(client);
  return Object.freeze({ getTransactionReceipt: async ({ hash }: { hash: Hash }) => (await read({ hash })) as RawReceipt | null });
}

export type HistoryDisplay = "confirmed" | "reverted" | "pending" | "unknown" | "replaced" | "unverified";
export type TxHistoryEntry = {
  hash: string;
  label: string;
  chainId: number;
  account: string;
  display: HistoryDisplay;
  /** True only when this session verified the receipt; stored records are hints until then. */
  verified: boolean;
  indexing?: IndexingStatus;
  replacedBy?: string;
  replaces?: string;
  updatedAt: string;
  record: TxRecord;
};

/** Build history for one chain + account only. Stored confirmed/reverted rows show as "unverified" until verified. */
export function buildHistory(store: TxRecordStore | null, chainId: number, account: string | null | undefined): TxHistoryEntry[] {
  if (!store || !account) return [];
  let rows: TxRecord[] = [];
  try {
    rows = store.list(chainId, account);
  } catch {
    rows = [];
  }
  return rows
    .filter((r) => r.chainId === chainId && r.account.toLowerCase() === account.toLowerCase())
    .map((r) => {
      const verified = sessionVerification(r.chainId, r.account, r.hash);
      const display: HistoryDisplay =
        r.chainStatus === "replaced"
          ? "replaced"
          : verified && verified === r.chainStatus
            ? verified
            : r.chainStatus === "pending" || r.chainStatus === "unknown"
              ? r.chainStatus
              : "unverified";
      return {
        hash: r.hash,
        label: r.label,
        chainId: r.chainId,
        account: r.account,
        display,
        verified: display === "confirmed" || display === "reverted",
        indexing: display === "confirmed" ? r.indexing : undefined,
        replacedBy: r.replacedBy,
        replaces: r.replaces,
        updatedAt: r.updatedAt,
        record: r,
      };
    });
}

/**
 * Reconcile saved records for the current account and active chain only (pending, unknown, and stored outcomes not
 * yet verified this session), then return the history. Records for other accounts or chains are never read here.
 */
export async function reconcileSessionRecords(input: {
  chainId: number;
  account: string | null | undefined;
  store: TxRecordStore | null;
  reader: ReceiptReader | null;
  now?: () => Date;
}): Promise<TxHistoryEntry[]> {
  return (await reconcileSessionRecordsDetailed(input)).entries;
}

/**
 * Same as reconcileSessionRecords, but every record is looked up independently (Promise.allSettled): one failed receipt
 * lookup never blocks the others. `failed` lists hashes whose lookup failed this run; those keep their stored hint and
 * an RPC failure is never turned into a revert. Confirmed/reverted still require a matching receipt (hash + from).
 */
export async function reconcileSessionRecordsDetailed(input: {
  chainId: number;
  account: string | null | undefined;
  store: TxRecordStore | null;
  reader: ReceiptReader | null;
  now?: () => Date;
}): Promise<{ entries: TxHistoryEntry[]; failed: string[] }> {
  const { chainId, account, store, reader } = input;
  if (!account || !store) return { entries: [], failed: [] };
  const failed = new Set<string>();
  if (reader) {
    const getReceipt = async (hash: string) => {
      try {
        return await reader.getTransactionReceipt({ hash: hash as Hash });
      } catch (err) {
        // viem throws TransactionReceiptNotFoundError while a tx is not yet mined: that is pending, not a failure.
        if ((err as { name?: string } | null)?.name === "TransactionReceiptNotFoundError") return null;
        failed.add(hash.toLowerCase());
        throw err;
      }
    };
    const open = buildHistory(store, chainId, account).filter((entry) => entry.display !== "replaced" && !entry.verified);
    const settled = await Promise.allSettled(open.map((entry) => reconcileTransaction(entry.record, { chainId, account }, getReceipt, { store, now: input.now })));
    settled.forEach((s, i) => {
      if (s.status === "rejected") failed.add(open[i].hash.toLowerCase());
    });
  }
  return { entries: buildHistory(store, chainId, account), failed: [...failed] };
}
