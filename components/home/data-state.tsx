import type { HomeMarketRow, TerminalMarketsResponse } from "@/hooks/use-api";
import { cn } from "@/lib/utils";

export type DataState = "live" | "stale" | "incomplete" | "unavailable" | "not-indexed" | "unknown" | "loading";

const STATE_LABEL: Record<DataState, string> = {
  live: "Live",
  stale: "Stale",
  incomplete: "Incomplete",
  unavailable: "Unavailable",
  "not-indexed": "Not indexed",
  unknown: "Not reported",
  loading: "Checking",
};

const STATE_TONE: Record<DataState, string> = {
  live: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
  stale: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  incomplete: "border-sky-400/30 bg-sky-400/10 text-sky-200",
  unavailable: "border-rose-400/30 bg-rose-400/10 text-rose-200",
  "not-indexed": "border-white/10 bg-white/[0.03] text-muted-foreground",
  unknown: "border-white/10 bg-white/[0.03] text-muted-foreground",
  loading: "border-white/10 bg-white/[0.03] text-muted-foreground",
};

const DOT_TONE: Record<DataState, string> = {
  live: "bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400/60",
  stale: "bg-amber-400",
  incomplete: "bg-sky-400",
  unavailable: "bg-rose-400",
  "not-indexed": "bg-white/25",
  unknown: "bg-white/25",
  loading: "bg-white/25 animate-pulse",
};

export function StatePill({ state, label, className }: { state: DataState; label?: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none", STATE_TONE[state], className)} data-state={state}>
      <span className={cn("size-1.5 rounded-full", DOT_TONE[state])} aria-hidden />
      {label ?? STATE_LABEL[state]}
    </span>
  );
}

export type VenueStatus = { venueId: string; label: string; state: DataState; lastBlock: string | null; updatedAt: string | null };

const LIVE_VENUES = [
  ["uniswap-v2", "Uniswap V2"],
  ["uniswap-v4", "Uniswap V4"],
] as const;

export type BoardStatus = {
  /** Head freshness of the Discovery index. */
  freshness: DataState;
  /** 24h metric window coverage for the rows in this response. */
  coverage: DataState;
  asOf: string | null;
  venues: VenueStatus[];
  warnings: string[];
};

/** The route reports freshness in `meta` and venues as an object; older shapes used `indexer.freshness` and an array. */
export function readBoardStatus(data: TerminalMarketsResponse | undefined, isLoading: boolean, isError: boolean): BoardStatus {
  if (!data) {
    const state: DataState = isLoading ? "loading" : isError ? "unavailable" : "unknown";
    return { freshness: state, coverage: state, asOf: null, venues: LIVE_VENUES.map(([venueId, label]) => ({ venueId, label, state, lastBlock: null, updatedAt: null })), warnings: [] };
  }
  const indexer = data.indexer as { freshness?: string; venues?: unknown } | null | undefined;
  const meta = data.meta as { freshness?: string | null; coverage?: string | null; asOf?: string | null; warnings?: string[] | null } | null | undefined;
  const venues = readVenues(indexer?.venues);
  const freshness = freshnessState(meta?.freshness ?? indexer?.freshness ?? null);
  const coverage = coverageState(meta?.coverage ?? null, data.markets);
  const values = [data.warning, data.warnings, meta?.warnings].flatMap((value) => (Array.isArray(value) ? value : value ? [value] : []));
  return {
    freshness,
    coverage,
    asOf: meta?.asOf ?? null,
    venues,
    warnings: [...new Set(values.map((value) => value.trim()).filter(Boolean))],
  };
}

function readVenues(raw: unknown): VenueStatus[] {
  const entries = new Map<string, { lastBlock?: unknown; updatedAt?: unknown; freshness?: unknown }>();
  if (Array.isArray(raw)) {
    for (const item of raw) if (item && typeof item === "object" && "venueId" in item) entries.set(String(item.venueId), item);
  } else if (raw && typeof raw === "object") {
    for (const [venueId, item] of Object.entries(raw)) if (item && typeof item === "object") entries.set(venueId, item);
  }
  return LIVE_VENUES.map(([venueId, label]) => {
    const item = entries.get(venueId);
    const lastBlock = item?.lastBlock == null || item.lastBlock === "" ? null : String(item.lastBlock);
    const updatedAt = typeof item?.updatedAt === "string" ? item.updatedAt : null;
    return { venueId, label, state: item ? freshnessState(typeof item.freshness === "string" ? item.freshness : null) : "unknown", lastBlock, updatedAt };
  });
}

function freshnessState(value: string | null): DataState {
  if (value === "fresh") return "live";
  if (value === "stale") return "stale";
  if (value === "unavailable") return "unavailable";
  return "unknown";
}

function coverageState(value: string | null, rows: HomeMarketRow[] | undefined): DataState {
  if (value === "complete") return "live";
  if (value === "incomplete") return "incomplete";
  if (value === "unavailable") return "unavailable";
  if (rows?.some((row) => row.metricsCoverage === "incomplete")) return "incomplete";
  return "unknown";
}

const RANKED_METRIC: Record<string, (row: HomeMarketRow) => unknown> = {
  volume: (row) => row.volume24hUsd ?? row.volumeQuote,
  liquidity: (row) => row.liquidityUsd ?? row.liquidityQuote,
  trending: (row) => row.trades24h,
  gainers: (row) => row.change24hPct,
  losers: (row) => row.change24hPct,
};

/** True when a ranked board came back but none of its rows carry the metric it ranks by. */
export function boardUnranked(board: string, rows: HomeMarketRow[]): boolean {
  const metric = RANKED_METRIC[board];
  if (!metric || rows.length === 0) return false;
  return rows.every((row) => {
    const value = metric(row);
    return value == null || value === "";
  });
}
