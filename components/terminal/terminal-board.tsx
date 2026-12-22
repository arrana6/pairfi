"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Info, Search, SlidersHorizontal } from "lucide-react";
import { ClientTime } from "@/components/client-time";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { BoardScanners } from "@/components/home/board-scanners";
import { StatePill, boardUnranked, readBoardStatus, type DataState } from "@/components/home/data-state";
import { TerminalHeader } from "@/components/home/terminal-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useSearch, useTerminalMarkets, type HomeMarketRow, type TerminalIndexerFreshness, type TerminalMarketsResponse } from "@/hooks/use-api";
import { PUBLIC_COPY } from "@/lib/home/public-copy";
import { classifySearchEvidence, searchEvidenceMessage } from "@/lib/product/search-evidence";
import { presentContractSearch } from "@/lib/home/search-identity";
import { BOARD_PRICE_PROVENANCE_WARNING } from "@/lib/discovery/price-provenance";
import { unavailableBoardActions } from "@/components/terminal/board-empty-actions";
import { formatCount, formatPercent, formatQuotePrice, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

const BOARDS = [
  ["all", "All"],
  ["new", "New"],
  ["volume", "Volume"],
  ["trending", "Trending"],
  ["gainers", "Gainers"],
  ["losers", "Losers"],
  ["liquidity", "Liquidity"],
] as const;

const VENUES = [
  ["all", "All"],
  ["pairfi", "DEXOMO"],
  ["uniswap-v4", "Uniswap V4"],
  ["uniswap-v2", "Uniswap V2"],
] as const;

const SORTS = [
  ["", "Board order"],
  ["age", "Age"],
  ["price", "Price"],
  ["change", "24h change"],
  ["liquidity", "Liquidity"],
  ["volume", "Volume 24h"],
  ["trades", "Trades"],
] as const;
type SortKey = Exclude<(typeof SORTS)[number][0], "">;

const V3_VENUE = "uniswap-v3";
const V3_ABSENT = "Uniswap V3 is not in the live indexer.";
const FILTER_KEYS = ["minLiq", "maxLiq", "minVol", "maxVol", "active"] as const;
const BOARD_LABEL: Record<string, string> = Object.fromEntries(BOARDS);
const SORT_LABEL: Record<string, string> = Object.fromEntries(SORTS);
const RANK_METRIC_LABEL: Record<string, string> = {
  volume: "24h volume",
  liquidity: "liquidity",
  trending: "24h trades",
  gainers: "a 24h change",
  losers: "a 24h change",
};
const FALLBACK_BOARD = "new";

export function TerminalBoard() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <TerminalBoardInner />
    </Suspense>
  );
}

function TerminalBoardInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const board = BOARDS.some(([id]) => id === sp.get("board")) ? sp.get("board")! : "all";
  const rawVenue = sp.get("venue");
  const v3DeepLink = rawVenue === V3_VENUE;
  const venue = v3DeepLink ? V3_VENUE : VENUES.some(([id]) => id === rawVenue) ? rawVenue! : "all";
  const q = sp.get("q") ?? "";
  const sort = SORTS.some(([id]) => id && id === sp.get("sort")) ? (sp.get("sort") as SortKey) : null;
  const sortAsc = sort != null && sp.get("dir") === "asc";
  const [filtersOpen, setFiltersOpen] = useState(false);
  const offset = Math.max(0, Number(sp.get("offset") ?? 0) || 0);
  const limit = 25;
  const filterParams = {
    minLiq: sp.get("minLiq") || undefined,
    maxLiq: sp.get("maxLiq") || undefined,
    minVol: sp.get("minVol") || undefined,
    maxVol: sp.get("maxVol") || undefined,
    active: sp.get("active") || undefined,
  };
  const fixtureCase = sp.get("fixtureCase") === "unavailable" ? "unavailable" : undefined;
  const { data, isLoading, isError } = useTerminalMarkets({ board, venue, offset, limit, ...filterParams, fixtureCase });
  const search = useSearch(q, "terminal");
  const rows = data?.markets ?? [];
  const listedRows = v3DeepLink ? rows.filter((row) => row.venueId === V3_VENUE) : rows;
  const warnings = terminalWarnings(data);
  const v3Notice = v3DeepLink ? warnings.find((warning) => /uniswap v3/i.test(warning)) ?? V3_ABSENT : null;
  const freshness = indexerStatus(data?.indexer);
  const unavailable = !v3DeepLink && ((isError && !data) || (listedRows.length === 0 && Boolean(data?.nativeError || data?.discoveryError)));
  const rankedBoardPending = Boolean(data?.board && (board === "gainers" || board === "losers") && data.board !== board);
  // A ranking error still withholds rows when the response keeps the requested gainers/losers label.
  const moversUnranked = rankedBoardPending || Boolean((board === "gainers" || board === "losers") && data?.rankingError);
  // The source could not apply the requested filters: no rows are presented as matches.
  const filterError = data?.filterError ?? null;
  // /home rows carry no per-market price provenance, so the board says so once instead of per row.
  const boardPriceWarning = listedRows.some((row) => row.source === "discovery" && (row.priceUsd != null || row.priceQuote != null))
    ? BOARD_PRICE_PROVENANCE_WARNING
    : null;

  const href = (next: Record<string, string | undefined>) => {
    const params = new URLSearchParams(sp.toString());
    for (const [key, value] of Object.entries(next)) {
      if (!value) params.delete(key);
      else params.set(key, value);
    }
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };
  const sortHref = (key: SortKey) => href(sort === key ? { sort: key, dir: sortAsc ? undefined : "asc" } : { sort: key, dir: undefined });

  const status = readBoardStatus(data, isLoading && !data, isError);
  const unranked = !q && !isLoading && !sort && boardUnranked(board, listedRows);
  const activeFilters = FILTER_KEYS.filter((key) => sp.get(key)).length;
  const showFilters = filtersOpen || activeFilters > 0;
  const fallback = !q && unavailable && board === "all" && offset === 0 && !isError;
  const notes = q ? [] : [
    ...warnings.filter((warning) => warning !== v3Notice),
    freshness,
    boardPriceWarning,
    data?.nativeError,
    data?.discoveryError,
    data?.rankingError,
    isError && data ? "Refresh unavailable. Showing the previous response." : null,
  ].filter((note, index, all): note is string => Boolean(note) && all.indexOf(note) === index);

  return (
    <section id="terminal" className="min-w-0 scroll-mt-20 space-y-2" aria-label="Terminal markets">
      <TerminalHeader
        status={status}
        search={<SearchBox key={q} q={q} onSubmit={(next) => router.push(href({ q: next || undefined, offset: undefined }))} onClear={q ? () => router.push(href({ q: undefined, offset: undefined })) : undefined} />}
      />

      <div className="rounded-lg border bg-card/40">
        <div className="flex items-center gap-2 border-b px-2 pt-1.5">
          <nav className="-mb-px flex min-w-0 max-w-full flex-1 flex-wrap gap-0.5" aria-label="Market boards">
            {BOARDS.map(([id, label]) => (
              <Link key={id} href={href({ board: id === "all" ? undefined : id, offset: undefined, q: undefined })} className={tab(board === id && !q)} aria-current={board === id && !q ? "page" : undefined}>
                {label}
              </Link>
            ))}
          </nav>
          {q ? null : (
            <div className="hidden shrink-0 items-center gap-1.5 pb-1.5 text-[11px] text-muted-foreground sm:flex" aria-label="Board data state">
              <span title="24h metric window for this board">24h window</span>
              <StatePill state={status.coverage} />
              {data?.count != null && !unavailable ? <span className="tabular">{formatCount(data.count)} markets</span> : null}
            </div>
          )}
        </div>

        {q ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2 text-xs text-muted-foreground" role="status">
            <Search className="size-3.5" aria-hidden />
            Search results for <span className="font-medium text-foreground">“{q}”</span> on Robinhood Chain 4663 Discovery. Robinhood Chain Testnet 46630 is not included.
            <Link href={href({ q: undefined, offset: undefined })} className="ml-auto text-primary">Back to {BOARD_LABEL[board]}</Link>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2 py-1.5">
              <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-1" aria-label="Venues">
                <span className="mr-0.5 shrink-0 text-[11px] text-muted-foreground">DEX</span>
                {VENUES.map(([id, label]) => (
                  <Link key={id} href={href({ venue: id === "all" ? undefined : id, offset: undefined })} className={chip(!v3DeepLink && venue === id)} aria-current={!v3DeepLink && venue === id ? "page" : undefined}>
                    {label}
                  </Link>
                ))}
                <Link href={href({ venue: V3_VENUE, offset: undefined })} className={cn(chip(v3DeepLink), "text-muted-foreground")} aria-current={v3DeepLink ? "page" : undefined} title={V3_ABSENT}>
                  Uniswap V3
                </Link>
              </div>
              <div className="flex w-full items-center justify-end gap-1.5 sm:ml-auto sm:w-auto">
                <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title="Sorts the rows on this page only. Missing values stay last.">
                  Sort
                  <select
                    value={sort ?? ""}
                    onChange={(event) => router.push(href({ sort: event.target.value || undefined, dir: undefined }))}
                    className="h-9 rounded-md border border-[#282D35] bg-[#0D1015] px-1.5 text-xs text-[#F8FAFC]"
                    aria-label="Sort this page"
                  >
                    {SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => setFiltersOpen((open) => !open)}
                  aria-expanded={showFilters}
                  aria-controls="terminal-filters"
                  className={cn("flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors duration-150 motion-reduce:transition-none", showFilters ? "border-white/30 bg-white/10 text-[#F8FAFC]" : "border-[#282D35] text-[#A0A6AF] hover:text-[#F8FAFC]")}
                >
                  <SlidersHorizontal className="size-3.5" aria-hidden />
                  Filters{activeFilters ? <span className="rounded bg-primary/20 px-1 text-[10px] text-primary">{activeFilters}</span> : null}
                </button>
              </div>
            </div>
            <form
              id="terminal-filters"
              key={sp.toString()}
              className={cn("flex-wrap items-end gap-2 border-t px-2 py-2", showFilters ? "flex" : "hidden")}
              aria-label="Market filters"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const read = (name: string) => {
                  const value = String(form.get(name) ?? "").trim();
                  return value && value !== "all" ? value : undefined;
                };
                router.push(href({
                  minLiq: read("minLiq"),
                  maxLiq: read("maxLiq"),
                  minVol: read("minVol"),
                  maxVol: read("maxVol"),
                  active: read("active"),
                  offset: undefined,
                }));
              }}
            >
              <Bound name="minLiq" label="Min liquidity" defaultValue={sp.get("minLiq") ?? ""} />
              <Bound name="maxLiq" label="Max liquidity" defaultValue={sp.get("maxLiq") ?? ""} />
              <Bound name="minVol" label="Min volume" defaultValue={sp.get("minVol") ?? ""} />
              <Bound name="maxVol" label="Max volume" defaultValue={sp.get("maxVol") ?? ""} />
              <label className="text-xs text-muted-foreground">Activity
                <select name="active" defaultValue={sp.get("active") ?? "all"} className="mt-1 block h-8 rounded-md border bg-transparent px-2 text-sm text-foreground">
                  <option value="all">Any</option>
                  <option value="1h">1h</option>
                  <option value="24h">24h</option>
                  <option value="7d">7d</option>
                </select>
              </label>
              <button type="submit" className="min-h-9 rounded-md border border-[#282D35] bg-[#20242B] px-2.5 text-xs text-[#F8FAFC] transition-colors duration-150 hover:bg-[#1B1F26] motion-reduce:transition-none">Apply</button>
              <Link href={href({ minLiq: undefined, maxLiq: undefined, minVol: undefined, maxVol: undefined, active: undefined, offset: undefined })} className="text-xs text-primary">Reset</Link>
              {sp.get("minVol") || sp.get("maxVol") ? <p className="basis-full text-xs text-muted-foreground">Discovery volume uses a complete USDG 24-hour window. DEXOMO volume is the stored 24-hour trade sum, not a cursor-certified window. Missing values stay out of these bounds.</p> : null}
            </form>
            <BoardScanners board={board} boardLabel={BOARD_LABEL[board]} />
          </>
        )}

        {q || !v3Notice || (!isLoading && listedRows.length === 0) ? null : <p role="status" className="border-t px-3 py-2 text-xs text-muted-foreground">{v3Notice}</p>}
        {unranked ? (
          <p role="status" className="flex items-start gap-2 border-t bg-white/[0.03] px-3 py-1.5 text-xs text-[#C5C8CE]">
            <Info className="mt-px size-3.5 shrink-0 text-[#F8FAFC]" aria-hidden />
            {BOARD_LABEL[board]} is not ranked yet: none of these markets report {RANK_METRIC_LABEL[board]}. Rows are shown in indexed order.
          </p>
        ) : null}
        {notes.length ? (
          <details className="group border-t text-xs text-muted-foreground [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 hover:text-foreground">
              <Info className="size-3.5 shrink-0" aria-hidden />
              <span role="status" className="min-w-0 truncate">{notes[0]}</span>
              {notes.length > 1 ? <span className="ml-auto shrink-0 text-[11px]">+{notes.length - 1} more</span> : null}
              <ChevronDown className="size-3.5 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <ul className="space-y-1 px-3 pb-2 pl-8">
              {notes.map((note) => <li key={note} role="status">{note}</li>)}
            </ul>
          </details>
        ) : null}
        {sort && !q && listedRows.length > 0 ? (
          <p role="status" className="flex items-center gap-2 border-t px-3 py-1.5 text-[11px] text-muted-foreground">
            Sorted by <span className="text-foreground">{SORT_LABEL[sort]}</span> {sort === "age" ? (sortAsc ? "oldest first" : "newest first") : sortAsc ? "ascending" : "descending"} · this page only ({listedRows.length} rows) · missing values last
            <Link href={href({ sort: undefined, dir: undefined })} className="ml-auto text-primary">Board order</Link>
          </p>
        ) : null}

        <div className="border-t">
          {q ? (
            <SearchResults query={q} data={search.data} loading={search.isFetching && !search.data} error={search.isError} />
          ) : v3DeepLink && !isLoading && listedRows.length === 0 ? (
            <EmptyState state="not-indexed" title="Uniswap V3 is not indexed" body={v3Notice ?? V3_ABSENT} />
          ) : filterError ? (
            <EmptyState
              state="unavailable"
              title="Filters not available for this board"
              body={`${filterError} No unfiltered rows are shown as matches.`}
              actions={[{ href: href({ minLiq: undefined, maxLiq: undefined, minVol: undefined, maxVol: undefined, active: undefined, offset: undefined }), label: "Clear filters" }]}
            />
          ) : moversUnranked ? (
            <EmptyState
              state="incomplete"
              title={`${board === "gainers" ? "Gainers" : "Losers"} ranking not available`}
              body={`${board === "gainers" ? "Gainers" : "Losers"} includes only markets with a recorded 24h change. ${data?.rankingError ?? "This response is not that ranking."} Recency-sorted rows are not shown as a ranking.`}
              actions={[{ href: href({ board: undefined, offset: undefined }), label: "View all markets" }]}
            />
          ) : fallback ? (
            <FallbackBoard
              reason={[data?.discoveryError, data?.nativeError].filter(Boolean).join(" · ") || "The market source did not respond"}
              venue={venue}
              filters={filterParams}
              sort={sort}
              sortAsc={sortAsc}
              sortHref={sortHref}
              switchHref={href({ board: FALLBACK_BOARD, offset: undefined })}
            />
          ) : unavailable ? (
            <EmptyState
              state="unavailable"
              title={`${BOARD_LABEL[board]} board unavailable`}
              body={data?.discoveryError || data?.nativeError ? `${[data?.discoveryError, data?.nativeError].filter(Boolean).join(" · ")}. No placeholder rows are shown.` : "The market source did not respond. No placeholder rows are shown."}
              actions={unavailableBoardActions(
                board,
                BOARDS.filter(([id]) => id !== board && id !== "all").slice(0, 3).map(([id, label]) => ({ href: href({ board: id, offset: undefined }), label: `Try ${label}` })),
                href({ board: undefined, offset: undefined }),
              )}
            />
          ) : !isLoading && listedRows.length === 0 ? (
            <EmptyState
              state="unknown"
              title={emptyBoardCopy(board, offset)}
              body={board === "gainers" || board === "losers" ? "A 24h change needs a full day of indexed prices for a market." : "Only indexed on-chain markets appear here."}
              actions={board === "gainers" || board === "losers" ? [{ href: href({ board: undefined, offset: undefined }), label: "View all markets" }, { href: href({ board: "new", offset: undefined }), label: "Try New" }, { href: href({ board: "volume", offset: undefined }), label: "Try Volume" }] : []}
            />
          ) : (
            <Rows rows={isLoading && !data ? undefined : sortRows(listedRows, sort, sortAsc)} loading={isLoading && !data} offset={offset} sort={sort} sortAsc={sortAsc} sortHref={sortHref} />
          )}
        </div>

        {!q && !v3DeepLink && !moversUnranked && data && (offset > 0 || (!unavailable && data.nextOffset != null)) ? (
          <div className="flex items-center justify-between border-t px-3 py-2 text-sm">
            {offset === 0 ? (
              <span className="text-muted-foreground" aria-disabled="true">Previous</span>
            ) : (
              <Link href={href({ offset: offset - limit > 0 ? String(offset - limit) : undefined })} className="text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70">
                Previous
              </Link>
            )}
            <p className="tabular text-xs text-muted-foreground">
              {data.count == null ? "Markets" : `${formatCount(offset + 1)}–${formatCount(Math.min(offset + listedRows.length, data.count))} of ${formatCount(data.count)} markets`}
            </p>
            {data.nextOffset == null ? (
              <span className="text-muted-foreground" aria-disabled="true">Next</span>
            ) : (
              <Link href={href({ offset: String(data.nextOffset) })} className="text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70">
                Next
              </Link>
            )}
          </div>
        ) : null}
      </div>
      <p className="px-1 text-[11px] text-muted-foreground">— means the value is not reported for that market. DEXOMO never fills missing prices, liquidity, or volume with zeros.</p>
    </section>
  );
}

/** Shown only when the All board is unavailable: renders the New board, clearly labeled, instead of an empty screen. */
function FallbackBoard({ reason, venue, filters, sort, sortAsc, sortHref, switchHref }: {
  reason: string;
  venue: string;
  filters: Record<string, string | undefined>;
  sort: SortKey | null;
  sortAsc: boolean;
  sortHref: (key: SortKey) => string;
  switchHref: string;
}) {
  const { data, isLoading } = useTerminalMarkets({ board: FALLBACK_BOARD, venue, offset: 0, limit: 25, ...filters });
  const rows = data?.markets ?? [];
  if (!isLoading && rows.length === 0) {
    return <EmptyState state="unavailable" title="All board unavailable" body={`${reason}. The New board returned no rows either. No placeholder rows are shown.`} />;
  }
  return (
    <>
      <p role="status" className="flex flex-wrap items-center gap-2 bg-amber-400/[0.05] px-3 py-1.5 text-xs text-amber-100/90" data-fallback-board={FALLBACK_BOARD}>
        <StatePill state="unavailable" label="All unavailable" />
        <span>{reason}. Showing the {BOARD_LABEL[FALLBACK_BOARD]} board instead{data?.count != null ? ` (${formatCount(data.count)} markets)` : ""}.</span>
        <Link href={switchHref} className="ml-auto text-primary">Open {BOARD_LABEL[FALLBACK_BOARD]}</Link>
      </p>
      <Rows rows={isLoading && !data ? undefined : sortRows(rows, sort, sortAsc)} loading={isLoading && !data} offset={0} sort={sort} sortAsc={sortAsc} sortHref={sortHref} />
    </>
  );
}

function Rows(props: { rows?: HomeMarketRow[]; loading: boolean; offset: number; sort: SortKey | null; sortAsc: boolean; sortHref: (key: SortKey) => string }) {
  return (
    <>
      <BoardTable {...props} />
      <BoardCards rows={props.rows} loading={props.loading} />
    </>
  );
}

function EmptyState({ state, title, body, actions = [] }: { state: DataState; title: string; body: string; actions?: { href: string; label: string }[] }) {
  return (
    <div role="status" className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <StatePill state={state} />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-md text-xs text-muted-foreground">{body}</p>
      {actions.length ? (
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          {actions.map((action) => (
            <Link key={action.href} href={action.href} className="rounded-md border px-2.5 py-1 text-xs hover:border-primary/40">{action.label}</Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SearchBox({ q, onSubmit, onClear }: { q: string; onSubmit: (value: string) => void; onClear?: () => void }) {
  const [draft, setDraft] = useState(q);
  return (
    <form
      role="search"
      className="relative flex min-w-0 items-center"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft.trim());
      }}
    >
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="Token, symbol, or pool"
        aria-label="Search markets"
        enterKeyHint="search"
        className="h-11 w-full rounded-lg border border-[#282D35] bg-[#0D1015] pl-9 pr-24 text-base text-[#F8FAFC] placeholder:text-[#868686] transition-colors duration-150 focus:border-white/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 motion-reduce:transition-none sm:text-sm"
      />
      <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
        {onClear ? <button type="button" onClick={onClear} className="rounded px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground">Clear</button> : null}
        <button type="submit" className="min-h-8 rounded-md bg-white px-2.5 py-1 text-xs font-medium text-[#07090D] transition-colors duration-150 hover:bg-[#E7E9ED] active:bg-[#D8DCE2] motion-reduce:transition-none">Search</button>
      </span>
    </form>
  );
}

function compareKey(row: HomeMarketRow): string | null {
  if (row.source === "pairfi") {
    const pairId = row.id.startsWith("pairfi:") ? row.id.slice("pairfi:".length) : "";
    return /^0x[0-9a-f]{64}$/i.test(pairId) ? `46630:pairfi-native:${pairId.toLowerCase()}` : null;
  }
  const key = row.id.startsWith("discovery:") ? row.id.slice("discovery:".length) : "";
  return key.split(":").length >= 3 ? key : null;
}

function Bound({ name, label, defaultValue }: { name: string; label: string; defaultValue: string }) {
  return (
    <label className="text-xs text-muted-foreground">{label}
      <input name={name} defaultValue={defaultValue} inputMode="decimal" className="mt-1 block h-8 w-28 rounded-md border bg-transparent px-2 text-sm text-foreground" />
    </label>
  );
}

function SearchResults({ query, data, loading, error }: { query: string; data: ReturnType<typeof useSearch>["data"]; loading: boolean; error: boolean }) {
  const markets = data?.markets ?? [];
  const tokens = (data?.tokens ?? []).filter((token) => token.source === "discovery");
  if (loading && !data) {
    return <div className="p-4"><Skeleton className="h-40 w-full" /></div>;
  }
  const contract = presentContractSearch(data?.identity, query, markets);
  const evidence = data?.queryStatus === "invalid_address"
    ? "invalid"
    : classifySearchEvidence({
        query,
        loading: false,
        error: error && !data,
        indexedHit: markets.length > 0 || tokens.length > 0,
      });
  if (evidence !== "indexed" && !contract) {
    return <div role="status" className="p-8 text-center text-sm text-muted-foreground">{searchEvidenceMessage(evidence, "terminal")}</div>;
  }
  return (
    <>
      {contract ? (
        <div role="status" className="px-3 pt-3 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">{contract.heading}</p>
          <p className="mt-1">{contract.detail}</p>
          {contract.symbol || contract.name ? <p className="mt-1">{[contract.symbol, contract.name].filter(Boolean).join(" · ")}</p> : null}
          <p className="mt-1">{contract.absentFromIndex ? "No indexed market. The contract identification stands on its own." : `${contract.indexedMarketCount} indexed markets.`}</p>
          <p>{contract.liquidity.label}</p>
        </div>
      ) : (
        <p role="status" className="px-3 pt-3 text-xs text-muted-foreground">{searchEvidenceMessage("indexed", "terminal")}</p>
      )}
      {tokens.length ? (
        <ul className="divide-y divide-white/5 border-b border-[#282D35]" aria-label="Token results">
          {tokens.map((token) => {
            const href = token.href ?? `/discovery/assets/${token.address}`;
            return (
              <li key={`token-${token.address}`}>
                <Link href={href} className="flex min-h-12 items-center justify-between gap-3 px-3 py-2 hover:bg-white/[0.045]">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{token.symbol}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{token.name} · {shortHex(token.address)}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{token.marketCount} matched pairs</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
      {evidence !== "indexed" || markets.length === 0 ? null : <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-[#12151B] text-[11px] tracking-normal text-[#A0A6AF]">
            <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
              <th className="text-left">Pair</th>
              <th className="text-left">Venue</th>
              <th className="text-left">Chain</th>
              <th className="text-right">Price</th>
              <th className="text-right">Liquidity</th>
              <th className="text-right">Volume</th>
              <th className="text-right"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="[&>tr]:border-t [&>tr]:border-[#282D35]">
            {markets.map((market) => {
              const href = searchHref(market);
              return (
              <tr key={`${market.source ?? "market"}:${market.pairId}`} className="group transition-colors duration-150 hover:bg-white/[0.045] motion-reduce:transition-none">
                <td className="px-3 py-2">
                  {href ? <Link href={href} className="block leading-tight">
                    <span className="block font-medium group-hover:text-primary">{market.symbol}</span>
                    <span className="mono block text-[10px] text-muted-foreground">{market.baseAddress ? shortHex(market.baseAddress) : market.name}</span>
                  </Link> : <span className="block leading-tight"><span className="block font-medium">{market.symbol}</span><span className="mono block text-[10px] text-muted-foreground">{market.baseAddress ? shortHex(market.baseAddress) : market.name}</span></span>}
                </td>
                <td className="px-3 text-muted-foreground">{market.venueLabel ?? (market.source === "pairfi" ? "DEXOMO" : "—")}</td>
                <td className="whitespace-nowrap px-3 text-xs text-muted-foreground">{searchChain(market.source)}</td>
                <td className="tabular px-3 text-right">{dash(market.priceUsd, (value) => formatUsd(value, false))}</td>
                <td className="tabular px-3 text-right">{dash(market.liquidityUsd, (value) => formatUsd(value))}</td>
                <td className="tabular px-3 text-right">{dash(market.volume24hUsd, (value) => formatUsd(value))}</td>
                <td className="px-3 text-right text-[11px]">{href ? <Link href={href} className="inline-flex items-center gap-0.5 font-medium text-primary">Open<ChevronRight className="size-3" aria-hidden /></Link> : <span className="text-muted-foreground">No detail route</span>}</td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-white/5 md:hidden" aria-label="Search results">
        {markets.map((market) => {
          const href = searchHref(market);
          const body = (
            <>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate font-medium">{market.symbol}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{market.venueLabel ?? (market.source === "pairfi" ? "DEXOMO" : "—")} · {searchChain(market.source)}</span>
              </span>
              <span className="tabular shrink-0 text-right text-sm">{dash(market.priceUsd, (value) => formatUsd(value, false))}</span>
            </>
          );
          return (
            <li key={`${market.source ?? "market"}:${market.pairId}`}>
              {href ? <Link href={href} className="flex min-h-14 items-center gap-3 px-3 py-3 transition-colors duration-150 active:bg-white/[0.06] motion-reduce:transition-none">{body}</Link> : <div className="flex min-h-14 items-center gap-3 px-3 py-3">{body}</div>}
            </li>
          );
        })}
      </ul>
      </>}
    </>
  );
}

function BoardTable({ rows, loading, offset, sort, sortAsc, sortHref }: { rows?: HomeMarketRow[]; loading?: boolean; offset: number; sort: SortKey | null; sortAsc: boolean; sortHref: (key: SortKey) => string }) {
  const head = (key: SortKey, label: string, title?: string) => (
    <th className="text-right" title={title} aria-sort={sort === key ? (sortAsc ? "ascending" : "descending") : undefined}>
      <Link href={sortHref(key)} scroll={false} className={cn("inline-flex items-center gap-0.5 hover:text-foreground", sort === key && "text-foreground")}>
        {label}
        {sort === key ? (sortAsc ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />) : null}
      </Link>
    </th>
  );
  return (
    <div className="hidden max-h-[72vh] overflow-auto md:block">
      <table className="w-full min-w-[980px] text-sm">
        <thead className="sticky top-0 z-10 bg-[#12151B] text-[11px] tracking-normal text-[#A0A6AF] shadow-[inset_0_-1px_0] shadow-[#282D35]">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
            <th className="w-10 text-right">#</th>
            <th className="text-left">Pair</th>
            <th className="text-left">DEX · chain</th>
            {head("price", "Price")}
            {head("change", "24h", "Quote change when indexed prices span 24 hours")}
            {head("liquidity", "Liquidity")}
            {head("volume", "Volume 24h")}
            {head("trades", "Trades")}
            {head("age", "Age", "Time since the pool was created")}
            <th className="text-right"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="[&>tr]:border-t [&>tr]:border-[#282D35]">
          {loading && Array.from({ length: 8 }).map((_, index) => (
            <tr key={index}><td colSpan={10} className="px-3 py-2"><Skeleton className="h-7 w-full" /></td></tr>
          ))}
          {rows?.map((row, index) => (
            <tr key={row.id} className="group transition-colors duration-150 hover:bg-white/[0.045] motion-reduce:transition-none" data-market-source={row.source}>
              <td className="tabular w-10 px-3 text-right text-[11px] text-muted-foreground">{sort ? index + 1 : offset + index + 1}</td>
              <td className="px-3 py-1.5">
                <Link href={row.href} className="flex items-center gap-2.5 leading-tight" data-market-href={row.href}>
                  <PairGlyph row={row} />
                  <span className="min-w-0">
                    <span className="block min-w-0 max-w-[220px] truncate font-medium group-hover:text-primary" title={`${row.base.symbol}/${row.quote.symbol}`}>
                      {row.base.symbol}<span className="text-muted-foreground">/{row.quote.symbol}</span>
                    </span>
                    <span className="block max-w-[220px] truncate text-[11px] text-muted-foreground">
                      {row.native ? "DEXOMO-native" : row.base.name || row.pair}
                    </span>
                  </span>
                </Link>
              </td>
              <td className="px-3">
                <span className="flex items-center gap-1.5">
                  <VenueBadge classification={row.classification} venueName={row.venueLabel} venueId={row.venueId} />
                  <span className="mono text-[10px] text-muted-foreground" title={row.chainLabel || undefined}>{row.chainId || "—"}</span>
                </span>
              </td>
              <td className="tabular px-3 text-right">{priceCell(row)}</td>
              <td className={cn("tabular px-3 text-right", changeClass(row.change24hPct))} title={row.change24hPct == null || row.change24hPct === "" ? "Indexed prices do not span 24 hours" : undefined}>{row.change24hPct == null || row.change24hPct === "" ? "—" : formatPercent(row.change24hPct)}</td>
              <td className="tabular px-3 text-right">{sizeCell(row, "liquidity")}</td>
              <td className="tabular px-3 text-right">{sizeCell(row, "volume")}</td>
              <td className="tabular px-3 text-right">{row.trades == null ? "—" : formatCount(row.trades)}</td>
              <td className="tabular whitespace-nowrap px-3 text-right text-xs text-muted-foreground">{row.createdAt ? <ClientTime date={row.createdAt} /> : "—"}</td>
              <td className="whitespace-nowrap px-3 text-right text-[11px]">
                {compareKey(row) ? <Link href={`/compare?markets=${encodeURIComponent(compareKey(row)!)}`} className="mr-3 text-muted-foreground hover:text-primary">Compare</Link> : null}
                <Link href={row.href} className="inline-flex items-center gap-0.5 font-medium text-primary">Open<ChevronRight className="size-3" aria-hidden /></Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BoardCards({ rows, loading }: { rows?: HomeMarketRow[]; loading?: boolean }) {
  return (
    <ul className="divide-y divide-white/5 md:hidden" aria-label="Markets">
      {loading && Array.from({ length: 6 }).map((_, index) => <li key={index} className="p-3"><Skeleton className="h-10 w-full" /></li>)}
      {rows?.map((row) => (
        <li key={row.id} data-market-source={row.source}>
          <Link href={row.href} className="flex min-h-14 items-center gap-3 px-3 py-3 transition-colors duration-150 active:bg-white/[0.06] motion-reduce:transition-none" data-market-href={row.href}>
            <PairGlyph row={row} />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="min-w-0 truncate font-medium" title={`${row.base.symbol}/${row.quote.symbol}`}>{row.base.symbol}<span className="text-muted-foreground">/{row.quote.symbol}</span></span>
                <span className="shrink-0 whitespace-nowrap"><VenueBadge classification={row.classification} venueName={row.venueLabel} venueId={row.venueId} /></span>
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                Liq {sizeCell(row, "liquidity")} · Vol {sizeCell(row, "volume")} · {row.trades == null ? "—" : formatCount(row.trades)} trades{row.createdAt ? <> · <ClientTime date={row.createdAt} /></> : null}
              </span>
            </span>
            <span className="shrink-0 text-right leading-tight">
              <span className="tabular block text-sm">{priceCell(row)}</span>
              <span className={cn("tabular block text-[11px]", changeClass(row.change24hPct))}>{row.change24hPct == null || row.change24hPct === "" ? "—" : formatPercent(row.change24hPct)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function PairGlyph({ row }: { row: HomeMarketRow }) {
  return (
    <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-md border text-[10px] font-semibold", row.native ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200" : "border-white/10 bg-white/[0.04] text-foreground/80")}>
      {row.base.symbol.slice(0, 3).toUpperCase()}
    </span>
  );
}

/** Same units as the cells: USD when the row reports USD, otherwise the quote amount grouped by quote token. */
function sortValue(row: HomeMarketRow, key: SortKey): { group: string; value: number } | null {
  const num = (value: string | number | null | undefined) => {
    if (value == null || value === "") return null;
    const amount = Number(value);
    return Number.isFinite(amount) ? amount : null;
  };
  const quoted = (usd: string | null | undefined, quote: string | null | undefined, preferQuote: boolean) => {
    const usdValue = preferQuote ? null : num(usd);
    if (usdValue != null) return { group: "", value: usdValue };
    const quoteValue = num(quote);
    return quoteValue == null ? null : { group: row.quote.symbol, value: quoteValue };
  };
  const fromValue = (value: number | null) => (value == null ? null : { group: "", value });
  if (key === "age") return fromValue(row.createdAt ? Date.parse(row.createdAt) || null : null);
  if (key === "price") return quoted(row.priceUsd, row.priceQuote, false);
  if (key === "change") return fromValue(num(row.change24hPct));
  if (key === "trades") return fromValue(row.trades);
  if (key === "liquidity") return quoted(row.liquidityUsd, row.liquidityQuote, row.source === "discovery");
  return quoted(row.volume24hUsd, row.volumeQuote, row.source === "discovery");
}

function sortRows(rows: HomeMarketRow[], sort: SortKey | null, asc: boolean): HomeMarketRow[] {
  if (!sort) return rows;
  const keyed = rows.map((row, index) => ({ row, index, key: sortValue(row, sort) }));
  keyed.sort((a, b) => {
    if (!a.key || !b.key) return a.key ? -1 : b.key ? 1 : a.index - b.index;
    if (a.key.group !== b.key.group) return a.key.group.localeCompare(b.key.group);
    const diff = asc ? a.key.value - b.key.value : b.key.value - a.key.value;
    return diff || a.index - b.index;
  });
  return keyed.map((item) => item.row);
}

function shortHex(value: string) {
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}

function searchHref(market: NonNullable<ReturnType<typeof useSearch>["data"]>["markets"][number]) {
  if (market.href) return market.href;
  if (market.source === "discovery") return null;
  return `/pairs/${market.pairId}`;
}

function chip(active: boolean) {
  return cn("inline-flex min-h-9 shrink-0 items-center rounded-md border px-2.5 text-xs transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 motion-reduce:transition-none", active ? "border-white/30 bg-white/10 text-[#F8FAFC]" : "border-transparent text-[#A0A6AF] hover:bg-white/[0.04] hover:text-[#F8FAFC]");
}

function tab(active: boolean) {
  return cn("inline-flex min-h-10 shrink-0 items-center border-b-2 px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 motion-reduce:transition-none", active ? "border-white text-[#F8FAFC]" : "border-transparent text-[#A0A6AF] hover:text-[#F8FAFC]");
}

function dash(value: string | number | null | undefined, format?: (value: string | number) => string) {
  if (value == null || value === "") return "—";
  return format ? format(value) : String(value);
}

function priceCell(row: HomeMarketRow) {
  if (row.priceUsd != null) return formatUsd(row.priceUsd, false);
  if (row.priceQuote != null) return formatQuotePrice(row.priceQuote, row.quote.symbol);
  return "—";
}

function sizeCell(row: HomeMarketRow, kind: "liquidity" | "volume") {
  const quote = kind === "liquidity" ? row.liquidityQuote : row.volumeQuote;
  const usd = kind === "liquidity" ? row.liquidityUsd : row.volume24hUsd;
  if (row.source === "discovery") {
    if (quote == null || quote === "") return "—";
    return formatQuotePrice(quote, row.quote.symbol);
  }
  return dash(usd, (value) => formatUsd(value));
}

function changeClass(value: string | null) {
  if (value == null || value === "") return "text-muted-foreground";
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount === 0) return "";
  return amount > 0 ? "text-emerald-300" : "text-rose-300";
}

function emptyBoardCopy(board: string, offset: number) {
  if (offset > 0) return "No markets on this page";
  if (board === "gainers" || board === "losers") return "No markets with a recorded 24h change.";
  return PUBLIC_COPY.noMarkets;
}

function terminalWarnings(data: TerminalMarketsResponse | undefined) {
  const values = [data?.warning, data?.warnings, data?.meta?.warnings].flatMap((value) => Array.isArray(value) ? value : value ? [value] : []);
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function indexerStatus(indexer: TerminalMarketsResponse["indexer"]) {
  const freshness = indexer?.freshness;
  if (!freshness) return null;
  const lead = freshnessLead(freshness);
  if (!lead) return null;
  const venues = (indexer?.venues ?? []).map((venue) => {
    const name = venueName(venue.venueId);
    const block = venue.lastBlock == null || venue.lastBlock === "" ? null : `block ${venue.lastBlock}`;
    const updated = venue.updatedAt ? `updated ${venue.updatedAt}` : null;
    const detail = [block, updated].filter(Boolean).join(", ");
    return detail ? `${name} (${detail})` : name;
  });
  return venues.length ? `${lead} ${venues.join(" · ")}` : lead;
}

function freshnessLead(freshness: TerminalIndexerFreshness | string) {
  if (freshness === "stale") return "The indexer is stale.";
  if (freshness === "unavailable") return "Indexer status is unavailable.";
  if (freshness === "unknown") return "Indexer freshness is unknown.";
  if (freshness === "fresh") return "Indexer freshness: fresh.";
  return null;
}

function venueName(venueId: string | undefined) {
  if (venueId === "pairfi" || venueId === "pairfi-native") return "DEXOMO";
  if (venueId === "uniswap-v4") return "Uniswap V4";
  if (venueId === "uniswap-v2") return "Uniswap V2";
  if (venueId === "uniswap-v3") return "Uniswap V3";
  return venueId || "Venue";
}

function searchChain(source: "pairfi" | "discovery" | undefined) {
  if (source === "pairfi") return "Robinhood Chain Testnet · 46630";
  if (source === "discovery") return "Robinhood Chain · 4663";
  return "—";
}
