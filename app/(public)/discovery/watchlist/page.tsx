"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { EmptyState, LoadingRows, TerminalSurface, UnavailableState } from "@/components/terminal-ui";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";
import { useDiscoveryWatchlist } from "@/components/terminal/use-watchlist";
import { useDiscoveryMarket, useDiscoverySearch } from "@/hooks/use-api";
import { discoveryMarketHref, parseMarketKey } from "@/lib/terminal/market-ref";
import { venueLabel } from "@/components/terminal/market-screener-model";

export default function DiscoveryWatchlistPage() {
  const watchlist = useDiscoveryWatchlist();
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState("");
  const search = useDiscoverySearch(draft.trim());
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return watchlist.marketKeys;
    return watchlist.marketKeys.filter((key) => key.toLowerCase().includes(q));
  }, [filter, watchlist.marketKeys]);

  return (
    <TerminalSurface className="mx-auto flex w-full max-w-[var(--pf-shell-max,1400px)] flex-col gap-4 px-3 py-4 md:px-4">
      <nav className="pf-t-xs text-pf-fg-3">
        <Link href={TERMINAL_HOME_HREF} className="text-pf-accent hover:underline">← Markets</Link>
      </nav>
      <header className="border-b border-pf-line pb-3">
        <h1 className="pf-t-xl m-0 font-semibold text-pf-fg-1">Watchlist</h1>
        <p className="pf-t-sm m-0 max-w-[68ch] text-pf-fg-2">{watchlist.label}</p>
      </header>

      <form
        className="flex min-w-0 flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const ref = parseMarketKey(draft.trim());
          if (ref) watchlist.toggle(ref.marketKey);
        }}
      >
        <label className="sr-only" htmlFor="watchlist-search">Find a market to save</label>
        <input
          id="watchlist-search"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Search symbol, name, or pool to save"
          className="h-8 min-w-0 flex-1 basis-[16rem] rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2.5 pf-t-sm text-pf-fg-1 outline-none focus-visible:border-pf-accent"
        />
      </form>
      {draft.trim() && search.isLoading ? <LoadingRows rows={3} label="Searching markets" /> : null}
      {draft.trim() && search.isError ? (
        <UnavailableState title="Search unavailable" description="No markets were added. Nothing was invented." compact />
      ) : null}
      {draft.trim() && search.data && !search.isLoading ? (
        search.data.queryStatus === "invalid_address" ? (
          <EmptyState title="That address or pool id is not valid" description="Nothing was added to this watchlist." compact />
        ) : search.data.markets.length === 0 ? (
          <EmptyState title="No matching markets" description="Search only returns indexed Discovery markets." compact />
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {search.data.markets.slice(0, 8).map((market) => (
              <li key={market.marketKey}>
                <button type="button" onClick={() => watchlist.toggle(market.marketKey)} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline">
                  {watchlist.saved.has(market.marketKey) ? "Remove from watchlist" : "Add to watchlist"} {market.pair} · {venueLabel(market.venueId, market.venueName)}
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}

      <label className="flex max-w-xs flex-col gap-1 pf-t-xs text-pf-fg-3">
        Filter saved markets
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Symbol or market key"
          className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 outline-none focus-visible:border-pf-accent"
        />
      </label>

      {!watchlist.ready ? <LoadingRows rows={4} label="Loading watchlist" /> : null}
      {watchlist.ready && watchlist.marketKeys.length === 0 ? (
        <EmptyState title="No saved markets" description="Save a pool from the screener or market page. The list stays in this browser." />
      ) : null}
      {watchlist.ready && watchlist.marketKeys.length > 0 && visible.length === 0 ? (
        <EmptyState title="No saved markets match this filter" description="The watchlist itself is unchanged." compact />
      ) : null}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {visible.map((marketKey) => (
          <WatchlistRow key={marketKey} marketKey={marketKey} onRemove={() => watchlist.toggle(marketKey)} />
        ))}
      </ul>
    </TerminalSurface>
  );
}

function WatchlistRow({ marketKey, onRemove }: { marketKey: string; onRemove: () => void }) {
  const ref = parseMarketKey(marketKey);
  const query = useDiscoveryMarket(ref ? String(ref.chainId) : undefined, ref?.venueId, ref?.poolId);
  const href = ref ? discoveryMarketHref(ref) : TERMINAL_HOME_HREF;
  const market = query.data?.market;
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-2 border border-pf-line px-3 py-2">
      <div className="min-w-0">
        <Link href={href} className="pf-t-sm font-medium text-pf-fg-1 hover:underline">
          {market?.pair ?? marketKey}
        </Link>
        <p className="pf-t-xs m-0 text-pf-fg-3">
          {ref ? venueLabel(ref.venueId, market?.venueName) : "Invalid market key"}
          {query.isLoading ? " · loading" : ""}
          {query.isError ? " · market unavailable" : ""}
        </p>
      </div>
      <button type="button" onClick={onRemove} className="pf-t-xs text-pf-fg-2 underline-offset-2 hover:underline">
        Remove
      </button>
    </li>
  );
}
