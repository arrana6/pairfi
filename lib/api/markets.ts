import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { toNumber } from "@/lib/analytics/math";
import { relativePerformance } from "@/lib/analytics/relative";
import { marketHealth } from "@/lib/analytics/health";
import { serializeGraduation } from "@/lib/graduation";
import { indexerFollowsLiveFactory } from "@/lib/indexer/live-factory";
import { publicNativePairWhere } from "@/lib/indexer/public-quarantine";
import { curveGraduationProgress, overviewLiquidityUsd } from "@/lib/markets/stats";

export type PairWithRelations = Prisma.PairGetPayload<{
  include: { base: { include: { metadata: true } }; quote: true; narratives: true; v4Graduation: true };
}>;

export const pairInclude = {
  base: { include: { metadata: true } },
  quote: true,
  narratives: true,
  v4Graduation: true,
} satisfies Prisma.PairInclude;

export type MarketSummary = Awaited<ReturnType<typeof summarize>>;

export async function summarize(p: PairWithRelations) {
  const rel = await relativePerformance(p.pairId, "24h");
  const tradesLast24h = await prisma.trade.count({
    where: { pairId: p.pairId, timestamp: { gte: new Date(Date.now() - 86_400_000) } },
  });
  const liquidityUsd = overviewLiquidityUsd({
    status: p.status,
    storedLiquidityUsd: p.liquidityUsd.toFixed(),
    realQuoteReserve: p.realQuoteReserve.toFixed(),
    quoteDecimals: p.quote.decimals,
    quoteUsd: p.quote.priceUsd?.toFixed() ?? null,
  });
  const health = marketHealth({
    liquidityUsd: Number(liquidityUsd) || 0,
    volume24hUsd: toNumber(p.volume24hUsd),
    holderCount: p.holderCount,
    ageSeconds: (Date.now() - p.createdAt.getTime()) / 1000,
    oracleHealthy: p.quote.oracleStatus === "HEALTHY",
    tradesLast24h,
    status: p.status,
  });
  const graduationProgress = curveGraduationProgress({
    status: p.status,
    realQuoteReserve: p.realQuoteReserve.toFixed(),
    graduationTarget: p.graduationTarget.toFixed(),
    tokensSold: p.tokensSold.toFixed(),
    curveSupply: p.curveSupply.toFixed(),
  });

  const change24h = rel.tokenReturn;
  const trendingScore = computeTrendingScore({
    volume24h: toNumber(p.volume24hUsd),
    liquidity: toNumber(p.liquidityUsd),
    tradesLast24h,
    uniqueTraders: p.uniqueTraders,
    relative24h: rel.relativeReturn ?? 0,
    change24h: change24h ?? 0,
  });

  return {
    pairId: p.pairId,
    symbol: `${p.base.symbol} / ${p.quote.symbol}`,
    base: {
      address: p.base.address,
      symbol: p.base.symbol,
      name: p.base.name,
      totalSupply: p.base.totalSupply.toFixed(),
      logoUrl: p.base.metadata?.logoUrl ?? null,
      description: p.base.metadata?.description ?? null,
      website: p.base.metadata?.website ?? null,
      x: p.base.metadata?.x ?? null,
      telegram: p.base.metadata?.telegram ?? null,
      discord: p.base.metadata?.discord ?? null,
      github: p.base.metadata?.github ?? null,
    },
    quote: {
      address: p.quote.address,
      symbol: p.quote.symbol,
      name: p.quote.name,
      type: p.quote.type,
      decimals: p.quote.decimals,
      priceUsd: p.quote.priceUsd?.toString() ?? null,
      oracleStatus: p.quote.oracleStatus,
      status: p.quote.status,
      verificationLevel: p.quote.verificationLevel,
    },
    status: p.status,
    hidden: p.hidden,
    flagged: p.flagged,
    flagNote: p.flagNote,
    creator: p.creator,
    createdAt: p.createdAt.toISOString(),
    graduatedAt: p.graduatedAt?.toISOString() ?? null,
    bondingCurve: p.bondingCurve,
    ...serializeGraduation({
      ammPool: p.ammPool,
      v4: p.v4Graduation,
      graduationDustBase: p.v4Graduation?.dustBase,
      graduationDustQuote: p.v4Graduation?.dustQuote,
    }),
    curve: {
      totalSupply: p.totalSupply.toFixed(),
      curveSupply: p.curveSupply.toFixed(),
      virtualQuote0: p.virtualQuote0.toFixed(),
      virtualToken0: p.virtualToken0.toFixed(),
      graduationTarget: p.graduationTarget.toFixed(),
      realQuoteReserve: p.realQuoteReserve.toFixed(),
      tokensSold: p.tokensSold.toFixed(),
    },
    priceQuote: p.priceQuote.toFixed(),
    priceUsd: p.priceUsd.toFixed(),
    marketCapUsd: p.marketCapUsd.toFixed(),
    liquidityUsd,
    volume24hUsd: p.volume24hUsd.toFixed(),
    volumeTotalUsd: p.volumeTotalUsd.toFixed(),
    tradeCount: p.tradeCount,
    buyCount: p.buyCount,
    sellCount: p.sellCount,
    holderCount: p.holderCount,
    uniqueTraders: p.uniqueTraders,
    lastTradeAt: p.lastTradeAt?.toISOString() ?? null,
    graduationProgress,
    change24h,
    quoteChange24h: rel.quoteReturn,
    relative24h: rel.relativeReturn,
    health: health.score,
    trendingScore,
    narratives: p.narratives.map((n) => n.narrativeSlug),
    isPrimary: p.isPrimary,
  };
}

/**
 * Trending is a blend of activity, liquidity and relative performance — never price change alone, so tiny
 * illiquid tokens cannot dominate discovery.
 */
export function computeTrendingScore(i: {
  volume24h: number;
  liquidity: number;
  tradesLast24h: number;
  uniqueTraders: number;
  relative24h: number;
  change24h: number;
}) {
  const log = (v: number) => (v > 0 ? Math.log10(1 + v) : 0);
  return (
    log(i.volume24h) * 3 +
    log(i.liquidity) * 2 +
    log(i.tradesLast24h) * 2 +
    log(i.uniqueTraders) * 2 +
    Math.max(-50, Math.min(50, i.relative24h)) / 25 +
    Math.max(-50, Math.min(50, i.change24h)) / 50
  );
}

export type MarketSort = "trending" | "volume" | "gainers" | "losers" | "new" | "liquidity" | "relative" | "marketcap";

export function sortMarkets<T extends { volume24hUsd: string | number | null; change24h: number | null; createdAt: string; liquidityUsd: string | number | null; relative24h: number | null; marketCapUsd: string | number | null; trendingScore: number }>(list: T[], sort: MarketSort): T[] {
  const num = (v: string | number | null) => Number(v ?? 0);
  const rank = (a: number | null, b: number | null, direction = -1) => a === null ? b === null ? 0 : 1 : b === null ? -1 : direction * (a - b);
  switch (sort) {
    case "volume":
      return list.sort((a, b) => num(b.volume24hUsd) - num(a.volume24hUsd));
    case "gainers":
      return list.sort((a, b) => rank(a.change24h, b.change24h));
    case "losers":
      return list.sort((a, b) => rank(a.change24h, b.change24h, 1));
    case "new":
      return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    case "liquidity":
      return list.sort((a, b) => num(b.liquidityUsd) - num(a.liquidityUsd));
    case "relative":
      return list.sort((a, b) => rank(a.relative24h, b.relative24h));
    case "marketcap":
      return list.sort((a, b) => num(b.marketCapUsd) - num(a.marketCapUsd));
    default:
      return list.sort((a, b) => b.trendingScore - a.trendingScore);
  }
}

export type MarketOptions = {
  quote?: string;
  type?: string;
  status?: string;
  narrative?: string;
  creator?: string;
  q?: string;
  includeHidden?: boolean;
  sort?: MarketSort;
  limit?: number;
};

export function marketWhere(opts: MarketOptions) {
  const where: Prisma.PairWhereInput = publicNativePairWhere();
  if (!opts.includeHidden) where.hidden = false;
  if (opts.quote) where.quoteAsset = opts.quote.toLowerCase();
  if (opts.creator) where.creator = opts.creator.toLowerCase();
  if (opts.status) where.status = opts.status as Prisma.PairWhereInput["status"];
  if (opts.type) where.quote = { type: opts.type as never };
  if (opts.narrative) where.narratives = { some: { narrativeSlug: opts.narrative } };
  if (opts.q) {
    const q = opts.q.trim();
    const lower = q.toLowerCase();
    const isAddr = /^0x[0-9a-f]{40}$/.test(lower);
    const isBytes32 = /^0x[0-9a-f]{64}$/.test(lower);
    where.OR = [
      { base: { symbol: { contains: q, mode: "insensitive" } } },
      { base: { name: { contains: q, mode: "insensitive" } } },
      { quote: { symbol: { contains: q, mode: "insensitive" } } },
      { baseToken: lower },
      { pairId: lower },
      ...(isAddr
        ? [
            { ammPool: lower },
            { v4Graduation: { is: { locker: lower } } },
            { v4Graduation: { is: { hook: lower } } },
          ]
        : []),
      ...(isBytes32 ? [{ v4Graduation: { is: { poolId: lower } } }] : []),
    ];
  }
  return where;
}

export const MARKET_CANDIDATE_LIMIT = 500;
export function marketQueryPlan(opts: MarketOptions) {
  const order: Partial<Record<MarketSort, Prisma.PairOrderByWithRelationInput>> = {
    volume: { volume24hUsd: "desc" }, new: { createdAt: "desc" }, marketcap: { marketCapUsd: "desc" },
  };
  const databaseOrder = order[opts.sort ?? "trending"];
  const limit = Math.max(1, Math.min(opts.limit ?? MARKET_CANDIDATE_LIMIT, MARKET_CANDIDATE_LIMIT));
  return { databaseOrder: Boolean(databaseOrder), take: databaseOrder ? limit : MARKET_CANDIDATE_LIMIT,
    orderBy: [databaseOrder ?? { volume24hUsd: "desc" }, { pairId: "asc" }] as Prisma.PairOrderByWithRelationInput[] };
}

export async function listMarkets(opts: MarketOptions) {
  if (!(await indexerFollowsLiveFactory({ throwOnError: true }))) throw new Error("Market index unavailable for the current factory");
  const plan = marketQueryPlan(opts);
  const pairs = await prisma.pair.findMany({ where: marketWhere(opts), include: pairInclude, take: plan.take, orderBy: plan.orderBy });
  const summaries = await Promise.all(pairs.map(summarize));
  const sorted = sortMarkets(summaries, opts.sort ?? "trending");
  return opts.limit ? sorted.slice(0, opts.limit) : sorted;
}
