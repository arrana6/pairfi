"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { IndexingStatus, TxRecord, TxRecordChange, TxRecordStore } from "@/lib/tx/confirmation";
import { buildHistory, type ReceiptReader, type TxHistoryEntry } from "@/lib/tx/history";

export type TxHistoryScope = { account: string; chainId: number };
export type TxHistoryStatus = "idle" | "loading" | "ready" | "partial" | "unavailable";
export type TxHistoryReconcile = (input: {
  chainId: number;
  account: string;
  store: TxRecordStore | null;
  reader: ReceiptReader | null;
}) => Promise<{ entries: TxHistoryEntry[]; failed: string[] }>;
export type TxHistoryRetry = (record: TxRecord, callbackId: string, opts: { store: TxRecordStore | null }) => Promise<IndexingStatus | "not_allowed" | "unverified">;

type Snapshot = { key: string; entries: TxHistoryEntry[]; status: TxHistoryStatus; failed: string[] };

const scopeKey = (scope: TxHistoryScope | null) => (scope ? `${scope.chainId}:${scope.account.toLowerCase()}` : "");
const belongs = (e: TxHistoryEntry, scope: TxHistoryScope) => e.chainId === scope.chainId && e.account.toLowerCase() === scope.account.toLowerCase();

/**
 * Wallet-agnostic core of useTxHistory (dependencies injected so it can be mounted in tests).
 * - Rendered entries are always filtered to the current scope (account + chain) at render time.
 * - Saved records are shown immediately as hints (unverified/pending) while receipt-only reconciliation runs.
 * - Every async result carries the scope key and a request sequence; a result for an older request or scope is dropped.
 * - retryIndexing re-reads the current scope and record at call time before invoking any callback.
 */
export function useTxHistoryCore(input: {
  scope: TxHistoryScope | null;
  store: TxRecordStore | null;
  reader: ReceiptReader | null;
  reconcile: TxHistoryReconcile;
  retry: TxHistoryRetry;
  indexingCallbackId?: string;
  /** Record-write notifications (same tab and cross-tab). Changes for other accounts/chains are ignored. */
  subscribe?: (listener: (change: TxRecordChange) => void) => () => void;
}) {
  const { store, reader, reconcile, retry, indexingCallbackId, subscribe } = input;
  const account = input.scope?.account.toLowerCase() ?? null;
  const chainId = input.scope?.chainId ?? null;
  const scope = useMemo<TxHistoryScope | null>(() => (account && chainId !== null ? { account, chainId } : null), [account, chainId]);
  const key = scopeKey(scope);

  const [snapshot, setSnapshot] = useState<Snapshot>({ key: "", entries: [], status: "idle", failed: [] });
  const currentKey = useRef(key);
  const seq = useRef(0);
  useLayoutEffect(() => {
    currentKey.current = key; // committed scope; in-flight work compares against it before publishing
  }, [key]);

  // Hints for the current scope, computed synchronously so a switch never shows the previous scope's rows.
  const [version, setVersion] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` deliberately re-reads the store after a write
  const hints = useMemo(() => (scope ? buildHistory(store, scope.chainId, scope.account) : []), [scope, store, version]);

  /** Start one receipt-only reconciliation for `runScope`; publishes only if still the latest request for that scope. */
  const start = useCallback(
    (runScope: TxHistoryScope, runReader: ReceiptReader) => {
      const id = ++seq.current;
      const runKey = scopeKey(runScope);
      const fresh = () => id === seq.current && runKey === currentKey.current;
      return reconcile({ chainId: runScope.chainId, account: runScope.account, store, reader: runReader })
        .then((out) => {
          if (fresh()) setSnapshot({ key: runKey, entries: out.entries, status: out.failed.length ? "partial" : "ready", failed: out.failed });
        })
        .catch(() => {
          // Whole-run failure: keep stored hints, never invent an outcome.
          if (fresh()) setSnapshot({ key: runKey, entries: buildHistory(store, runScope.chainId, runScope.account), status: "unavailable", failed: [] });
        });
    },
    [store, reconcile],
  );

  // On mount and whenever account, chain or receipt reader changes (reconnect, switch).
  useEffect(() => {
    if (scope && reader) void start(scope, reader);
    else seq.current++; // invalidate any in-flight request
  }, [scope, reader, start]);

  // Hashes currently displayed for the committed scope; a write for a hash not in this set triggers reconciliation.
  const known = useRef<Set<string>>(new Set());

  // New or updated records (this tab or another tab) refresh the view for the current scope only.
  useEffect(() => {
    if (!subscribe || !scope) return;
    const runKey = scopeKey(scope);
    return subscribe((change) => {
      if (change.chainId !== scope.chainId || change.account.toLowerCase() !== scope.account) return;
      if (currentKey.current !== runKey) return;
      setVersion((v) => v + 1);
      setSnapshot((prev) => (prev.key === runKey ? { ...prev, entries: buildHistory(store, scope.chainId, scope.account) } : prev));
      if (reader && !known.current.has(change.hash.toLowerCase())) void start(scope, reader);
    });
  }, [subscribe, scope, store, reader, start]);

  const refresh = useCallback(async () => {
    if (!scope || !reader) return;
    setSnapshot({ key, entries: buildHistory(store, scope.chainId, scope.account), status: "loading", failed: [] });
    await start(scope, reader);
  }, [scope, reader, key, store, start]);

  const visible = useMemo(() => {
    if (!scope) return { entries: [] as TxHistoryEntry[], status: "idle" as TxHistoryStatus, failed: [] as string[] };
    if (!reader) return { entries: hints, status: "unavailable" as TxHistoryStatus, failed: [] as string[] };
    if (snapshot.key !== key) return { entries: hints, status: "loading" as TxHistoryStatus, failed: [] as string[] };
    return { entries: snapshot.entries.filter((e) => belongs(e, scope)), status: snapshot.status, failed: snapshot.failed };
  }, [scope, key, snapshot, hints, reader]);

  useEffect(() => {
    known.current = new Set(visible.entries.map((e) => e.hash.toLowerCase()));
  }, [visible.entries]);

  const retryIndexing = useCallback(
    async (hash: string): Promise<IndexingStatus | "not_allowed" | "unverified"> => {
      const callKey = key;
      // Independent re-verification: this closure's scope must still be the committed scope.
      if (!scope || currentKey.current !== callKey || !indexingCallbackId) return "not_allowed";
      // Re-read the record for the current scope at call time; never trust a rendered (possibly stale) entry.
      const entry = buildHistory(store, scope.chainId, scope.account).find((e) => e.hash === hash.toLowerCase());
      if (!entry || !belongs(entry, scope) || entry.display !== "confirmed") return "not_allowed";
      const result = await retry(entry.record, indexingCallbackId, { store });
      if (currentKey.current === callKey) {
        setSnapshot((prev) => (prev.key === callKey ? { ...prev, entries: buildHistory(store, scope.chainId, scope.account) } : prev));
      }
      return result;
    },
    [scope, key, store, retry, indexingCallbackId],
  );

  return { entries: visible.entries, status: visible.status, failed: visible.failed, reconciling: visible.status === "loading", refresh, retryIndexing };
}
