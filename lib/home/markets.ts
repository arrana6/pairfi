import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { overviewLiquidityUsd } from "@/lib/markets/stats";
import { indexerFollowsLiveFactory } from "@/lib/indexer/live-factory";
import { discoveryChainId } from "@/lib/discovery/venues";
import { asMarket, maps, volume24h } from "@/lib/discovery/queries";
import { marketView, type DiscoveryMarketView } from "@/lib/discovery/view";
import { venueChipLabel } from "@/lib/discovery/graph-model";
import { percentChange } from "@/lib/home/change";
import { CLASSIFICATION } from "@/lib/discovery/constants";
import { clampHomeLimit, homeTrendingScore, parseHomeBoard, parseHomeVenue, type HomeBoard, type HomeVenue } from "@/lib/home/ranking";

export { HOME_BOARDS, HOME_VENUES, HOME_DEFAULT_LIMIT, HOME_MAX_LIMIT, clampHomeLimit, homeTrendingScore, parseHomeBoard, parseHomeVenue } from "@/lib/home/ranking";
export type { HomeBoard, HomeVenue } from "@/lib/home/ranking";


export type HomeMarketRow = {
  id: string;
  source: "pairfi" | "discovery";
  href: string;
  pair: string;
  base: { address: string; symbol: string; name: string | null };
  quote: { address: string; symbol: string; name: string | null };
  priceUsd: string | null;
  priceQuote: string | null;
  change24hPct: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  trades: number | null;
  trades24h: number | null;
  createdAt: string;
  lastTradeAt: string | null;
  venueId: string;
  venueLabel: string;
  classification: string;
  chainId: number;
  chainLabel: string;
  native: boolean;
  tradingEnabled: boolean;
};

export type HomeMarketsResult = {
  markets: HomeMarketRow[];
  count: number;
  nextOffset: number | null;
  pairFiCount: number;
  discoveryCount: number;
  discoveryError: string | null;
  board: HomeBoard;
  venue: HomeVenue;
};

function wantPairFi(board: HomeBoard, venue: HomeVenue): boolean {
  if (venue === "uniswap-v4" || venue === "uniswap-v2") return false;
  if (board === "pairfi") return true;
  return venue === "all" || venue === "pairfi";
}

function wantDiscovery(board: HomeBoard, venue: HomeVenue): boolean {
  if (board === "pairfi" || venue === "pairfi") return false;
  return true;
}

function pairFiRow(p: {
  pairId: string;
  createdAt: Date;
  lastTradeAt: Date | null;
  priceUsd: { toFixed(): string };
  priceQuote: { toFixed(): string };
  volume24hUsd: { toFixed(): string };
  liquidityUsd: { toFixed(): string };
  realQuoteReserve: { toFixed(): string };
  tradeCount: number;
  status: string;
  base: { address: string; symbol: string; name: string };
  quote: { address: string; symbol: string; name: string; decimals: number; priceUsd: { toFixed(): string } | null };
}): HomeMarketRow {
  const liquidityUsd = overviewLiquidityUsd({
    status: p.status,
    storedLiquidityUsd: p.liquidityUsd.toFixed(),
    realQuoteReserve: p.realQuoteReserve.toFixed(),
    quoteDecimals: p.quote.decimals,
    quoteUsd: p.quote.priceUsd?.toFixed() ?? null,
  });
  return {
    id: `pairfi:${p.pairId}`,
    source: "pairfi",
    href: `/pairs/${p.pairId}`,
    pair: `${p.base.symbol}/${p.quote.symbol}`,
    base: { address: p.base.address, symbol: p.base.symbol, name: p.base.name },
    quote: { address: p.quote.address, symbol: p.quote.symbol, name: p.quote.name },
    priceUsd: p.priceUsd.toFixed(),
    priceQuote: p.priceQuote.toFixed(),
    change24hPct: null,
    liquidityUsd,
    volume24hUsd: p.volume24hUsd.toFixed(),
    trades: p.tradeCount,
    trades24h: null,
    createdAt: p.createdAt.toISOString(),
    lastTradeAt: p.lastTradeAt?.toISOString() ?? null,
    venueId: "pairfi-native",
    venueLabel: "PairFi",
    classification: CLASSIFICATION.PAIRFI_NATIVE,
    chainId: ROBINHOOD_TESTNET_CHAIN_ID,
    chainLabel: "Robinhood Chain Testnet · 46630",
    native: true,
    tradingEnabled: true,
  };
}

function discoveryRow(
  view: DiscoveryMarketView,
  extras: { change24hPct?: string | null } = {},
): HomeMarketRow {
  return {
    id: `discovery:${view.marketKey}`,
    source: "discovery",
    href: `/discovery/markets/${view.chainId}/${view.venueId}/${encodeURIComponent(view.poolId)}`,
    pair: view.pair,
    base: { address: view.base.address, symbol: view.base.symbol ?? "—", name: view.base.name },
    quote: { address: view.quote.address, symbol: view.quote.symbol ?? "—", name: view.quote.name },
    priceUsd: view.priceUsd,
    priceQuote: view.priceQuote,
    change24hPct: extras.change24hPct ?? null,
    liquidityUsd: view.liquidityUsd,
    volume24hUsd: view.volume24hUsd,
    trades: view.tradeCount,
    trades24h: view.trades24h,
    createdAt: view.createdAt,
    lastTradeAt: view.lastSwapAt,
    venueId: view.venueId,
    venueLabel: venueChipLabel({ classification: view.classification, venueName: view.venueName, venueId: view.venueId }),
    classification: view.classification,
    chainId: view.chainId,
    chainLabel: "Robinhood Chain Mainnet · 4663",
    native: false,
    tradingEnabled: false,
  };
}

function sortRows(rows: HomeMarketRow[], board: HomeBoard): HomeMarketRow[] {
  const num = (v: string | number | null | undefined) => {
    const n = Number(v ?? 0);
    return Number.isFinite(n) ? n : 0;
  };
  const copy = [...rows];
  switch (board) {
    case "new":
      return copy.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    case "volume":
      return copy.sort((a, b) => num(b.volume24hUsd) - num(a.volume24hUsd) || (b.trades24h ?? b.trades ?? 0) - (a.trades24h ?? a.trades ?? 0));
    case "liquidity":
      return copy.sort((a, b) => num(b.liquidityUsd) - num(a.liquidityUsd) || a.id.localeCompare(b.id));
    case "trending":
      return copy.sort((a, b) => homeTrendingScore(b) - homeTrendingScore(a) || a.id.localeCompare(b.id));
    default:
      return copy;
  }
}

async function loadPairFi(order: HomeBoard): Promise<HomeMarketRow[]> {
  if (!(await indexerFollowsLiveFactory())) return [];
  const orderBy: Prisma.PairOrderByWithRelationInput[] =
    order === "new"
      ? [{ createdAt: "desc" }]
      : order === "liquidity"
        ? [{ liquidityUsd: "desc" }, { createdAt: "desc" }]
        : order === "volume" || order === "trending"
          ? [{ volume24hUsd: "desc" }, { lastTradeAt: "desc" }]
          : [{ lastTradeAt: "desc" }, { volume24hUsd: "desc" }, { createdAt: "desc" }];
  const pairs = await prisma.pair.findMany({
    where: { hidden: false },
    include: { base: true, quote: true },
    orderBy,
    take: 200,
  });
  return pairs.map(pairFiRow);
}

async function loadDiscoveryPage(input: {
  board: HomeBoard;
  venue: HomeVenue;
  skip: number;
  take: number;
}): Promise<{ rows: HomeMarketRow[]; total: number }> {
  const chainId = discoveryChainId();
  const where: Prisma.DiscoveredMarketWhereInput = { chainId };
  if (input.venue === "uniswap-v4" || input.venue === "uniswap-v2") where.venueId = input.venue;
  if (input.board === "new") {
    where.createdAt = { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) };
  }
  const orderBy: Prisma.DiscoveredMarketOrderByWithRelationInput[] =
    input.board === "new"
      ? [{ createdBlock: "desc" }, { createdAt: "desc" }]
      : input.board === "liquidity"
        ? [{ liquidityUsd: "desc" }, { lastSwapAt: "desc" }]
        : [{ lastSwapAt: "desc" }, { tradeCount: "desc" }, { createdAt: "desc" }];

  const [total, rows] = await Promise.all([
    prisma.discoveredMarket.count({ where }),
    prisma.discoveredMarket.findMany({
      where,
      orderBy,
      skip: input.skip,
      take: input.take,
    }),
  ]);
  const markets = rows.map((r) => asMarket(r)!).filter(Boolean);
  const { assets, venues } = await maps(chainId, markets);
  const vols = await volume24h(markets, assets);
  const changes = await change24hForMarkets(markets.map((m) => m.id));
  return {
    total,
    rows: markets.map((m) =>
      discoveryRow(
        marketView(m, assets, venues, {
          volume24hQuote: vols.get(m.id)?.quote ?? null,
          volume24hUsd: vols.get(m.id)?.usd ?? null,
          trades24h: vols.get(m.id)?.trades ?? 0,
        }),
        { change24hPct: changes.get(m.id) ?? null },
      ),
    ),
  };
}

async function change24hForMarkets(marketIds: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (marketIds.length === 0) return out;
  const since = new Date(Date.now() - 86_400_000);
  const [anchors, latest] = await Promise.all([
    prisma.discoveredSwap.findMany({
      where: { marketId: { in: marketIds }, timestamp: { lte: since } },
      orderBy: { timestamp: "desc" },
      distinct: ["marketId"],
      select: { marketId: true, priceQuote: true },
    }),
    prisma.discoveredMarket.findMany({
      where: { id: { in: marketIds } },
      select: { id: true, priceQuote: true },
    }),
  ]);
  const nowPrice = new Map(latest.map((m) => [m.id, m.priceQuote?.toFixed() ?? null]));
  const thenPrice = new Map(anchors.map((a) => [a.marketId, a.priceQuote.toFixed()]));
  for (const id of marketIds) {
    out.set(id, percentChange(thenPrice.get(id) ?? null, nowPrice.get(id) ?? null));
  }
  return out;
}


export async function listHomeMarkets(params: {
  board?: string | null;
  venue?: string | null;
  offset?: number;
  limit?: number;
}): Promise<HomeMarketsResult> {
  const board = parseHomeBoard(params.board);
  const venue = parseHomeVenue(params.venue);
  const limit = clampHomeLimit(params.limit);
  const offset = Math.max(0, Math.floor(Number(params.offset ?? 0) || 0));

  let pairFi: HomeMarketRow[] = [];
  let discoveryError: string | null = null;
  if (wantPairFi(board, venue)) {
    try {
      pairFi = await loadPairFi(board);
    } catch {
      pairFi = [];
    }
  }

  const pairFiCount = pairFi.length;
  let discovery: HomeMarketRow[] = [];
  let discoveryCount = 0;

  if (board === "all" && venue === "all") {
    if (wantDiscovery(board, venue)) {
      try {
        const discSkip = offset < pairFiCount ? 0 : offset - pairFiCount;
        const discTake = offset < pairFiCount ? Math.max(0, limit - (pairFiCount - offset)) : limit;
        const page = await loadDiscoveryPage({ board, venue, skip: discSkip, take: Math.max(discTake, 0) });
        discovery = page.rows;
        discoveryCount = page.total;
      } catch (err) {
        console.error("[home-markets] discovery feed unavailable", err instanceof Error ? err.message : err);
        discoveryError = "Discovery unavailable";
      }
    }
    const pairSlice = pairFi.slice(offset, offset + limit);
    const need = limit - pairSlice.length;
    const markets = need > 0 ? [...pairSlice, ...discovery.slice(0, need)] : pairSlice;
    const total = pairFiCount + discoveryCount;
    return {
      markets,
      count: total,
      nextOffset: offset + markets.length < total ? offset + markets.length : null,
      pairFiCount,
      discoveryCount,
      discoveryError,
      board,
      venue,
    };
  }

  if (wantDiscovery(board, venue)) {
    try {
      const page = await loadDiscoveryPage({
        board,
        venue,
        skip: 0,
        take: Math.min(limit + offset + 30, 150),
      });
      discovery = page.rows;
      discoveryCount = page.total;
    } catch (err) {
      console.error("[home-markets] discovery feed unavailable", err instanceof Error ? err.message : err);
      discoveryError = "Discovery unavailable";
    }
  }

  const merged =
    board === "pairfi" || venue === "pairfi"
      ? sortRows(pairFi, board === "all" || board === "pairfi" ? "new" : board)
      : sortRows([...pairFi, ...discovery], board);
  const slice = merged.slice(offset, offset + limit);
  return {
    markets: slice,
    count: board === "pairfi" || venue === "pairfi" ? pairFiCount : pairFiCount + discoveryCount,
    nextOffset: offset + slice.length < merged.length || (wantDiscovery(board, venue) && offset + slice.length < pairFiCount + discoveryCount)
      ? offset + slice.length
      : null,
    pairFiCount,
    discoveryCount,
    discoveryError,
    board,
    venue,
  };
}
