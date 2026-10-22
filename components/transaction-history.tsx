"use client";

import { ExplorerLink } from "@/components/explorer-link";
import { Button } from "@/components/ui/button";
import { useTxHistory } from "@/hooks/use-tx-history";
import type { TxHistoryEntry } from "@/lib/tx/history";

const LABEL: Record<TxHistoryEntry["display"], string> = {
  confirmed: "Confirmed",
  reverted: "Reverted",
  pending: "Pending",
  unknown: "Status unknown",
  replaced: "Replaced",
  unverified: "Saved, not yet verified",
};

/** Saved transactions for the connected account on the active chain. Shows indexing delays and replacements truthfully. */
export function TransactionHistory({ indexingCallbackId }: { indexingCallbackId?: string }) {
  const { entries, status, retryIndexing } = useTxHistory({ indexingCallbackId });
  if (entries.length === 0) return null;
  return (
    <div className="rounded-md border bg-card/60 p-3 text-sm">
      <div className="mb-2 font-medium">Recent transactions
        {status === "loading" ? " · checking…" : ""}
        {status === "partial" ? " · some receipts could not be checked; showing saved status" : ""}
        {status === "unavailable" ? " · receipts unavailable; showing saved, unverified status" : ""}</div>
      <ul className="space-y-2">
        {entries.map((e) => (
          <li key={e.hash} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {e.label}: {LABEL[e.display]}
              {e.display === "confirmed" && e.indexing !== "indexed" ? " (PairFi is still indexing the result)" : ""}
              {e.replacedBy ? " → replaced by a newer transaction" : ""}
            </span>
            <span className="flex items-center gap-2">
              <ExplorerLink value={e.hash} kind="tx" label="Explorer" />
              {e.display === "confirmed" && e.indexing === "delayed" && indexingCallbackId && (
                <Button size="xs" variant="outline" onClick={() => void retryIndexing(e.hash)}>
                  Retry indexing
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
