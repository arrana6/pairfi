/**
 * Pure helpers for the Discovery market overview.
 * Uses only fields already returned by GET /api/discovery/markets and GET /api/discovery/status.
 * Missing figures stay unavailable. Totals are never invented from a partial page.
 */
import type { DiscoveryMarketRow } from "@/hooks/use-api";
import {
  filterScreenerMarkets,
  present24hVolumeUsd,
  presentLiquidityUsd,
  screenerMarketHref,
  type ScreenerPresent,
} from "@/components/terminal/market-screener-model";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export const OVERVIEW_PAGE_NOTE =
  "Liquidity and transaction lists rank only the current catalog page. They are not a chain-wide ranking.";

export const RANKING_UNAVAILABLE_OVERVIEW =
  "This board cannot be ranked from the current Discovery read. No substitute ranking is shown.";

/** Discovery asset page for a 20-byte token address. Malformed addresses stay unlinked. */
export function discoveryAssetHref(address: string | null | undefined): string | null {
  if (typeof address !== "string") return null;
  const trimmed = address.trim();
  if (!ADDRESS.test(trimmed)) return null;
  return `/discovery/assets/${trimmed.toLowerCase()}`;
}

export function overviewMarketHref(row: Pick<DiscoveryMarketRow, "chainId" | "venueId" | "poolId">): string | null {
  return screenerMarketHref(row);
}

/** 24h trade count. Incomplete coverage withholds the figure. A missing count is never shown as 0. */
export function presentTrades24h(
  row: Pick<DiscoveryMarketRow, "trades24h" | "metricsCoverage">,
): ScreenerPresent {
  if (row.metricsCoverage === "incomplete") {
    return { kind: "unavailable", reason: "Partial window coverage — totals withheld until coverage is complete." };
  }
  if (typeof row.trades24h === "number" && Number.isFinite(row.trades24h)) {
    return { kind: "value", value: row.trades24h };
  }
  return { kind: "unavailable", reason: "24h trade count not reported for this pool." };
}

function numericPresent(present: ScreenerPresent): number | null {
  if (present.kind !== "value") return null;
  const n = typeof present.value === "number" ? present.value : Number(present.value);
  return Number.isFinite(n) ? n : null;
}

function takeRanked(
  rows: readonly DiscoveryMarketRow[],
  score: (row: DiscoveryMarketRow) => number | null,
  take: number,
): DiscoveryMarketRow[] {
  return filterScreenerMarkets(rows)
    .map((row) => ({ row, score: score(row) }))
    .filter((item): item is { row: DiscoveryMarketRow; score: number } => item.score != null)
    .sort((a, b) => b.score - a.score)
    .slice(0, take)
    .map((item) => item.row);
}

/** Highest reported USD liquidity on the loaded page. Unreported and V3-null rows are omitted, never treated as 0. */
export function rankOverviewLiquidity(rows: readonly DiscoveryMarketRow[], take = 6): DiscoveryMarketRow[] {
  return takeRanked(rows, (row) => numericPresent(presentLiquidityUsd(row)), take);
}

/** Highest complete 24h USD volume on the loaded page. Incomplete coverage is omitted. */
export function rankOverviewVolume(rows: readonly DiscoveryMarketRow[], take = 6): DiscoveryMarketRow[] {
  return takeRanked(rows, (row) => numericPresent(present24hVolumeUsd(row)), take);
}

/** Highest complete 24h trade count on the loaded page. Incomplete coverage is omitted. */
export function rankOverviewActivity(rows: readonly DiscoveryMarketRow[], take = 6): DiscoveryMarketRow[] {
  return takeRanked(rows, (row) => numericPresent(presentTrades24h(row)), take);
}

export function overviewRowsForBoard(
  markets: readonly DiscoveryMarketRow[] | undefined,
  ranking: "ranked" | "unavailable" | "unranked" | undefined,
  board: "trending" | "gainers" | "losers" | "volume",
): { rows: DiscoveryMarketRow[]; withheld: boolean } {
  const allowed = filterScreenerMarkets(markets ?? []);
  if (ranking === "unavailable" && (board === "gainers" || board === "losers")) {
    return { rows: [], withheld: true };
  }
  return { rows: allowed.slice(0, 6), withheld: false };
}
