"use client";

import { useCallback, useEffect, useState } from "react";
import {
  WATCHLIST_LOCAL_LABEL,
  WATCHLIST_LOCAL_OWNER,
  emptyWatchlist,
  readWatchlist,
  toggleWatchlistKey,
  watchlistStorageKey,
  writeWatchlist,
  type WatchlistRecord,
} from "@/lib/terminal/watchlist";
import { isAgentOwnerId } from "@/lib/agents/definitions/owner-id";

export function useDiscoveryWatchlist() {
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [record, setRecord] = useState<WatchlistRecord>(emptyWatchlist);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const storage = window.localStorage;
    const apply = (owner: string | null) => {
      if (cancelled) return;
      setOwnerId(owner);
      setRecord(readWatchlist(storage, owner));
      setReady(true);
    };
    apply(null);
    void fetch("/api/auth/session", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) return null;
        const body = await response.json() as { authenticated?: boolean; ownerId?: string };
        return body.authenticated && body.ownerId && isAgentOwnerId(body.ownerId) ? body.ownerId : null;
      })
      .then((owner) => {
        if (owner) apply(owner);
      })
      .catch(() => {
        /* Session is optional. The local bucket is already loaded. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = useCallback((marketKey: string) => {
    setRecord((current) => {
      const next = toggleWatchlistKey(current, marketKey);
      writeWatchlist(window.localStorage, ownerId, next);
      return next;
    });
  }, [ownerId]);

  const saved = new Set(record.marketKeys);
  return {
    ready,
    ownerId,
    marketKeys: record.marketKeys,
    saved,
    toggle,
    storageKey: watchlistStorageKey(ownerId),
    scoped: ownerId != null && ownerId !== WATCHLIST_LOCAL_OWNER,
    label: ownerId
      ? "Saved on this browser for this signed-in session. It is not stored on the server."
      : WATCHLIST_LOCAL_LABEL,
  };
}
