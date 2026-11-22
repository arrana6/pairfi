/**
 * Discovery-only New / Volume / Trending / Gainers / Losers pages for the 4663 terminal.
 *
 * Reuses `homeCatalogQuery` with native markets excluded. Does not call `listHomeMarkets`
 * (that merges 46630 when the venue is All) and does not use the hosted candidate fallback
 * that orders volume by id or trending by last swap.
 *
 * Volume window: closed 24h from `metricWindow` (end floored to 5 minutes).
 * Trending score, ranking only, same as `homeTrendingScore`:
 *   volume24hUsd + trades24h * 25 + recencyBoost
 *   recencyBoost = last swap < 1h → 100; < 24h → 10; else 0
 * Incomplete volume stays NULL. If no metric cursor covers the window, the board is
 * `unavailable` and is not labeled as ranked.
 *
 * Gainers / Losers: ranked only from complete Stage 1 terminal windows (`windows.h1`),
 * using honest `priceChangePct`. Incomplete or missing % is never invented and never ranked.
 * Board-level gate: a Discovery metric cursor must cover the closed 1h window end.
 */
import { Prisma } from "@/lib/generated/prisma/client";
import { homeCatalogQuery, nextCatalogOffset, type CatalogPage } from "@/lib/home/catalog-query";
import type { HomeVenue } from "@/lib/home/ranking";
import type { CatalogBounds } from "@/lib/home/ranking";
import { catalogBoundsActive } from "@/lib/home/ranking";
import { invalidHexMarketQuery } from "@/lib/discovery/identity";
import { USDG_ADDRESS } from "@/lib/discovery/constants";
import { prisma } from "@/lib/discovery/db";
import { metricWindow } from "@/lib/discovery/rolling-metrics";
import {
  terminalWindowBounds,
  type DiscoveryMarketWindowMetrics,
  type DiscoveryTerminalWindows,
} from "@/lib/discovery/terminal-metrics";
import { discoveryChainId } from "@/lib/discovery/venues";
import { clampLimit, marketView, type DiscoveryMarketView } from "@/lib/discovery/view";
import {
  asMarket,
  discoveryListWhere,
  findDiscoveryMarketIds,
  maps,
  terminalWindows,
  volume24h,
  type DiscoveryListFilter,
} from "@/lib/discovery/queries-local";

export const TERMINAL_BOARDS = ["new", "volume", "trending", "gainers", "losers"] as const;
export type TerminalBoard = (typeof TERMINAL_BOARDS)[number];
export type TerminalRanking = "ranked" | "unavailable" | "unranked";

export type TerminalMarketsPage = {
  markets: DiscoveryMarketView[];
  nextCursor: string | null;
  nextOffset: number | null;
  count: number;
  board: TerminalBoard | null;
  ranking: TerminalRanking;
  rankingReason: string | null;
  queryStatus?: "invalid_address";
};

const VENUE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SEARCH_ID_CAP = 5000;
const MOVERS_WINDOW_BATCH = 50;

export const TERMINAL_RANKING_COVERAGE_REASON =
  "24h metric coverage is incomplete, so this board is not ranked. Volume and trending stay unlabeled until a Discovery metric cursor covers the closed 24h window.";

export const TERMINAL_MOVERS_COVERAGE_REASON =
  "1h terminal window coverage is incomplete, so this board is not ranked. Gainers and losers stay unlabeled until a Discovery metric cursor covers the closed 1h window.";

export const TERMINAL_RANKING_HOSTED_REASON =
  "Volume, Trending, Gainers, and Losers ranking runs on the local Discovery database. This process is using the hosted Discovery API, which serves the newest-first list and does not rank those boards.";

export const TERMINAL_FILTER_HOSTED_REASON =
  "Liquidity, volume, activity, and age filters run on the local Discovery database. This process is using the hosted Discovery API, which cannot apply them without treating missing liquidity, volume, or last-swap time as zero.";

export function isTerminalBoard(value: unknown): value is TerminalBoard {
  return typeof value === "string" && (TERMINAL_BOARDS as readonly string[]).includes(value);
}

export function isMoversBoard(board: TerminalBoard): board is "gainers" | "losers" {
  return board === "gainers" || board === "losers";
}

/**
 * Rankable 1h % only when Stage 1 coverage is complete and priceChangePct is a finite number.
 * Incomplete windows and missing % never become 0 for ranking.
 */
export function rankableH1ChangePct(windows: DiscoveryTerminalWindows | null | undefined): number | null {
  const h1 = windows?.h1;
  if (!h1 || h1.coverage !== "complete") return null;
  if (h1.priceChangePct == null || String(h1.priceChangePct).trim() === "") return null;
  const n = Number(h1.priceChangePct);
  return Number.isFinite(n) ? n : null;
}

export function parseNonNegativeDecimal(raw: string | null | undefined): string | null | "invalid" {
  if (raw == null || raw.trim() === "") return null;
  const text = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return "invalid";
  return text;
}

export function parsePositiveHours(raw: string | null | undefined): number | null | "invalid" {
  if (raw == null || raw.trim() === "") return null;
  const text = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return "invalid";
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0 || n > 24 * 365) return "invalid";
  return n;
}

/** Known chip venues stay HomeVenue values. Any other well-formed venue id (including a future uniswap-v3) is forwarded as `venueId`. */
export function terminalVenueArgs(venue: string | null | undefined): { venue: HomeVenue; venueId?: string } {
  if (!venue || venue === "all" || venue === "pairfi") return { venue: "all" };
  if (venue === "uniswap-v2" || venue === "uniswap-v4") return { venue };
  if (VENUE_ID.test(venue)) return { venue: "all", venueId: venue };
  return { venue: "all" };
}

export function emptyTerminalPage(board: TerminalBoard | null, ranking: TerminalRanking, rankingReason: string | null): TerminalMarketsPage {
  return { markets: [], nextCursor: null, nextOffset: null, count: 0, board, ranking, rankingReason };
}

async function cursorCovers(db: Prisma.TransactionClient, now: Date, chainId: number, venueId?: string): Promise<boolean> {
  const { start, end } = metricWindow(now);
  const rows = venueId
    ? await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM "DiscoveryMetricCursor"
        WHERE id = ${`${chainId}:${venueId}`} AND since <= ${start} AND through >= ${end}
        LIMIT 1`
    : await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM "DiscoveryMetricCursor"
        WHERE since <= ${start} AND through >= ${end}
        LIMIT 1`;
  return rows.length > 0;
}

/** Board-level gate for Gainers/Losers: cursor must cover the closed 1h terminal window. */
async function terminalH1CursorCovers(db: Prisma.TransactionClient, now: Date, chainId: number, venueId?: string): Promise<boolean> {
  const { h1 } = terminalWindowBounds(now);
  const start = new Date(h1.startMs);
  const end = new Date(h1.endMs);
  const rows = venueId
    ? await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM "DiscoveryMetricCursor"
        WHERE id = ${`${chainId}:${venueId}`} AND since <= ${start} AND through >= ${end}
        LIMIT 1`
    : await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM "DiscoveryMetricCursor"
        WHERE since <= ${start} AND through >= ${end}
        LIMIT 1`;
  return rows.length > 0;
}

function passesCatalogBounds(
  market: { liquidityUsd: string | null; lastSwapAt: Date | null },
  volumeUsd: string | null | undefined,
  bounds: CatalogBounds | undefined,
  now: Date,
): boolean {
  if (!catalogBoundsActive(bounds) || !bounds) return true;
  if (bounds.minLiq != null) {
    if (market.liquidityUsd == null || Number(market.liquidityUsd) < bounds.minLiq) return false;
  }
  if (bounds.maxLiq != null) {
    if (market.liquidityUsd == null || Number(market.liquidityUsd) > bounds.maxLiq) return false;
  }
  if (bounds.minVol != null) {
    if (volumeUsd == null || Number(volumeUsd) < bounds.minVol) return false;
  }
  if (bounds.maxVol != null) {
    if (volumeUsd == null || Number(volumeUsd) > bounds.maxVol) return false;
  }
  if (bounds.active) {
    if (!market.lastSwapAt) return false;
    const span = bounds.active === "1h" ? 3_600_000 : bounds.active === "24h" ? 86_400_000 : 7 * 86_400_000;
    const sinceActive = now.getTime() - span;
    const last = market.lastSwapAt.getTime();
    if (!Number.isFinite(last) || last < sinceActive || last > now.getTime()) return false;
  }
  return true;
}

async function listMoversBoard(params: DiscoveryListFilter & { board: "gainers" | "losers" }): Promise<TerminalMarketsPage> {
  const board = params.board;
  if (params.q && invalidHexMarketQuery(params.q)) {
    return { ...emptyTerminalPage(board, "ranked", null), queryStatus: "invalid_address" as const };
  }
  const chainId = params.chainId ?? discoveryChainId();
  const limit = clampLimit(String(params.limit ?? 50));
  const rawOffset = Number(params.offset ?? 0);
  const offset = Number.isSafeInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;
  const now = new Date();
  const { venue, venueId } = terminalVenueArgs(params.venue);
  const weekHours = 7 * 24;
  const maxAgeHours = params.neu
    ? params.maxAgeHours != null ? Math.min(params.maxAgeHours, weekHours) : weekHours
    : params.maxAgeHours ?? null;
  const filters = { ...params, maxAgeHours, neu: false };
  const listVenue = venueId ?? (venue === "all" ? null : venue);
  const { h1 } = terminalWindowBounds(now);

  const covered = await prisma.$transaction(
    (tx) => terminalH1CursorCovers(tx, now, chainId, listVenue ?? undefined),
    { maxWait: 2_000, timeout: 4_000 },
  );
  if (!covered) return emptyTerminalPage(board, "unavailable", TERMINAL_MOVERS_COVERAGE_REASON);

  const where = await discoveryListWhere({ ...filters, chainId, venue: listVenue });
  // Only markets with a swap in/after the closed 1h window can have an in-window price change.
  where.lastSwapAt = { gte: new Date(h1.startMs) };
  const idRows = await prisma.discoveredMarket.findMany({
    where,
    select: { id: true },
    take: SEARCH_ID_CAP + 1,
  });
  if (idRows.length > SEARCH_ID_CAP) {
    return emptyTerminalPage(
      board,
      "unavailable",
      "Too many active pools to rank Gainers/Losers at once. Narrow the venue, search, or filters.",
    );
  }
  if (idRows.length === 0) return emptyTerminalPage(board, "ranked", null);

  const ids = idRows.map((row) => row.id);
  const rows = await prisma.discoveredMarket.findMany({ where: { id: { in: ids } } });
  const markets = rows.map((row) => asMarket(row)).filter((row): row is NonNullable<typeof row> => row != null);
  const { assets, venues } = await maps(chainId, markets, prisma);
  const vols = await volume24h(markets, assets, prisma, now);

  const windowsById = new Map<string, DiscoveryMarketWindowMetrics>();
  for (let i = 0; i < markets.length; i += MOVERS_WINDOW_BATCH) {
    const batch = markets.slice(i, i + MOVERS_WINDOW_BATCH);
    const batchWindows = await terminalWindows(batch, assets, prisma, now);
    for (const [id, metrics] of batchWindows) windowsById.set(id, metrics);
  }

  type Ranked = { market: (typeof markets)[number]; change: number; volumeUsd: string | null };
  const ranked: Ranked[] = [];
  for (const market of markets) {
    const vol = vols.get(market.id);
    if (!passesCatalogBounds(market, vol?.usd ?? null, params.bounds, now)) continue;
    const terminal = windowsById.get(market.id);
    const change = rankableH1ChangePct(terminal?.windows);
    if (change === null) continue;
    ranked.push({ market, change, volumeUsd: vol?.usd ?? null });
  }

  ranked.sort((a, b) => {
    const diff = board === "gainers" ? b.change - a.change : a.change - b.change;
    if (diff !== 0) return diff;
    return a.market.id.localeCompare(b.market.id);
  });

  const page = ranked.slice(offset, offset + limit);
  const views = page.map(({ market }) => {
    const vol = vols.get(market.id);
    const terminal = windowsById.get(market.id);
    return marketView(market, assets, venues, {
      volume24hQuote: vol?.quote ?? null,
      volume24hUsd: vol?.usd ?? null,
      trades24h: vol?.trades ?? null,
      metricsComplete: vol?.complete ?? false,
      metricsAsOf: metricWindow(now).end.toISOString(),
      buys24h: vol?.buys ?? null,
      sells24h: vol?.sells ?? null,
      ...(terminal ?? {}),
    });
  });

  const end = offset + views.length;
  return {
    markets: views,
    nextCursor: null,
    nextOffset: views.length > 0 && end < ranked.length ? end : null,
    count: views.length,
    board,
    ranking: "ranked",
    rankingReason: null,
  };
}

export async function listTerminalBoard(params: DiscoveryListFilter & { board: TerminalBoard }): Promise<TerminalMarketsPage> {
  if (process.env.VERCEL === "1") {
    throw new Error("Hosted Preview cannot open DISCOVERY_DATABASE_URL. Discovery data stays on the discovery API.");
  }
  const board = params.board;
  if (isMoversBoard(board)) {
    return listMoversBoard({ ...params, board });
  }
  if (params.q && invalidHexMarketQuery(params.q)) {
    return { ...emptyTerminalPage(board, "ranked", null), queryStatus: "invalid_address" as const };
  }
  const chainId = params.chainId ?? discoveryChainId();
  const limit = clampLimit(String(params.limit ?? 50));
  const rawOffset = Number(params.offset ?? 0);
  const offset = Number.isSafeInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;
  const now = new Date();
  const { venue, venueId } = terminalVenueArgs(params.venue);
  const weekHours = 7 * 24;
  const maxAgeHours = params.neu
    ? params.maxAgeHours != null ? Math.min(params.maxAgeHours, weekHours) : weekHours
    : params.maxAgeHours ?? null;
  const filters = { ...params, maxAgeHours, neu: false };
  const constrained = Boolean(params.q?.trim() || params.base || params.quote);
  let discoveryIds: string[] | undefined;
  if (constrained) {
    const ids = await findDiscoveryMarketIds({ ...filters, chainId }, SEARCH_ID_CAP + 1);
    if (ids.length > SEARCH_ID_CAP) {
      return emptyTerminalPage(board, "unavailable", "This search matches more pools than the board can rank at once. Narrow the symbol, name, or pool.");
    }
    if (ids.length === 0) {
      return emptyTerminalPage(board, "ranked", null);
    }
    discoveryIds = ids;
  }

  return prisma.$transaction(async (tx) => {
    if (board === "volume" || board === "trending") {
      const covered = await cursorCovers(tx, now, chainId, venueId ?? (venue === "all" ? undefined : venue));
      if (!covered) return emptyTerminalPage(board, "unavailable", TERMINAL_RANKING_COVERAGE_REASON);
    }
    const [page] = await tx.$queryRaw<CatalogPage[]>(homeCatalogQuery({
      board,
      venue,
      venueId,
      offset,
      limit,
      native: false,
      discovery: true,
      allPools: true,
      discoveryIds,
      chainId,
      usdQuote: USDG_ADDRESS,
      now,
      minLiquidityUsd: filters.minLiquidityUsd ?? null,
      maxAgeMs: filters.maxAgeHours != null ? filters.maxAgeHours * 60 * 60 * 1000 : null,
      bounds: params.bounds,
    }));
    const catalog = page ?? { entries: [], pairFiCount: 0, discoveryCount: 0 };
    const ordered = catalog.entries.filter((entry) => entry.source === "discovery");
    const ids = ordered.map((entry) => entry.id);
    const rows = ids.length ? await tx.discoveredMarket.findMany({ where: { id: { in: ids } } }) : [];
    const markets = rows.map((row) => asMarket(row)).filter((row): row is NonNullable<typeof row> => row != null);
    const { assets, venues } = await maps(chainId, markets, tx);
    const rankedMetrics = board === "volume" || board === "trending";
    const vols = rankedMetrics ? null : await volume24h(markets, assets, tx, now);
    const windows = await terminalWindows(markets, assets, tx, now);
    const byId = new Map(markets.map((market) => [market.id, market]));
    const metrics = new Map(ordered.map((entry) => [entry.id, entry]));
    const views = ids.flatMap((id) => {
      const market = byId.get(id);
      const metric = metrics.get(id);
      if (!market || !metric) return [];
      return [marketView(market, assets, venues, {
        volume24hQuote: rankedMetrics ? metric.quoteVolume : vols?.get(id)?.quote ?? null,
        volume24hUsd: rankedMetrics ? metric.volume : vols?.get(id)?.usd ?? null,
        trades24h: rankedMetrics ? metric.trades24h : vols?.get(id)?.trades ?? null,
        metricsComplete: rankedMetrics ? metric.metricsComplete : vols?.get(id)?.complete ?? false,
        metricsAsOf: metricWindow(now).end.toISOString(),
        buys24h: rankedMetrics ? metric.buys24h : vols?.get(id)?.buys ?? null,
        sells24h: rankedMetrics ? metric.sells24h : vols?.get(id)?.sells ?? null,
        ...windows.get(id),
      })];
    });
    return {
      markets: views,
      nextCursor: null,
      nextOffset: nextCatalogOffset(offset, catalog),
      count: views.length,
      board,
      ranking: "ranked" as const,
      rankingReason: null,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 2_000, timeout: 8_000 });
}
