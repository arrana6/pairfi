/**
 * Pure helpers for the Layer 1 Discovery market screener (4663 only).
 * No React, no fetching, no database. Pages and the screener component compose these.
 *
 * Rules:
 *  - missing `windows` ⇒ unavailable (never invent 0)
 *  - incomplete coverage ⇒ counts/volume withheld (dash + reason), never shown as totals
 *  - measured zero only when coverage is "complete"
 *  - market links only via marketRefFrom / discoveryMarketHref
 *  - chain 46630 never appears on this surface
 */
import type { DiscoveryMarketRow } from "@/hooks/use-api";
import type { DiscoveryTerminalWindows, DiscoveryWindowMetrics } from "@/lib/discovery/terminal-metrics";
import { DISCOVERY_CHAIN_ID, discoveryMarketHref, marketRefFrom } from "@/lib/terminal/market-ref";
import type { ActiveSort, CoverageNote, SortDirection } from "@/components/terminal-ui";
import { freshnessFromAge, type FreshnessStatus } from "@/components/terminal-ui/freshness";

export const SCREENER_CHAIN_ID = DISCOVERY_CHAIN_ID; // 4663
export const NATIVE_CHAIN_ID_FORBIDDEN = 46630;

export const MISSING_WINDOWS_REASON = "Window metrics not provided by the data source.";
export const INCOMPLETE_WINDOW_REASON = "Partial window coverage — totals withheld until coverage is complete.";
/** Same 15-minute observation window the market workspace uses. Unknown age is never fresh. */
export const SCREENER_STALE_AFTER_SECONDS = 15 * 60;
export const V3_LIQUIDITY_USD_REASON =
  "Uniswap V3 USD liquidity is not indexed. Null is not zero and is not a reserve.";
export const V3_LIQUIDITY_USD_LABEL = "USD not indexed";
export const UNKNOWN_LIQUIDITY_USD_REASON =
  "USD liquidity was not reported for this pool. A blank is not zero.";

/** Visitor-facing copy must not blame a database, a host, or an operator setup. */
const INFRA_BLAME = /database|postgres|prisma|localhost|local indexer|local db|hosted discovery api/i;

/** Shown when a ranked board is empty because ranking itself is unavailable. */
export const RANKING_WITHHELD_NOTE = "Unranked markets are not listed on this board.";

/** Active filters follow the last indexed swap. They are not a complete activity census. */
export function activeFilterNote(window: "1h" | "24h" | "7d"): string {
  return `Active ${window} keeps pools whose last indexed swap is inside that window. Pools with no indexed swap are excluded. Incomplete indexing can omit swaps, so this is not a full activity count.`;
}

export type ScreenerVenueFilter = "all" | "uniswap-v2" | "uniswap-v3" | "uniswap-v4";
export type ScreenerBoard = "all" | "new" | "volume" | "trending" | "gainers" | "losers";
export type ScreenerWorkspace = ScreenerBoard;

export type ScreenerPresent =
  | { kind: "value"; value: string | number }
  | { kind: "unavailable"; reason: string };

export type ScreenerSortColumn =
  | "pair"
  | "price"
  | "m5"
  | "h1"
  | "h24"
  | "liquidity"
  | "vol5m"
  | "vol1h"
  | "vol24h"
  | "buys"
  | "sells"
  | "txns"
  | "age";

export const SCREENER_VENUE_OPTIONS: ReadonlyArray<{ id: ScreenerVenueFilter; label: string; venueId?: string }> = [
  { id: "all", label: "All" },
  { id: "uniswap-v2", label: "Uniswap V2", venueId: "uniswap-v2" },
  { id: "uniswap-v3", label: "Uniswap V3", venueId: "uniswap-v3" },
  { id: "uniswap-v4", label: "Uniswap V4", venueId: "uniswap-v4" },
];

export function isScreenerVenueFilter(value: string | null | undefined): value is ScreenerVenueFilter {
  return value === "all" || value === "uniswap-v2" || value === "uniswap-v3" || value === "uniswap-v4";
}

export function venueParam(filter: ScreenerVenueFilter): string | undefined {
  return filter === "all" ? undefined : filter;
}

const VENUE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * Venue query forwarded to Discovery. Known chips map as before. Any other well-formed venue id,
 * including a future `uniswap-v3`, is passed through. Garbage is dropped (treated as All).
 */
export function screenerVenueParam(raw: string | null | undefined): string | undefined {
  if (!raw || raw === "all") return undefined;
  if (isScreenerVenueFilter(raw)) return venueParam(raw);
  return VENUE_ID.test(raw) ? raw : undefined;
}

export const SCREENER_BOARDS: ReadonlyArray<{ id: ScreenerBoard; label: string; description: string }> = [
  { id: "all", label: "All", description: "" },
  { id: "new", label: "New launches", description: "" },
  { id: "volume", label: "Volume", description: "" },
  { id: "trending", label: "Trending", description: "" },
  { id: "gainers", label: "Gainers", description: "" },
  { id: "losers", label: "Losers", description: "" },
];

/** Truncated hex / full address — never treat these as an official ticker. */
const ADDRESSISH_SYMBOL = /^(?:0x[\da-f]{6,}(?:…|\.\.\.)[\da-f]{3,}|0x[\da-f]{20,})$/i;

export function isOfficialScreenerSymbol(value: string | null | undefined): value is string {
  if (typeof value !== "string") return false;
  const text = value.trim();
  if (!text || text === "—") return false;
  if (ADDRESSISH_SYMBOL.test(text)) return false;
  if (/^0x/i.test(text)) return false;
  return true;
}

/**
 * Primary PAIR label: official base/quote tickers when present.
 * Never lead with hex when a real symbol exists on the row or in `pair`.
 */
export function screenerPairSymbols(row: {
  pair?: string | null;
  base?: { symbol?: string | null; name?: string | null } | null;
  quote?: { symbol?: string | null; name?: string | null } | null;
}): { baseSymbol: string; quoteSymbol: string } {
  const [pairBase, pairQuote] = (row.pair ?? "").split("/");
  const pick = (symbol: string | null | undefined, fromPair: string | undefined, name: string | null | undefined): string => {
    if (isOfficialScreenerSymbol(symbol)) return symbol.trim();
    if (isOfficialScreenerSymbol(fromPair)) return fromPair.trim();
    if (isOfficialScreenerSymbol(name) && name.trim().length <= 16) return name.trim();
    const fallback = (fromPair ?? symbol ?? "").trim();
    return fallback || "—";
  };
  return {
    baseSymbol: pick(row.base?.symbol, pairBase, row.base?.name),
    quoteSymbol: pick(row.quote?.symbol, pairQuote, row.quote?.name),
  };
}

/** Short pool id for the PAIR secondary line (venue · pool). */
export function screenerPoolShort(poolId: string | null | undefined, chars = 4): string {
  if (typeof poolId !== "string" || !poolId.trim()) return "";
  const id = poolId.trim();
  if (id.length <= chars * 2 + 2) return id;
  return `${id.slice(0, chars + 2)}…${id.slice(-chars)}`;
}

export function parseScreenerBoard(board: string | null | undefined, legacyNew: boolean): ScreenerBoard {
  if (board === "new" || board === "volume" || board === "trending" || board === "gainers" || board === "losers" || board === "all") {
    return board;
  }
  return legacyNew ? "new" : "all";
}

export function isScreenerSortColumn(value: string | null | undefined): value is ScreenerSortColumn {
  return value === "pair" || value === "price" || value === "m5" || value === "h1" || value === "h24" || value === "liquidity"
    || value === "vol5m" || value === "vol1h" || value === "vol24h" || value === "buys" || value === "sells" || value === "txns" || value === "age";
}

/** 24h change from the market row (board-aligned). Blank stays unavailable — never invent 0. */
export function present24hChange(row: Pick<DiscoveryMarketRow, "change24hPct">): ScreenerPresent {
  if (row.change24hPct != null && String(row.change24hPct).trim() !== "") {
    return { kind: "value", value: row.change24hPct };
  }
  return { kind: "unavailable", reason: "24h change not reported for this pool." };
}

/**
 * 24h USD volume from the market row. Incomplete/unavailable metricsCoverage withholds the figure.
 * Measured zero only when a numeric string is present.
 */
export function present24hVolumeUsd(
  row: Pick<DiscoveryMarketRow, "volume24hUsd" | "metricsCoverage">,
): ScreenerPresent {
  if (row.metricsCoverage === "incomplete") {
    return { kind: "unavailable", reason: INCOMPLETE_WINDOW_REASON };
  }
  if (row.volume24hUsd != null && String(row.volume24hUsd).trim() !== "") {
    return { kind: "value", value: row.volume24hUsd };
  }
  return { kind: "unavailable", reason: "24h USD volume not reported for this pool." };
}

/** Exact market page href, or null when the row is not a well-formed 4663 Discovery identity. */
export function screenerMarketHref(row: Pick<DiscoveryMarketRow, "chainId" | "venueId" | "poolId">): string | null {
  if (Number(row.chainId) === NATIVE_CHAIN_ID_FORBIDDEN) return null;
  const ref = marketRefFrom({ chainId: row.chainId, venueId: row.venueId, poolId: row.poolId });
  if (!ref || ref.chainId !== SCREENER_CHAIN_ID) return null;
  return discoveryMarketHref(ref);
}

export function venueLabel(venueId: string, venueName?: string | null): string {
  if (venueId === "uniswap-v2") return "Uniswap V2";
  if (venueId === "uniswap-v3") return "Uniswap V3";
  if (venueId === "uniswap-v4") return "Uniswap V4";
  return venueName?.trim() || venueId;
}

function windowOf(windows: DiscoveryTerminalWindows | undefined | null, key: "m5" | "h1"): DiscoveryWindowMetrics | null {
  if (!windows) return null;
  const w = windows[key];
  return w && typeof w === "object" ? w : null;
}

/** Price change for a closed window. Incomplete coverage may still carry a change; missing/null is a dash. */
export function presentWindowChange(windows: DiscoveryTerminalWindows | undefined | null, key: "m5" | "h1"): ScreenerPresent {
  const w = windowOf(windows, key);
  if (!w) return { kind: "unavailable", reason: MISSING_WINDOWS_REASON };
  if (w.priceChangePct !== null && w.priceChangePct !== undefined && String(w.priceChangePct).trim() !== "") {
    return { kind: "value", value: w.priceChangePct };
  }
  return {
    kind: "unavailable",
    reason: w.priceChangeReason ?? w.reason ?? MISSING_WINDOWS_REASON,
  };
}

/**
 * Gainers/Losers board rank key. Only complete 1h windows with a finite priceChangePct rank.
 * Incomplete coverage never becomes 0.
 */
export function rankableH1ChangePct(windows: DiscoveryTerminalWindows | undefined | null): number | null {
  const w = windowOf(windows, "h1");
  if (!w || w.coverage !== "complete") return null;
  if (w.priceChangePct == null || String(w.priceChangePct).trim() === "") return null;
  const n = Number(w.priceChangePct);
  return Number.isFinite(n) ? n : null;
}

/**
 * USD volume for a closed window. Incomplete/unavailable coverage never returns a number (including 0).
 * Measured zero only when coverage is complete.
 */
export function presentWindowVolumeUsd(windows: DiscoveryTerminalWindows | undefined | null, key: "m5" | "h1"): ScreenerPresent {
  const w = windowOf(windows, key);
  if (!w) return { kind: "unavailable", reason: MISSING_WINDOWS_REASON };
  if (w.coverage === "incomplete") {
    return { kind: "unavailable", reason: w.reason ?? INCOMPLETE_WINDOW_REASON };
  }
  if (w.coverage === "unavailable") {
    return { kind: "unavailable", reason: w.reason ?? MISSING_WINDOWS_REASON };
  }
  // coverage === "complete"
  if (w.volumeUsd !== null && w.volumeUsd !== undefined && String(w.volumeUsd).trim() !== "") {
    return { kind: "value", value: w.volumeUsd };
  }
  return {
    kind: "unavailable",
    reason: w.volumeUsdReason ?? w.reason ?? "USD volume unavailable for this window.",
  };
}

/**
 * Activity count (buys / sells / trades) from a closed window.
 * Incomplete coverage withholds the count — never invent 0, never treat partial as complete.
 */
export function presentWindowCount(
  windows: DiscoveryTerminalWindows | undefined | null,
  key: "m5" | "h1",
  field: "buys" | "sells" | "trades",
): ScreenerPresent {
  const w = windowOf(windows, key);
  if (!w) return { kind: "unavailable", reason: MISSING_WINDOWS_REASON };
  if (w.coverage === "incomplete") {
    return { kind: "unavailable", reason: w.reason ?? INCOMPLETE_WINDOW_REASON };
  }
  if (w.coverage === "unavailable") {
    return { kind: "unavailable", reason: w.reason ?? MISSING_WINDOWS_REASON };
  }
  const raw = w[field];
  if (typeof raw === "number" && Number.isFinite(raw)) return { kind: "value", value: raw };
  return { kind: "unavailable", reason: w.reason ?? MISSING_WINDOWS_REASON };
}

/** h1 is the screener's activity window for Buys / Sells / Transactions. */
export function presentBuys(windows: DiscoveryTerminalWindows | undefined | null): ScreenerPresent {
  return presentWindowCount(windows, "h1", "buys");
}
export function presentSells(windows: DiscoveryTerminalWindows | undefined | null): ScreenerPresent {
  return presentWindowCount(windows, "h1", "sells");
}
export function presentTxns(windows: DiscoveryTerminalWindows | undefined | null): ScreenerPresent {
  return presentWindowCount(windows, "h1", "trades");
}

/** On-chain creation age in seconds. Invalid / future timestamps → null (never claim 0s age). */
export function marketAgeSeconds(createdAt: string | null | undefined, nowMs = Date.now()): number | null {
  if (typeof createdAt !== "string" || !createdAt.trim()) return null;
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  const seconds = Math.floor((nowMs - ts) / 1000);
  return seconds < 0 ? null : seconds;
}

function numericSortKey(present: ScreenerPresent): number | null {
  if (present.kind !== "value") return null;
  const n = typeof present.value === "number" ? present.value : Number(present.value);
  return Number.isFinite(n) ? n : null;
}

function priceSortKey(row: DiscoveryMarketRow): number | null {
  if (row.priceUsd == null || row.priceUsd === "") return null;
  const n = Number(row.priceUsd);
  return Number.isFinite(n) ? n : null;
}

function liquiditySortKey(row: DiscoveryMarketRow): number | null {
  return numericSortKey(presentLiquidityUsd(row));
}

/**
 * USD liquidity. A reported zero stays a zero. Uniswap V3 null is not indexed USD,
 * and any other blank is unreported — neither is shown as $0.
 */
export function presentLiquidityUsd(row: { venueId?: string | null; liquidityUsd?: string | null }): ScreenerPresent {
  const raw = row.liquidityUsd;
  if (raw != null && String(raw).trim() !== "") return { kind: "value", value: String(raw) };
  if (row.venueId === "uniswap-v3") return { kind: "unavailable", reason: V3_LIQUIDITY_USD_REASON };
  return { kind: "unavailable", reason: UNKNOWN_LIQUIDITY_USD_REASON };
}

export function windowCoverageNote(coverage: DiscoveryWindowMetrics["coverage"] | null | undefined): CoverageNote {
  if (coverage === "complete") return "complete";
  if (coverage === "incomplete") return "partial";
  if (coverage === "unavailable") return "unavailable";
  return "unknown";
}

/** Short label for one window chip. "Incomplete window" is the visible form of partial coverage. */
export const WINDOW_COVERAGE_LABEL: Record<CoverageNote, string> = {
  complete: "Complete in scope",
  partial: "Incomplete window",
  unavailable: "Coverage unavailable",
  unknown: "Coverage unknown",
};

/**
 * Indexer certification (`freshness.metricsAsOf`) is the freshness anchor.
 * Last swap is only a fallback when the venue cursor was not sent.
 * The legacy top-level `metricsAsOf` is the 24h window end and must not mark a quiet or behind indexer as fresh.
 */
export function screenerRowFreshness(
  row: {
    freshness?: { lastSwapAt?: string | null; metricsAsOf?: string | null } | null;
    lastSwapAt?: string | null;
    metricsAsOf?: string | null;
  },
  nowMs = Date.now(),
): { status: FreshnessStatus; ageSeconds: number | null } {
  const anchor = row.freshness?.metricsAsOf ?? row.freshness?.lastSwapAt ?? row.lastSwapAt ?? null;
  if (!anchor) return { status: "unknown", ageSeconds: null };
  const parsed = Date.parse(anchor);
  if (!Number.isFinite(parsed)) return { status: "unknown", ageSeconds: null };
  const ageSeconds = Math.floor((nowMs - parsed) / 1000);
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0) return { status: "unknown", ageSeconds: null };
  return { status: freshnessFromAge(ageSeconds, SCREENER_STALE_AFTER_SECONDS), ageSeconds };
}

/** Oldest readable checkpoint. One fresh venue does not make a stale venue fresh. */
export function indexerCheckpointFreshness(
  checkpoints: readonly { updatedAt?: string | null }[] | null | undefined,
  nowMs = Date.now(),
  staleAfterSeconds = SCREENER_STALE_AFTER_SECONDS,
): { status: FreshnessStatus; ageSeconds: number | null } {
  if (!checkpoints || checkpoints.length === 0) return { status: "unknown", ageSeconds: null };
  let oldest: number | null = null;
  for (const checkpoint of checkpoints) {
    const parsed = Date.parse(checkpoint.updatedAt ?? "");
    if (!Number.isFinite(parsed)) return { status: "unknown", ageSeconds: null };
    if (oldest == null || parsed < oldest) oldest = parsed;
  }
  if (oldest == null) return { status: "unknown", ageSeconds: null };
  const ageSeconds = Math.floor((nowMs - oldest) / 1000);
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0) return { status: "unknown", ageSeconds: null };
  return { status: freshnessFromAge(ageSeconds, staleAfterSeconds), ageSeconds };
}

/** Honest catalog note. Complete flags describe PairFi's scan, not the whole chain. */
export function indexingHistoryNote(
  history: { v2Complete?: boolean; v4Complete?: boolean } | null | undefined,
): string | null {
  if (!history) return null;
  const pending: string[] = [];
  if (history.v2Complete === false) pending.push("Uniswap V2");
  if (history.v4Complete === false) pending.push("Uniswap V4");
  if (pending.length === 0) return null;
  return `Historical indexing is still incomplete for ${pending.join(" and ")}. Listed pools are only the markets PairFi has indexed.`;
}

export const TERMINAL_SCREENER_RETURN_KEY = "pairfi.terminal.screener";

/** Remember the screener URL so a market can return to the same board and filters. */
export function rememberTerminalScreener(href: string): void {
  if (typeof sessionStorage === "undefined") return;
  if (!isTerminalScreenerHref(href)) return;
  sessionStorage.setItem(TERMINAL_SCREENER_RETURN_KEY, href);
}

export function terminalScreenerReturnHref(fallback = "/discovery"): string {
  if (typeof sessionStorage === "undefined") return fallback;
  const raw = sessionStorage.getItem(TERMINAL_SCREENER_RETURN_KEY);
  return raw && isTerminalScreenerHref(raw) ? raw : fallback;
}

function isTerminalScreenerHref(href: string): boolean {
  if (!href.startsWith("/discovery") || href.startsWith("/discovery/markets")) return false;
  if (href.includes("://") || href.includes("\\")) return false;
  return true;
}

export function rankingUnavailableCopy(
  board: ScreenerBoard | undefined,
  rankingReason: string | null | undefined,
): { title: string; description: string; badgeDetail: string } {
  const badgeDetail = "Showing all markets · not ranked";
  const safeReason = rankingReason && rankingReason.trim() && !INFRA_BLAME.test(rankingReason) ? rankingReason.trim() : null;
  if (rankingReason?.includes("cannot apply them")) {
    return {
      title: "Filters unavailable",
      description: "Showing all markets.",
      badgeDetail,
    };
  }
  if (board === "trending") {
    return {
      title: "Trending ranking unavailable",
      description: safeReason ?? "Showing all markets.",
      badgeDetail,
    };
  }
  if (board === "volume") {
    return {
      title: "Volume ranking unavailable",
      description: safeReason ?? "Showing all markets.",
      badgeDetail,
    };
  }
  if (board === "gainers") {
    return {
      title: "Gainers ranking unavailable",
      description: safeReason ?? "Showing all markets.",
      badgeDetail,
    };
  }
  if (board === "losers") {
    return {
      title: "Losers ranking unavailable",
      description: safeReason ?? "Showing all markets.",
      badgeDetail,
    };
  }
  return {
    title: "Ranking unavailable",
    description: safeReason ?? "Showing all markets.",
    badgeDetail,
  };
}

function compareNullableNumber(a: number | null, b: number | null, direction: SortDirection): number {
  // Unavailable sorts last in both directions so real zeros stay visible.
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const diff = a - b;
  return direction === "asc" ? diff : -diff;
}

function sortKeyFor(row: DiscoveryMarketRow, columnId: ScreenerSortColumn, nowMs: number): number | string | null {
  switch (columnId) {
    case "pair": {
      const { baseSymbol, quoteSymbol } = screenerPairSymbols(row);
      return `${baseSymbol}/${quoteSymbol}`.toLowerCase();
    }
    case "price":
      return priceSortKey(row);
    case "m5":
      return numericSortKey(presentWindowChange(row.windows, "m5"));
    case "h1":
      return numericSortKey(presentWindowChange(row.windows, "h1"));
    case "h24":
      return numericSortKey(present24hChange(row));
    case "liquidity":
      return liquiditySortKey(row);
    case "vol5m":
      return numericSortKey(presentWindowVolumeUsd(row.windows, "m5"));
    case "vol1h":
      return numericSortKey(presentWindowVolumeUsd(row.windows, "h1"));
    case "vol24h":
      return numericSortKey(present24hVolumeUsd(row));
    case "buys":
      return numericSortKey(presentBuys(row.windows));
    case "sells":
      return numericSortKey(presentSells(row.windows));
    case "txns":
      return numericSortKey(presentTxns(row.windows));
    case "age":
      return marketAgeSeconds(row.createdAt, nowMs);
    default:
      return null;
  }
}

/**
 * Client-side sort of the loaded page. Default (null sort) keeps API order (newest-first).
 * Unavailable numeric cells sort last; never coerces unavailable → 0 for ordering.
 */
export function sortScreenerRows(
  rows: readonly DiscoveryMarketRow[],
  sort: ActiveSort | null | undefined,
  nowMs = Date.now(),
): DiscoveryMarketRow[] {
  if (!sort) return [...rows];
  const columnId = sort.columnId as ScreenerSortColumn;
  const direction = sort.direction;
  return [...rows].sort((a, b) => {
    const ka = sortKeyFor(a, columnId, nowMs);
    const kb = sortKeyFor(b, columnId, nowMs);
    if (typeof ka === "string" || typeof kb === "string") {
      const sa = typeof ka === "string" ? ka : "";
      const sb = typeof kb === "string" ? kb : "";
      const cmp = sa.localeCompare(sb);
      return direction === "asc" ? cmp : -cmp;
    }
    return compareNullableNumber(ka, kb, direction);
  });
}

/** Coverage note for FreshnessPill. Unavailable wins over incomplete; incomplete is partial, never complete. */
export function screenerCoverageNote(
  windows: DiscoveryTerminalWindows | undefined | null,
): CoverageNote {
  if (!windows?.m5 || !windows?.h1) return "unknown";
  const notes = [windowCoverageNote(windows.m5.coverage), windowCoverageNote(windows.h1.coverage)];
  if (notes.every((note) => note === "complete")) return "complete";
  if (notes.some((note) => note === "unavailable")) return "unavailable";
  if (notes.some((note) => note === "unknown")) return "unknown";
  if (notes.some((note) => note === "partial")) return "partial";
  return "unknown";
}

/** Reject any accidental native-chain (46630) row on the 4663 screener surface. */
export function isAllowedScreenerMarket(row: Pick<DiscoveryMarketRow, "chainId">): boolean {
  const chainId = Number(row.chainId);
  if (!Number.isFinite(chainId)) return false;
  // Explicit 46630 rejection keeps the two chains from mixing even if SCREENER_CHAIN_ID were ever mis-set.
  if (chainId === NATIVE_CHAIN_ID_FORBIDDEN) return false;
  return chainId === SCREENER_CHAIN_ID;
}

export function filterScreenerMarkets(rows: readonly DiscoveryMarketRow[]): DiscoveryMarketRow[] {
  return rows.filter(isAllowedScreenerMarket);
}
