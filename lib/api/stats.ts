import { prisma } from "@/lib/db";
import { listMarkets, pairInclude, summarize } from "@/lib/api/markets";
import { toJsonSafe } from "@/lib/api/serialize";
import type { Stats } from "@/lib/api/types";
import { getIndexedAnalytics, indexedBoards } from "@/lib/analytics/indexed";
import { publicNativePairWhere } from "@/lib/indexer/public-quarantine";

/** Totals and rankings use database aggregates, independently of display pages. */
export async function getHomeStats(options: { analyticsOnly?: boolean } = {}): Promise<Stats> {
  const raw = await getIndexedAnalytics();
  const totals = {
    volume24hUsd: raw.totals.volume24hUsd, volumeTotalUsd: raw.totals.volumeTotalUsd, tvlUsd: raw.totals.tvlUsd,
    markets: raw.totals.markets, tokens: raw.totals.tokens,
    traders: raw.retained.trades === 0 && raw.totals.indexedTrades > 0 ? null : raw.retained.traders, quoteAssets: raw.quoteAssets,
  };
  if (options.analyticsOnly) return { totals, analytics: indexedBoards(raw), protocol: null,
    trending: [], newMarkets: [], topVolume: [], relativeWinners: [], popularQuotes: [] };
  const [trending, newMarkets, topVolume, relativePairs, assets, state] = await Promise.all([
    listMarkets({ sort: "trending", limit: 6 }),
    listMarkets({ sort: "new", limit: 6 }),
    listMarkets({ sort: "volume", limit: 6 }),
    prisma.pair.findMany({ where: publicNativePairWhere({ pairId: { in: raw.relative.slice(0, 6).map((r) => r.pairId) } }), include: pairInclude }),
    prisma.asset.findMany({ where: { status: "ACTIVE" }, orderBy: [{ marketCount: "desc" }, { address: "asc" }], take: 8 }),
    prisma.protocolState.findUnique({ where: { id: 1 } }),
  ]);
  const summaries = await Promise.all(relativePairs.map(summarize));
  const relativeWinners = raw.relative.slice(0, 6).flatMap((r) => {
    const market = summaries.find((m) => m.pairId === r.pairId);
    return market ? [{ ...market, change24h: r.change24h, quoteChange24h: r.quoteChange24h, relative24h: r.relative24h }] : [];
  });
  return toJsonSafe({
    totals,
    analytics: indexedBoards(raw), protocol: state, trending, newMarkets, topVolume, relativeWinners, popularQuotes: assets,
  }) as Stats;
}
