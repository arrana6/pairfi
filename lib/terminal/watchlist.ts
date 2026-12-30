/**
 * Browser-local Discovery watchlist.
 *
 * This is not MarketWatchPanel and not a Pool Watcher agent. Nothing is written to
 * pairfi_discovery, pairfi_agents, or pairfi_native_46630.
 *
 * Persistence: `localStorage` under `pairfi.discovery.watchlist.v1.<owner>`.
 * `<owner>` is the signed-in owner id from `GET /api/auth/session` when that id is valid,
 * otherwise `local`. The list is saved on this browser only. It is not synced.
 *
 * Future production contract (not implemented):
 *   GET /api/me/discovery-watchlist -> { version: 1, marketKeys: string[] }
 *   PUT /api/me/discovery-watchlist    { version: 1, marketKeys: string[] }
 * Auth: existing Privy session. Store: owner-scoped, outside Discovery market tables and outside pairfi_agents.
 * The record shape matches `WatchlistRecord` so a later adapter can replace localStorage.
 */
import { isAgentOwnerId } from "@/lib/agents/definitions/owner-id";
import { parseCompareKeys } from "@/lib/terminal/compare";

export const WATCHLIST_VERSION = 1 as const;
export const WATCHLIST_STORAGE_PREFIX = "pairfi.discovery.watchlist.v1.";
export const WATCHLIST_LOCAL_OWNER = "local";
export const WATCHLIST_LIMIT = 100;

export type WatchlistRecord = { version: typeof WATCHLIST_VERSION; marketKeys: string[] };

export const WATCHLIST_LOCAL_LABEL = "Saved on this browser. This list is not synced to an account or a server.";

export function watchlistStorageKey(ownerId: string | null | undefined): string {
  const owner = ownerId && isAgentOwnerId(ownerId) ? ownerId : WATCHLIST_LOCAL_OWNER;
  return `${WATCHLIST_STORAGE_PREFIX}${owner}`;
}

export function emptyWatchlist(): WatchlistRecord {
  return { version: WATCHLIST_VERSION, marketKeys: [] };
}

export function normalizeWatchlist(value: unknown): WatchlistRecord {
  const keys = value && typeof value === "object" && Array.isArray((value as { marketKeys?: unknown }).marketKeys)
    ? (value as { marketKeys: unknown[] }).marketKeys.filter((key): key is string => typeof key === "string")
    : [];
  return { version: WATCHLIST_VERSION, marketKeys: parseCompareKeys(keys.join(","), WATCHLIST_LIMIT) };
}

export function toggleWatchlistKey(record: WatchlistRecord, marketKey: string): WatchlistRecord {
  const keys = record.marketKeys.includes(marketKey)
    ? record.marketKeys.filter((key) => key !== marketKey)
    : record.marketKeys.length >= WATCHLIST_LIMIT
      ? record.marketKeys
      : parseCompareKeys([...record.marketKeys, marketKey].join(","), WATCHLIST_LIMIT);
  return { version: WATCHLIST_VERSION, marketKeys: keys };
}

export function readWatchlist(storage: Pick<Storage, "getItem"> | null | undefined, ownerId: string | null | undefined): WatchlistRecord {
  if (!storage) return emptyWatchlist();
  try {
    const raw = storage.getItem(watchlistStorageKey(ownerId));
    if (!raw) return emptyWatchlist();
    return normalizeWatchlist(JSON.parse(raw));
  } catch {
    return emptyWatchlist();
  }
}

export function writeWatchlist(storage: Pick<Storage, "setItem"> | null | undefined, ownerId: string | null | undefined, record: WatchlistRecord): void {
  storage?.setItem(watchlistStorageKey(ownerId), JSON.stringify(normalizeWatchlist(record)));
}
