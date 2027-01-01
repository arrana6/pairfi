"use client";

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChangeCell,
  EmptyState,
  LoadingRows,
  MetricValue,
  PairGlyph,
  TerminalSurface,
  UnavailableState,
  formatAge,
} from "@/components/terminal-ui";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";
import { useDiscoveryWatchlist } from "@/components/terminal/use-watchlist";
import {
  marketAgeSeconds,
  present24hChange,
  presentWindowChange,
} from "@/components/terminal/market-screener-model";
import { presentPoolDex } from "@/lib/terminal/asset-detail-model";
import { useDiscoveryMarket, useDiscoverySearch } from "@/hooks/use-api";
import { formatUsdPrice } from "@/lib/format";
import { discoveryAssetHref, discoveryMarketHref, parseMarketKey } from "@/lib/terminal/market-ref";
import { screenerRowTokenHref, screenerTokenAddress, screenerTokenHref } from "@/lib/terminal/screener-token-search";

const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent";

function onWatchlistBodyKeyDown(event: KeyboardEvent<HTMLTableSectionElement>) {
  const { key } = event;
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
  const target = event.target as HTMLElement | null;
  if (!target?.matches?.("[data-watchlist-rowlink]")) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-watchlist-rowlink]")).filter(
    (el) => !el.closest("tr")?.hidden,
  );
  const index = items.indexOf(target);
  if (index < 0) return;
  let next = index;
  if (key === "ArrowDown") next = Math.min(items.length - 1, index + 1);
  else if (key === "ArrowUp") next = Math.max(0, index - 1);
  else if (key === "Home") next = 0;
  else next = items.length - 1;
  event.preventDefault();
  items[next]?.focus();
}

export default function DiscoveryWatchlistPage() {
  const watchlist = useDiscoveryWatchlist();
  const router = useRouter();
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState("");
  const search = useDiscoverySearch(draft.trim());
  const tokenHref = screenerTokenHref(draft);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return watchlist.marketKeys;
    return watchlist.marketKeys.filter((key) => key.toLowerCase().includes(q) || (labels[key] ?? "").includes(q));
  }, [filter, labels, watchlist.marketKeys]);
  const labelsReady = watchlist.marketKeys.every((key) => labels[key] != null);

  return (
    <TerminalSurface className="mx-auto flex w-full max-w-[var(--pf-shell-max,1400px)] flex-col gap-4 px-3 py-4 md:px-4">
      <nav className="flex flex-wrap items-center gap-3 pf-t-xs text-pf-fg-3" aria-label="Watchlist navigation">
        <Link href={TERMINAL_HOME_HREF} className={`text-pf-accent hover:underline ${FOCUS_RING}`}>
          ← Terminal
        </Link>
        <Link href="/discovery" className={`text-pf-fg-2 hover:underline ${FOCUS_RING}`}>
          Screener
        </Link>
      </nav>
      <header className="border-b border-pf-line pb-3">
        <h1 className="pf-t-xl m-0 font-semibold text-pf-fg-1">Watchlist</h1>
        <p className="pf-t-sm m-0 max-w-[68ch] text-pf-fg-2">{watchlist.label}</p>
        <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">USD prices are indexed and unverified. Open a market to see its price evidence.</p>
      </header>

      <form
        className="flex min-w-0 flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const token = screenerTokenAddress(draft);
          if (token) {
            router.push(discoveryAssetHref(token));
            return;
          }
          const ref = parseMarketKey(draft.trim());
          if (ref) watchlist.toggle(ref.marketKey);
        }}
      >
        <label className="sr-only" htmlFor="watchlist-search">
          Find a market to save
        </label>
        <input
          id="watchlist-search"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Search symbol, name, contract, or pool to save"
          className="h-8 min-w-0 flex-1 basis-[16rem] rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2.5 pf-t-sm text-pf-fg-1 focus-visible:border-pf-accent"
        />
        <button
          type="submit"
          className="h-8 shrink-0 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-2 px-2.5 pf-t-xs font-medium text-pf-fg-1 hover:border-pf-line-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
        >
          {tokenHref ? "Open token" : "Search"}
        </button>
      </form>
      {tokenHref ? (
        <p role="status" className="pf-t-sm m-0 text-pf-fg-2">
          Contract search.{" "}
          <Link href={tokenHref} className={`text-pf-accent underline-offset-2 hover:underline ${FOCUS_RING}`}>
            Open token detail
          </Link>
          . Watchlist still saves pools, not tokens. Missing markets stay empty.
        </p>
      ) : null}
      {draft.trim() && search.isLoading && !search.data ? <LoadingRows rows={3} label="Searching markets" caption="Searching indexed markets. No markets are filled in while this waits." /> : null}
      {draft.trim() && search.isError && !search.data ? (
        <UnavailableState
          title="Search unavailable"
          description="No markets were added. Nothing was invented."
          compact
          retry={
            <button type="button" onClick={() => void search.refetch()} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
              Retry
            </button>
          }
        />
      ) : null}
      {draft.trim() && search.isError && search.data ? (
        <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-fg-2">
          <span>Could not refresh search. Showing the last indexed read. No markets were invented.</span>
          <button type="button" onClick={() => void search.refetch()} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
            Retry
          </button>
        </p>
      ) : null}
      {draft.trim() && search.data && !search.isLoading ? (
        search.data.queryStatus === "invalid_address" ? (
          <EmptyState title="That address or pool id is not valid" description="Nothing was added to this watchlist." compact />
        ) : search.data.markets.length === 0 ? (
          <EmptyState
            title="No matching markets"
            description="Search only returns indexed Discovery markets."
            compact
            action={
              tokenHref ? (
                <Link href={tokenHref} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                  Open token detail
                </Link>
              ) : undefined
            }
          />
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 border border-pf-line p-0">
            {search.data.markets.slice(0, 8).map((market) => {
              const [base, quote] = (market.pair ?? "").split("/");
              const marketTokenHref = screenerRowTokenHref(market.base.address);
              const marketQuoteHref = screenerRowTokenHref(market.quote.address);
              return (
                <li key={market.marketKey} className="flex items-center justify-between gap-2 border-b border-pf-line px-3 py-2 last:border-0">
                  <Link
                    href={discoveryMarketHref(market)}
                    aria-label={`${market.pair}, open market`}
                    className={`flex min-w-0 items-center gap-2 text-pf-fg-1 hover:underline ${FOCUS_RING}`}
                  >
                    <PairGlyph baseSymbol={market.base.symbol ?? base ?? "—"} quoteSymbol={market.quote.symbol ?? quote ?? "—"} size={16} />
                    <span className="min-w-0 truncate pf-t-sm">
                      {market.pair}
                      <span className="text-pf-fg-3"> · {presentPoolDex(market)}</span>
                    </span>
                  </Link>
                  <span className="flex shrink-0 items-center gap-3">
                  {marketTokenHref ? (
                    <Link
                      href={marketTokenHref}
                      aria-label={`Open ${market.base.symbol ?? base ?? "token"} token detail`}
                      className="pf-t-xs text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                    >
                      Token
                    </Link>
                  ) : null}
                  {marketQuoteHref ? (
                    <Link
                      href={marketQuoteHref}
                      aria-label={`Open ${market.quote.symbol ?? quote ?? "quote"} quote token detail`}
                      className="pf-t-xs text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                    >
                      Quote
                    </Link>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => watchlist.toggle(market.marketKey)}
                    aria-label={`${watchlist.saved.has(market.marketKey) ? "Remove" : "Add"} ${market.pair}`}
                    className="shrink-0 pf-t-xs text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                  >
                    {watchlist.saved.has(market.marketKey) ? "Remove" : "Add"}
                  </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )
      ) : null}

      <label className="flex max-w-xs flex-col gap-1 pf-t-xs text-pf-fg-3">
        Filter saved markets
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Symbol or market key"
          className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 focus-visible:border-pf-accent"
        />
      </label>

      {!watchlist.ready ? <LoadingRows rows={4} label="Loading watchlist" caption="Loading. No saved markets are filled in while this waits." /> : null}
      {watchlist.ready && watchlist.marketKeys.length === 0 ? (
        <EmptyState
          title="No saved markets"
          description="Star a pool from the Terminal screener. The list stays in this browser."
          action={
            <span className="inline-flex flex-wrap items-center justify-center gap-3">
              <Link href={TERMINAL_HOME_HREF} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                Open Terminal
              </Link>
              <Link href="/discovery" className={`pf-t-sm text-pf-fg-2 underline-offset-2 hover:underline ${FOCUS_RING}`}>
                Open Screener
              </Link>
            </span>
          }
        />
      ) : null}
      {watchlist.ready && filter.trim() && watchlist.marketKeys.length > 0 && !labelsReady ? (
        <LoadingRows rows={3} label="Loading saved market names" caption="Loading saved market names. No figures are filled in while this waits." />
      ) : null}
      {watchlist.ready && labelsReady && watchlist.marketKeys.length > 0 && visible.length === 0 ? (
        <EmptyState title="No saved markets match this filter" description="The watchlist itself is unchanged." compact />
      ) : null}

      {watchlist.ready && watchlist.marketKeys.length > 0 ? (
        <div className={visible.length === 0 ? "hidden" : "min-w-0 overflow-x-auto border border-pf-line"}>
          <table className="w-full min-w-0 border-collapse pf-t-sm">
            <caption className="sr-only">Saved Discovery markets</caption>
            <thead>
              <tr className="border-b border-pf-line text-left pf-t-micro uppercase tracking-wider text-pf-fg-3">
                <th scope="col" className="px-3 py-2 font-medium">Pair</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Price</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">1h</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">24h</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Age</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody onKeyDown={onWatchlistBodyKeyDown}>
              {watchlist.marketKeys.map((marketKey) => (
                <WatchlistRow
                  key={marketKey}
                  marketKey={marketKey}
                  hidden={!visible.includes(marketKey)}
                  onRemove={() => watchlist.toggle(marketKey)}
                  onLabel={setLabels}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </TerminalSurface>
  );
}

function WatchlistRow({
  marketKey,
  hidden = false,
  onRemove,
  onLabel,
}: {
  marketKey: string;
  hidden?: boolean;
  onRemove: () => void;
  onLabel: (update: (current: Record<string, string>) => Record<string, string>) => void;
}) {
  const ref = parseMarketKey(marketKey);
  const query = useDiscoveryMarket(ref ? String(ref.chainId) : undefined, ref?.venueId, ref?.poolId);
  const href = ref ? discoveryMarketHref(ref) : TERMINAL_HOME_HREF;
  const market = query.data?.market;
  const tokenHref = screenerRowTokenHref(market?.base.address);
  const quoteHref = screenerRowTokenHref(market?.quote.address);
  const [base, quote] = (market?.pair ?? "").split("/");
  const baseSymbol = market?.base.symbol ?? base?.trim() ?? "—";
  const quoteSymbol = market?.quote.symbol ?? quote?.trim() ?? "—";
  const pairLabel = `${baseSymbol} ${quoteSymbol} ${market?.pair ?? ""}`.trim().toLowerCase();
  useEffect(() => {
    if (query.isLoading) return;
    const next = !pairLabel || pairLabel === "— —" ? marketKey.toLowerCase() : pairLabel;
    onLabel((current) => (current[marketKey] === next ? current : { ...current, [marketKey]: next }));
  }, [marketKey, onLabel, pairLabel, query.isLoading]);
  const h1 = presentWindowChange(market?.windows, "h1");
  const h24 = market ? present24hChange(market) : { kind: "unavailable" as const, reason: "Market unavailable." };
  const age = formatAge(marketAgeSeconds(market?.createdAt));
  const refreshFailed = Boolean(query.isError && market);
  const unavailable = Boolean(query.isError && !market);

  return (
    <tr hidden={hidden} className={hidden ? undefined : "border-b border-pf-line last:border-0"}>
      <th scope="row" className="max-w-[14rem] px-3 py-2.5 text-left font-medium">
        <div className="flex min-w-0 flex-col items-start gap-1">
          <Link href={href} data-watchlist-rowlink="" className={`flex min-w-0 items-center gap-2 text-pf-fg-1 hover:underline ${FOCUS_RING}`}>
            <PairGlyph baseSymbol={baseSymbol} quoteSymbol={quoteSymbol} size={16} />
            <span className="min-w-0 leading-tight">
              <span className="block truncate">
                {baseSymbol}
                <span className="text-pf-fg-3"> / {quoteSymbol}</span>
              </span>
              <span className="pf-t-xs block truncate text-pf-fg-3">
                {ref ? presentPoolDex({ venueId: ref.venueId, venueName: market?.venueName, classification: market?.classification }) : "Invalid market key"}
                {query.isLoading ? " · loading" : ""}
                {unavailable ? " · unavailable" : ""}
                {refreshFailed ? " · last indexed read" : ""}
              </span>
            </span>
          </Link>
          {unavailable || refreshFailed ? (
            <button
              type="button"
              onClick={() => void query.refetch()}
              className="pf-t-xs text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
            >
              Retry
            </button>
          ) : null}
          {refreshFailed ? (
            <p role="alert" className="pf-t-xs m-0 text-pf-fg-2">
              Could not refresh this saved market. Showing the last indexed read. No figures were filled in.
            </p>
          ) : null}
        </div>
      </th>
      <td className="px-3 py-2.5 text-right">
        <MetricValue
          value={market?.priceUsd != null ? formatUsdPrice(market.priceUsd) : null}
          reason={market?.priceUsd == null ? "No USD price yet." : undefined}
          size="sm"
        />
      </td>
      <td className="px-3 py-2.5 text-right">
        <ChangeCell
          value={h1.kind === "value" ? h1.value : null}
          reason={h1.kind === "unavailable" ? h1.reason : undefined}
        />
      </td>
      <td className="px-3 py-2.5 text-right">
        <ChangeCell
          value={h24.kind === "value" ? h24.value : null}
          reason={h24.kind === "unavailable" ? h24.reason : undefined}
        />
      </td>
      <td className="px-3 py-2.5 text-right">
        <MetricValue value={age} reason={age ? undefined : "Age unknown."} size="sm" tone="muted" />
      </td>
      <td className="px-3 py-2.5 text-right">
        <span className="inline-flex items-center justify-end gap-3">
          {tokenHref ? (
            <Link
              href={tokenHref}
              aria-label={`Open ${baseSymbol} token detail`}
              className="pf-t-xs text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
            >
              {baseSymbol}
            </Link>
          ) : null}
          {quoteHref ? (
            <Link
              href={quoteHref}
              aria-label={`Open ${quoteSymbol} quote token detail`}
              className="pf-t-xs text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
            >
              {quoteSymbol}
            </Link>
          ) : null}
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${market?.pair ?? marketKey}`}
            className="pf-t-xs text-pf-fg-2 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          >
            Remove
          </button>
        </span>
      </td>
    </tr>
  );
}
