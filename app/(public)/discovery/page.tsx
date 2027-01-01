"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDiscoveryMarkets, useDiscoveryStatus } from "@/hooks/use-api";
import { DiscoveryScanners } from "@/components/terminal/discovery-scanners";
import { MarketOverview } from "@/components/terminal/market-overview";
import { MarketScreener } from "@/components/terminal/market-screener";
import { useDiscoveryWatchlist } from "@/components/terminal/use-watchlist";
import { discoveryCompareHref, parseCompareKeys, toggleCompareKey } from "@/lib/terminal/compare";
import { discoveryAssetHref } from "@/lib/terminal/market-ref";
import { screenerTokenAddress, screenerTokenHref } from "@/lib/terminal/screener-token-search";
import {
  SCREENER_BOARDS,
  SCREENER_VENUE_OPTIONS,
  indexerCheckpointFreshness,
  indexingHistoryNote,
  isScreenerSortColumn,
  activeFilterNote,
  parseScreenerBoard,
  rememberTerminalScreener,
  screenerVenueParam,
  venueLabel,
  venueParam,
} from "@/components/terminal/market-screener-model";
import type { ActiveSort } from "@/components/terminal-ui";
import {
  LoadingRows,
  PanelHeader,
  Section,
  StatStrip,
  TerminalSurface,
  formatAge,
} from "@/components/terminal-ui";
import { cn } from "@/lib/utils";

export default function DiscoveryPage() {
  return (
    <Suspense
      fallback={
        <TerminalSurface className="mx-auto w-full max-w-[var(--pf-shell-max,1400px)] px-3 py-4 md:px-4">
          <LoadingRows rows={8} label="Loading Robinhood Chain pools" caption="Loading. No market figures are filled in while this waits." />
        </TerminalSurface>
      }
    >
      <DiscoveryWorkspace />
    </Suspense>
  );
}

function DiscoveryWorkspace() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const board = parseScreenerBoard(sp.get("board"), sp.get("new") === "1");
  const venueId = screenerVenueParam(sp.get("venue"));
  const onlyNew = board === "new";
  const q = sp.get("q") ?? "";
  const tokenSearchHref = screenerTokenHref(q);
  const minLiq = sp.get("minLiq") ?? "";
  const maxLiq = sp.get("maxLiq") ?? "";
  const minVol = sp.get("minVol") ?? "";
  const maxVol = sp.get("maxVol") ?? "";
  const activeWindow = sp.get("active") ?? "";
  const maxAge = sp.get("maxAge") ?? "";
  const filterSeed = [q, minLiq, maxLiq, minVol, maxVol, activeWindow, maxAge].join("\0");
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const qs = sp.toString();
    rememberTerminalScreener(qs ? `${pathname}?${qs}` : pathname);
  }, [pathname, sp]);
  const sortColumn = sp.get("sort");
  const sortDir = sp.get("dir");
  const activeSort: ActiveSort | null = isScreenerSortColumn(sortColumn) && (sortDir === "asc" || sortDir === "desc")
    ? { columnId: sortColumn, direction: sortDir }
    : null;
  const picks = parseCompareKeys(sp.get("pick"));
  const watchlist = useDiscoveryWatchlist();

  const { data, isLoading, isError, isFetching, refetch } = useDiscoveryMarkets({
    limit: "20",
    venue: venueId,
    base: sp.get("base") ?? undefined,
    quote: sp.get("quote") ?? undefined,
    // Ranked boards page with offset. Hosted New launches (and All) page with cursor; dropping it hides every pool after the first page.
    cursor: sp.get("cursor") ?? undefined,
    offset: sp.get("offset") ?? undefined,
    q: q || undefined,
    sort: "new",
    new: onlyNew ? "1" : undefined,
    board: board === "all" ? undefined : board,
    minLiq: minLiq || undefined,
    maxLiq: maxLiq || undefined,
    minVol: minVol || undefined,
    maxVol: maxVol || undefined,
    active: activeWindow === "1h" || activeWindow === "24h" || activeWindow === "7d" ? activeWindow : undefined,
    maxAge: maxAge || undefined,
  });
  const status = useDiscoveryStatus();
  const markets = data?.markets ?? [];

  const href = (next: Record<string, string | undefined>) => {
    const params = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(next)) {
      if (!v) params.delete(k);
      else params.set(k, v);
    }
    // Drop cursor when changing filters/workspace so pagination does not leak across views.
    if ("venue" in next || "new" in next || "q" in next || "board" in next || "minLiq" in next || "maxLiq" in next || "minVol" in next || "maxVol" in next || "active" in next || "maxAge" in next) {
      params.delete("cursor");
      params.delete("offset");
    }
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  const counts = status.data;
  const marketCount = counts?.markets ?? null;
  const rankingUnavailable = data?.ranking === "unavailable";
  // A paused or unread query has no catalog. Zero and "not indexed yet" require a successful read.
  const catalogSettled = data != null;
  // Keep the last successful empty-catalog read, including after a failed refresh.
  const indexingEmpty = catalogSettled && !isLoading && !rankingUnavailable && data?.queryStatus !== "invalid_address" && markets.length === 0 && (marketCount === 0 || marketCount === null) && !q && board === "all" && !venueId && !minLiq && !maxLiq && !minVol && !maxVol && !activeWindow && !maxAge;
  const boardMeta = SCREENER_BOARDS.find((item) => item.id === board) ?? SCREENER_BOARDS[0];
  const nextHref = data?.nextOffset != null
    ? href({ offset: String(data.nextOffset), cursor: undefined })
    : data?.nextCursor
      ? href({ cursor: data.nextCursor, offset: undefined })
      : null;

  const venueActiveLabel = !venueId
    ? null
    : SCREENER_VENUE_OPTIONS.find((o) => o.venueId === venueId)?.label ?? venueLabel(venueId);

  const checkpoint = useMemo(
    () => indexerCheckpointFreshness(counts?.checkpoints, nowMs),
    [counts?.checkpoints, nowMs],
  );
  const checkpointAge = checkpoint.ageSeconds;
  const freshness = checkpoint.status;
  const historyNote = indexingHistoryNote(counts?.history);
  const stripItems = [
    {
      id: "markets",
      label: "Pools",
      value: marketCount == null ? null : String(marketCount),
      reason: marketCount == null ? "Pool count unavailable" : undefined,
      sub: "4663",
    },
    {
      id: "assets",
      label: "Assets",
      value: counts?.assets == null ? null : String(counts.assets),
      reason: counts?.assets == null ? "Asset count unavailable" : undefined,
    },
    {
      id: "swaps",
      label: "Swaps",
      value: counts?.swaps == null ? null : String(counts.swaps),
      reason: counts?.swaps == null ? "Swap count unavailable" : undefined,
    },
    {
      id: "fresh",
      label: "Indexer",
      value: checkpointAge == null ? null : formatAge(checkpointAge),
      reason: checkpointAge == null ? "Age unknown" : undefined,
      sub: freshness === "fresh" ? "Fresh" : freshness === "stale" ? "Stale" : null,
      tone: freshness === "stale" ? ("down" as const) : ("muted" as const),
    },
  ];

  const clearFiltersHref = href({
    q: undefined,
    venue: undefined,
    board: undefined,
    new: undefined,
    minLiq: undefined,
    maxLiq: undefined,
    minVol: undefined,
    maxVol: undefined,
    active: undefined,
    maxAge: undefined,
    cursor: undefined,
    offset: undefined,
  });

  return (
    <TerminalSurface className="mx-auto flex w-full max-w-[var(--pf-shell-max,1400px)] flex-col gap-3 px-3 py-3 md:px-4 md:py-4">
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-3 border-b border-pf-line pb-3">
        <div className="min-w-0 space-y-0.5">
          <p className="pf-t-micro m-0 tracking-[0.12em] text-pf-fg-3">Robinhood Chain · 4663</p>
          <h1 className="pf-t-xl m-0 font-semibold tracking-tight text-pf-fg-1">Terminal</h1>
        </div>
        <nav className="flex flex-wrap items-center gap-3 pf-t-xs">
          <Link href="/discovery/watchlist" className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
            Watchlist · {watchlist.marketKeys.length}
          </Link>
          <Link href="/discovery/compare" className="text-pf-fg-2 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
            Compare
          </Link>
        </nav>
      </header>

      <StatStrip label="Coverage" items={stripItems} columns={4} />
      {status.isError ? (
        <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-fg-2">
          <span>Discovery status unavailable. Coverage counts stay blank. No totals were filled in.</span>
          <button
            type="button"
            onClick={() => void status.refetch()}
            className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          >
            Retry
          </button>
        </p>
      ) : null}
      {freshness === "stale" ? (
        <p role="status" className="pf-t-xs m-0 text-pf-fg-2">
          Indexer checkpoint is stale. Listed figures may be out of date.
        </p>
      ) : null}
      {freshness === "unknown" && counts ? (
        <p role="status" className="pf-t-xs m-0 text-pf-fg-3">
          Indexer freshness is unknown. Age is not treated as fresh.
        </p>
      ) : null}
      <MarketOverview />
      <DiscoveryScanners />
      {historyNote ? (
        <p role="status" className="pf-t-xs m-0 text-pf-fg-2">
          {historyNote}
        </p>
      ) : null}

      <Section title="Screener">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" role="navigation" aria-label="Screener workspaces">
            {SCREENER_BOARDS.map((item) => (
              <WorkspaceLink
                key={item.id}
                href={href({
                  board: item.id === "all" ? undefined : item.id,
                  new: item.id === "new" ? "1" : undefined,
                })}
                active={board === item.id}
                label={item.label}
              />
            ))}
          </div>

          <ScreenerDraftForms
            key={filterSeed}
            q={q}
            minLiq={minLiq}
            maxLiq={maxLiq}
            minVol={minVol}
            maxVol={maxVol}
            activeWindow={activeWindow}
            maxAge={maxAge}
            board={board}
            onlyNew={onlyNew}
            venueId={venueId}
            href={href}
            router={router}
          />

          {picks.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 pf-t-xs text-pf-fg-2">
              <span>{picks.length} selected for comparison (max 4).</span>
              {picks.length >= 2 ? (
                <Link href={discoveryCompareHref(picks)} className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                  Open comparison
                </Link>
              ) : (
                <span className="text-pf-fg-3">Pick one more market.</span>
              )}
              <button
                type="button"
                className="text-pf-fg-3 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
                onClick={() => router.push(href({ pick: undefined }))}
              >
                Clear
              </button>
            </div>
          ) : null}

          {data?.queryStatus === "invalid_address" ? (
            <p role="status" className="pf-t-sm m-0 text-pf-fg-2">That address or pool id is not valid.</p>
          ) : null}

          {tokenSearchHref ? (
            <p role="status" className="pf-t-sm m-0 text-pf-fg-2">
              Contract search.{" "}
              <Link href={tokenSearchHref} className="text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                Open token detail
              </Link>
              . Pool rows below stay limited to indexed markets. Missing figures are not filled in.
            </p>
          ) : null}

          {activeWindow === "1h" || activeWindow === "24h" || activeWindow === "7d" ? (
            <p role="note" className="pf-t-xs m-0 text-pf-fg-3">
              {activeFilterNote(activeWindow)}
            </p>
          ) : null}

          <PanelHeader
            title={boardMeta.label}
            description={isFetching && !isLoading ? "Refreshing…" : undefined}
            level={3}
          />

          {isError && catalogSettled ? (
            <p role="alert" className="pf-t-xs m-0 flex min-w-0 flex-wrap items-center gap-2 text-pf-fg-2">
              <span>Could not refresh Robinhood Chain pools. Showing the last indexed read. No figures were filled in.</span>
              <button
                type="button"
                onClick={() => {
                  void refetch();
                }}
                className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
              >
                Retry
              </button>
            </p>
          ) : null}

          <MarketScreener
            markets={isLoading ? undefined : markets}
            loading={isLoading}
            unavailable={!catalogSettled && !isLoading}
            indexing={indexingEmpty}
            query={q || undefined}
            onlyNew={onlyNew}
            board={board}
            sort={activeSort}
            onSortChange={(next) => {
              router.push(href({ sort: next.columnId, dir: next.direction }));
            }}
            picked={new Set(picks)}
            onTogglePick={(marketKey) => {
              const next = toggleCompareKey(picks, marketKey);
              router.push(href({ pick: next.length ? next.join(",") : undefined }));
            }}
            saved={watchlist.saved}
            onToggleSaved={watchlist.toggle}
            rankingUnavailable={rankingUnavailable}
            rankingReason={data?.rankingReason}
            invalidQuery={data?.queryStatus === "invalid_address"}
            venueLabelActive={venueActiveLabel}
            activityWindow={activeWindow === "1h" || activeWindow === "24h" || activeWindow === "7d" ? activeWindow : null}
            onRetry={() => {
              void refetch();
            }}
            onClearFilters={() => router.push(clearFiltersHref)}
            viewAllHref={href({ board: undefined, new: undefined })}
            footer={
              nextHref ? (
                <div className="mt-3 flex justify-center border-t border-pf-line pt-3">
                  <Link
                    href={nextHref}
                    className="inline-flex h-9 items-center rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-2 px-4 pf-t-sm font-medium text-pf-fg-1 hover:border-pf-line-strong"
                  >
                    Load more pools
                  </Link>
                </div>
              ) : null
            }
          />
        </div>
      </Section>
    </TerminalSurface>
  );
}

function ScreenerDraftForms({
  q,
  minLiq,
  maxLiq,
  minVol,
  maxVol,
  activeWindow,
  maxAge,
  board,
  onlyNew,
  venueId,
  href,
  router,
}: {
  q: string;
  minLiq: string;
  maxLiq: string;
  minVol: string;
  maxVol: string;
  activeWindow: string;
  maxAge: string;
  board: ReturnType<typeof parseScreenerBoard>;
  onlyNew: boolean;
  venueId: string | undefined;
  href: (next: Record<string, string | undefined>) => string;
  router: ReturnType<typeof useRouter>;
}) {
  const [draft, setDraft] = useState(q);
  const [liqDraft, setLiqDraft] = useState(minLiq);
  const [maxLiqDraft, setMaxLiqDraft] = useState(maxLiq);
  const [minVolDraft, setMinVolDraft] = useState(minVol);
  const [maxVolDraft, setMaxVolDraft] = useState(maxVol);
  const [activeDraft, setActiveDraft] = useState(activeWindow);
  const [ageDraft, setAgeDraft] = useState(maxAge);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(minLiq || maxLiq || minVol || maxVol || activeWindow || maxAge));

  const activeChips: { id: string; label: string; clear: Record<string, string | undefined> }[] = [];
  if (q) activeChips.push({ id: "q", label: `Search: ${q}`, clear: { q: undefined } });
  if (venueId) activeChips.push({ id: "venue", label: venueLabel(venueId), clear: { venue: undefined } });
  if (minLiq) activeChips.push({ id: "minLiq", label: `Liq ≥ $${minLiq}`, clear: { minLiq: undefined } });
  if (maxLiq) activeChips.push({ id: "maxLiq", label: `Liq ≤ $${maxLiq}`, clear: { maxLiq: undefined } });
  if (minVol) activeChips.push({ id: "minVol", label: `Vol ≥ $${minVol}`, clear: { minVol: undefined } });
  if (maxVol) activeChips.push({ id: "maxVol", label: `Vol ≤ $${maxVol}`, clear: { maxVol: undefined } });
  if (activeWindow) activeChips.push({ id: "active", label: `Active ${activeWindow}`, clear: { active: undefined } });
  if (maxAge) activeChips.push({ id: "maxAge", label: `Age ≤ ${maxAge}h`, clear: { maxAge: undefined } });

  const applyPreset = (next: Record<string, string | undefined>) => {
    router.push(href(next));
  };

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label="Venue filter">
        {SCREENER_VENUE_OPTIONS.map((option) => (
          <Link
            key={option.id}
            href={href({ venue: venueParam(option.id), new: onlyNew ? "1" : undefined, board: board === "all" ? undefined : board })}
            className={chip((venueId ?? "all") === (option.venueId ?? "all"))}
          >
            {option.label}
          </Link>
        ))}
        {venueId && !SCREENER_VENUE_OPTIONS.some((option) => option.venueId === venueId) ? (
          <span className={chip(true)}>{venueLabel(venueId)}</span>
        ) : null}

        <form
          className="ml-auto flex min-w-0 flex-1 basis-[14rem] items-center gap-2 sm:max-w-md"
          onSubmit={(e) => {
            e.preventDefault();
            const token = screenerTokenAddress(draft);
            if (token) {
              router.push(discoveryAssetHref(token));
              return;
            }
            router.push(href({ q: draft.trim() || undefined }));
          }}
        >
          <label className="sr-only" htmlFor="discovery-screener-q">
            Search pools
          </label>
          <input
            id="discovery-screener-q"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search symbol, name, contract, or pool"
            className="h-8 w-full min-w-0 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2.5 pf-t-sm text-pf-fg-1 placeholder:text-pf-fg-3 focus-visible:border-pf-accent"
          />
          <button
            type="submit"
            className="h-8 shrink-0 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-2 px-2.5 pf-t-xs font-medium text-pf-fg-1 hover:border-pf-line-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          >
            {screenerTokenAddress(draft) ? "Open token" : "Search"}
          </button>
        </form>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label="Quick filters">
        <button type="button" className={chip(minLiq === "1000" && !maxLiq)} onClick={() => applyPreset({ minLiq: "1000", maxLiq: undefined })}>
          Liq ≥ $1k
        </button>
        <button type="button" className={chip(minLiq === "10000" && !maxLiq)} onClick={() => applyPreset({ minLiq: "10000", maxLiq: undefined })}>
          Liq ≥ $10k
        </button>
        <button type="button" className={chip(activeWindow === "1h")} onClick={() => applyPreset({ active: activeWindow === "1h" ? undefined : "1h" })}>
          Active 1h
        </button>
        <button type="button" className={chip(activeWindow === "24h")} onClick={() => applyPreset({ active: activeWindow === "24h" ? undefined : "24h" })}>
          Active 24h
        </button>
        <button type="button" className={chip(maxAge === "24")} onClick={() => applyPreset({ maxAge: maxAge === "24" ? undefined : "24" })}>
          Age ≤ 24h
        </button>
        <button
          type="button"
          className="pf-t-xs text-pf-fg-3 underline-offset-2 hover:text-pf-fg-1 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          onClick={() => setAdvancedOpen((open) => !open)}
          aria-expanded={advancedOpen}
        >
          {advancedOpen ? "Hide bounds" : "More bounds"}
        </button>
      </div>

      {activeChips.length > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5" aria-label="Active filters">
          {activeChips.map((item) => (
            <button
              key={item.id}
              type="button"
              className="inline-flex h-7 items-center gap-1 rounded-[var(--pf-radius)] border border-pf-accent/40 bg-pf-ink-2 px-2 pf-t-xs text-pf-fg-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
              onClick={() => router.push(href(item.clear))}
              title={`Clear ${item.label}`}
            >
              <span>{item.label}</span>
              <span aria-hidden="true" className="text-pf-fg-3">
                ×
              </span>
            </button>
          ))}
          <button
            type="button"
            className="pf-t-xs text-pf-fg-3 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
            onClick={() =>
              router.push(
                href({
                  q: undefined,
                  venue: undefined,
                  minLiq: undefined,
                  maxLiq: undefined,
                  minVol: undefined,
                  maxVol: undefined,
                  active: undefined,
                  maxAge: undefined,
                }),
              )
            }
          >
            Clear all
          </button>
        </div>
      ) : null}

      {advancedOpen ? (
        <form
          className="flex min-w-0 flex-wrap items-end gap-2 border-t border-pf-line pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            const bound = (value: string) => {
              const text = value.trim();
              if (!text) return { ok: true as const, value: undefined };
              if (!/^\d+(\.\d+)?$/.test(text)) return { ok: false as const };
              return { ok: true as const, value: text };
            };
            const ageText = ageDraft.trim();
            const ageNumber = ageText === "" ? null : Number(ageText);
            const ageOk = ageText === "" || (/^\d+(\.\d+)?$/.test(ageText) && ageNumber != null && ageNumber > 0 && ageNumber <= 24 * 365);
            const minLiqBound = bound(liqDraft);
            const maxLiqBound = bound(maxLiqDraft);
            const minVolBound = bound(minVolDraft);
            const maxVolBound = bound(maxVolDraft);
            if (!minLiqBound.ok || !maxLiqBound.ok || !minVolBound.ok || !maxVolBound.ok || !ageOk) {
              setFilterError("Bounds must be non-negative numbers. Max age must be a positive number of hours (≤ 1 year). Blank clears a bound.");
              return;
            }
            setFilterError(null);
            const active = activeDraft === "1h" || activeDraft === "24h" || activeDraft === "7d" ? activeDraft : undefined;
            router.push(
              href({
                minLiq: minLiqBound.value,
                maxLiq: maxLiqBound.value,
                minVol: minVolBound.value,
                maxVol: maxVolBound.value,
                active,
                maxAge: ageOk && ageText ? ageText : undefined,
              }),
            );
          }}
        >
          <label className="flex min-w-[7.5rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
            Min liq USD
            <input
              value={liqDraft}
              inputMode="decimal"
              onChange={(e) => setLiqDraft(e.target.value)}
              className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 focus-visible:border-pf-accent"
            />
          </label>
          <label className="flex min-w-[7.5rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
            Max liq USD
            <input
              value={maxLiqDraft}
              inputMode="decimal"
              onChange={(e) => setMaxLiqDraft(e.target.value)}
              className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 focus-visible:border-pf-accent"
            />
          </label>
          <label className="flex min-w-[7.5rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
            Min 24h vol
            <input
              value={minVolDraft}
              inputMode="decimal"
              onChange={(e) => setMinVolDraft(e.target.value)}
              className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 focus-visible:border-pf-accent"
            />
          </label>
          <label className="flex min-w-[7.5rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
            Max 24h vol
            <input
              value={maxVolDraft}
              inputMode="decimal"
              onChange={(e) => setMaxVolDraft(e.target.value)}
              className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 focus-visible:border-pf-accent"
            />
          </label>
          <label className="flex min-w-[7.5rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
            Active within
            <select
              value={activeDraft}
              onChange={(e) => setActiveDraft(e.target.value)}
              className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 focus-visible:border-pf-accent"
            >
              <option value="">Any</option>
              <option value="1h">1h</option>
              <option value="24h">24h</option>
              <option value="7d">7d</option>
            </select>
          </label>
          <label className="flex min-w-[7.5rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
            Max age (h)
            <input
              value={ageDraft}
              inputMode="decimal"
              onChange={(e) => setAgeDraft(e.target.value)}
              className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 focus-visible:border-pf-accent"
            />
          </label>
          <button
            type="submit"
            className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-2 px-2.5 pf-t-xs font-medium text-pf-fg-1 hover:border-pf-line-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
          >
            Apply
          </button>
          {filterError ? <p role="alert" className="basis-full pf-t-xs m-0 text-pf-fg-2">{filterError}</p> : null}
        </form>
      ) : null}
    </>
  );
}

function WorkspaceLink({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "pf-t-sm border-b-2 pb-1 font-medium transition-colors",
        active ? "border-pf-accent text-pf-fg-1" : "border-transparent text-pf-fg-3 hover:text-pf-fg-2",
      )}
    >
      {label}
    </Link>
  );
}

function chip(active: boolean) {
  return cn(
    "inline-flex h-7 items-center rounded-[var(--pf-radius)] border px-2.5 pf-t-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent",
    active
      ? "border-pf-accent/50 bg-pf-ink-2 text-pf-fg-1"
      : "border-pf-line bg-transparent text-pf-fg-2 hover:border-pf-line-strong hover:text-pf-fg-1",
  );
}
