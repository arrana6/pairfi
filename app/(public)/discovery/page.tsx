"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDiscoveryMarkets, useDiscoveryStatus } from "@/hooks/use-api";
import { MarketScreener } from "@/components/terminal/market-screener";
import { useDiscoveryWatchlist } from "@/components/terminal/use-watchlist";
import { discoveryCompareHref, parseCompareKeys, toggleCompareKey } from "@/lib/terminal/compare";
import {
  SCREENER_BOARDS,
  SCREENER_VENUE_OPTIONS,
  isScreenerSortColumn,
  parseScreenerBoard,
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
  freshnessFromAge,
} from "@/components/terminal-ui";
import { cn } from "@/lib/utils";

export default function DiscoveryPage() {
  return (
    <Suspense
      fallback={
        <TerminalSurface className="mx-auto w-full max-w-[var(--pf-shell-max,1400px)] px-3 py-4 md:px-4">
          <LoadingRows rows={8} label="Loading Robinhood Chain pools" />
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
  const sortColumn = sp.get("sort");
  const sortDir = sp.get("dir");
  const activeSort: ActiveSort | null = isScreenerSortColumn(sortColumn) && (sortDir === "asc" || sortDir === "desc")
    ? { columnId: sortColumn, direction: sortDir }
    : null;
  const picks = parseCompareKeys(sp.get("pick"));
  const watchlist = useDiscoveryWatchlist();

  const { data, isLoading, isError, isFetching, refetch } = useDiscoveryMarkets({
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
  const indexingEmpty = catalogSettled && !isLoading && !isError && !rankingUnavailable && data?.queryStatus !== "invalid_address" && markets.length === 0 && (marketCount === 0 || marketCount === null) && !q && board === "all" && !venueId && !minLiq && !maxLiq && !minVol && !maxVol && !activeWindow && !maxAge;
  const boardMeta = SCREENER_BOARDS.find((item) => item.id === board) ?? SCREENER_BOARDS[0];
  const nextHref = data?.nextOffset != null
    ? href({ offset: String(data.nextOffset), cursor: undefined })
    : data?.nextCursor
      ? href({ cursor: data.nextCursor, offset: undefined })
      : null;

  const venueActiveLabel = !venueId
    ? null
    : SCREENER_VENUE_OPTIONS.find((o) => o.venueId === venueId)?.label ?? venueLabel(venueId);

  const checkpointAge = useMemo(() => {
    const updated = counts?.checkpoints?.map((c) => Date.parse(c.updatedAt)).filter((n) => Number.isFinite(n)) ?? [];
    if (!updated.length) return null;
    const latest = Math.max(...updated);
    return Math.max(0, Math.floor((nowMs - latest) / 1000));
  }, [counts?.checkpoints, nowMs]);

  const freshness = freshnessFromAge(checkpointAge, 15 * 60);
  const stripItems = [
    {
      id: "markets",
      label: "Indexed pools",
      value: marketCount == null ? null : String(marketCount),
      reason: marketCount == null ? "Pool count not reported by Discovery." : undefined,
      sub: counts?.countsUnavailable ? "Counts unavailable from hosted Discovery" : "Robinhood Chain · 4663",
    },
    {
      id: "assets",
      label: "Indexed assets",
      value: counts?.assets == null ? null : String(counts.assets),
      reason: counts?.assets == null ? "Asset count not reported by Discovery." : undefined,
    },
    {
      id: "swaps",
      label: "Indexed swaps",
      value: counts?.swaps == null ? null : String(counts.swaps),
      reason: counts?.swaps == null ? "Swap count not reported by Discovery." : undefined,
    },
    {
      id: "fresh",
      label: "Indexer",
      value: checkpointAge == null ? null : formatAge(checkpointAge),
      reason: checkpointAge == null ? "No indexer checkpoint age yet." : undefined,
      sub: freshness === "fresh" ? "Recently updated" : freshness === "stale" ? "May be behind" : "Age unknown",
      tone: freshness === "stale" ? ("down" as const) : ("muted" as const),
    },
  ];

  return (
    <TerminalSurface className="mx-auto flex w-full max-w-[var(--pf-shell-max,1400px)] flex-col gap-4 px-3 py-4 md:px-4">
      <header className="flex min-w-0 flex-col gap-1 border-b border-pf-line pb-3">
        <p className="pf-t-micro m-0 tracking-[0.12em] text-pf-fg-3">Robinhood Chain · 4663</p>
        <h1 className="pf-t-xl m-0 font-semibold tracking-tight text-pf-fg-1">Market discovery</h1>
        <p className="pf-t-sm m-0 max-w-[62ch] text-pf-fg-2">
          Uniswap pools indexed by PairFi. Read-only — trading is not enabled. This surface is chain 4663
          only and never mixes native PairFi markets on 46630.
        </p>
        <p className="pf-t-xs m-0">
          <Link href="/discovery/watchlist" className="text-pf-accent underline-offset-2 hover:underline">Watchlist</Link>
          <span className="text-pf-fg-3"> · {watchlist.label}</span>
        </p>
        {counts?.countsUnavailable ? (
          <p className="pf-t-xs m-0 text-pf-fg-3" role="status" data-discovery-counts="unavailable">
            Hosted Discovery is reachable, but pool/asset/swap counts are not reported yet. An empty screener means the
            catalog is not populated (ingest still gated) — not that every pool on chain 4663 was checked.
          </p>
        ) : null}
      </header>

      <StatStrip label="Discovery coverage" items={stripItems} columns={4} />

      <Section
        title="Screener"
        description={boardMeta.description}
        actions={
          nextHref ? (
            <Link href={nextHref} className="pf-t-xs text-pf-accent underline-offset-2 hover:underline">
              Next page →
            </Link>
          ) : null
        }
      >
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
                <Link href={discoveryCompareHref(picks)} className="text-pf-accent underline-offset-2 hover:underline">
                  Open comparison
                </Link>
              ) : (
                <span className="text-pf-fg-3">Pick one more market.</span>
              )}
              <button
                type="button"
                className="text-pf-fg-3 underline-offset-2 hover:underline"
                onClick={() => router.push(href({ pick: undefined }))}
              >
                Clear
              </button>
            </div>
          ) : null}

          {data?.queryStatus === "invalid_address" ? (
            <p role="status" className="pf-t-sm m-0 text-pf-fg-2">That address or pool id is not valid.</p>
          ) : null}

          <PanelHeader
            title={boardMeta.label}
            description={
              isFetching && !isLoading
                ? "Refreshing…"
                : "5m and 1h windows · unavailable values are dashes with reasons, never invented zeros"
            }
            level={3}
          />

          <MarketScreener
            markets={isLoading ? undefined : markets}
            loading={isLoading}
            unavailable={isError || (!catalogSettled && !isLoading)}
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
            onRetry={() => {
              void refetch();
            }}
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
          className="ml-auto flex min-w-0 flex-1 basis-[14rem] items-center gap-2 sm:max-w-xs"
          onSubmit={(e) => {
            e.preventDefault();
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
            placeholder="Name, symbol, token, pool, or V4 PoolId"
            className="h-8 w-full min-w-0 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2.5 pf-t-sm text-pf-fg-1 outline-none placeholder:text-pf-fg-3 focus-visible:border-pf-accent"
          />
          <button
            type="submit"
            className="h-8 shrink-0 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-2 px-2.5 pf-t-xs font-medium text-pf-fg-1 hover:border-pf-line-strong"
          >
            Search
          </button>
        </form>
      </div>

      <form
        className="flex min-w-0 flex-wrap items-end gap-2"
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
            setFilterError("Liquidity and volume bounds must be non-negative numbers. Max age must be a positive number of hours, at most one year. Blank clears a bound.");
            return;
          }
          setFilterError(null);
          const active = activeDraft === "1h" || activeDraft === "24h" || activeDraft === "7d" ? activeDraft : undefined;
          router.push(href({
            minLiq: minLiqBound.value,
            maxLiq: maxLiqBound.value,
            minVol: minVolBound.value,
            maxVol: maxVolBound.value,
            active,
            maxAge: ageOk && ageText ? ageText : undefined,
          }));
        }}
      >
        <label className="flex min-w-[8rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
          Min liquidity USD
          <input
            value={liqDraft}
            inputMode="decimal"
            onChange={(e) => setLiqDraft(e.target.value)}
            placeholder="Known liquidity only"
            className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 outline-none focus-visible:border-pf-accent"
          />
        </label>
        <label className="flex min-w-[8rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
          Max liquidity USD
          <input
            value={maxLiqDraft}
            inputMode="decimal"
            onChange={(e) => setMaxLiqDraft(e.target.value)}
            placeholder="Known liquidity only"
            className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 outline-none focus-visible:border-pf-accent"
          />
        </label>
        <label className="flex min-w-[8rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
          Min 24h volume USD
          <input
            value={minVolDraft}
            inputMode="decimal"
            onChange={(e) => setMinVolDraft(e.target.value)}
            placeholder="Complete USD volume only"
            className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 outline-none focus-visible:border-pf-accent"
          />
        </label>
        <label className="flex min-w-[8rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
          Max 24h volume USD
          <input
            value={maxVolDraft}
            inputMode="decimal"
            onChange={(e) => setMaxVolDraft(e.target.value)}
            placeholder="Complete USD volume only"
            className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 outline-none focus-visible:border-pf-accent"
          />
        </label>
        <label className="flex min-w-[8rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
          Active within
          <select
            value={activeDraft}
            onChange={(e) => setActiveDraft(e.target.value)}
            className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 outline-none focus-visible:border-pf-accent"
          >
            <option value="">Any</option>
            <option value="1h">1h</option>
            <option value="24h">24h</option>
            <option value="7d">7d</option>
          </select>
        </label>
        <label className="flex min-w-[8rem] flex-col gap-1 pf-t-xs text-pf-fg-3">
          Max age (hours)
          <input
            value={ageDraft}
            inputMode="decimal"
            onChange={(e) => setAgeDraft(e.target.value)}
            placeholder="From created time"
            className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-1 px-2 pf-t-sm text-pf-fg-1 outline-none focus-visible:border-pf-accent"
          />
        </label>
        <button
          type="submit"
          className="h-8 rounded-[var(--pf-radius)] border border-pf-line bg-pf-ink-2 px-2.5 pf-t-xs font-medium text-pf-fg-1 hover:border-pf-line-strong"
        >
          Apply filters
        </button>
        <p className="pf-t-xs m-0 max-w-[36rem] text-pf-fg-3">
          Column sort reorders this page only. Unknown liquidity or incomplete volume does not pass a bound. Clearing search restores this board. On hosted Discovery these bounds stay unavailable instead of treating a missing value as zero.
        </p>
        {filterError ? <p role="alert" className="pf-t-xs m-0 text-pf-fg-2">{filterError}</p> : null}
        {board === "new" ? (
          <p className="pf-t-xs m-0 max-w-[36rem] text-pf-fg-3" data-new-launches-filters>
            Active within and max age only narrow the 7-day New launches set. They do not rank it.
          </p>
        ) : null}
      </form>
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
    "inline-flex h-7 items-center rounded-[var(--pf-radius)] border px-2.5 pf-t-xs font-medium",
    active
      ? "border-pf-accent/50 bg-pf-ink-2 text-pf-fg-1"
      : "border-pf-line bg-transparent text-pf-fg-2 hover:border-pf-line-strong hover:text-pf-fg-1",
  );
}
