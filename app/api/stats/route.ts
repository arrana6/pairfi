import { prisma } from "@/lib/db";
import { listMarkets } from "@/lib/api/markets";
import { json } from "@/lib/api/serialize";
import { toNumber } from "@/lib/analytics/math";

export const dynamic = "force-dynamic";

/** Home page payload: protocol totals plus discovery lists. */
export async function GET() {
  const [agg, tokens, traders, markets, assets, state] = await Promise.all([
    prisma.pair.aggregate({ where: { hidden: false }, _sum: { volume24hUsd: true, volumeTotalUsd: true, liquidityUsd: true }, _count: { _all: true } }),
    prisma.token.count(),
    prisma.trade.findMany({ distinct: ["wallet"], select: { wallet: true } }),
    listMarkets({ sort: "trending" }),
    prisma.asset.findMany({ where: { status: "ACTIVE" }, orderBy: [{ marketCount: "desc" }, { volumeTotalUsd: "desc" }], take: 8 }),
    prisma.protocolState.findUnique({ where: { id: 1 } }),
  ]);

  const byVolume = [...markets].sort((a, b) => Number(b.volume24hUsd) - Number(a.volume24hUsd));
  const byNew = [...markets].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const byRelative = [...markets].filter((m) => m.relative24h !== null).sort((a, b) => Number(b.relative24h) - Number(a.relative24h));

  return json({
    totals: {
      volume24hUsd: toNumber(agg._sum.volume24hUsd),
      volumeTotalUsd: toNumber(agg._sum.volumeTotalUsd),
      tvlUsd: toNumber(agg._sum.liquidityUsd),
      markets: agg._count._all,
      tokens,
      traders: traders.length,
      quoteAssets: assets.length,
    },
    protocol: state,
    trending: markets.slice(0, 6),
    newMarkets: byNew.slice(0, 6),
    topVolume: byVolume.slice(0, 6),
    relativeWinners: byRelative.slice(0, 6),
    popularQuotes: assets,
  });
}
