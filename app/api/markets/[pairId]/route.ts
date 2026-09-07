import { prisma } from "@/lib/db";
import { pairInclude, summarize } from "@/lib/api/markets";
import { correlation, relativePerformance } from "@/lib/analytics/relative";
import { marketHealth } from "@/lib/analytics/health";
import { toNumber } from "@/lib/analytics/math";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const id = pairId.toLowerCase();
  const pair = await prisma.pair.findUnique({ where: { pairId: id }, include: pairInclude });
  if (!pair) return error("Market not found", 404);

  const [summary, sinceLaunch, corr, tradesLast24h] = await Promise.all([
    summarize(pair),
    relativePerformance(id, "launch"),
    correlation(id),
    prisma.trade.count({ where: { pairId: id, timestamp: { gte: new Date(Date.now() - 86_400_000) } } }),
  ]);
  const health = marketHealth({
    liquidityUsd: toNumber(pair.liquidityUsd),
    volume24hUsd: toNumber(pair.volume24hUsd),
    holderCount: pair.holderCount,
    ageSeconds: (Date.now() - pair.createdAt.getTime()) / 1000,
    oracleHealthy: pair.quote.oracleStatus === "HEALTHY",
    tradesLast24h,
    status: pair.status,
  });

  return json({
    market: summary,
    sinceLaunch,
    correlation: corr,
    health,
    quoteAsset: {
      ...pair.quote,
      oracleUpdatedAt: pair.quote.oracleUpdatedAt,
    },
  });
}
