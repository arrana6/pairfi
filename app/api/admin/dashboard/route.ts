import { withNativeApi } from "@/lib/native-api";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { json } from "@/lib/api/serialize";
import { toNumber, rawToDecimal } from "@/lib/analytics/math";

export const dynamic = "force-dynamic";

const localGET = adminRoute(undefined, async () => {
  const dayAgo = new Date(Date.now() - 86_400_000);
  const [agg, tokens, users, feeAgg, alerts, assets, state, indexer, recentFees, tradesToday, latestBlock] = await Promise.all([
    prisma.pair.aggregate({ _sum: { volume24hUsd: true, volumeTotalUsd: true, liquidityUsd: true }, _count: { _all: true } }),
    prisma.token.count(),
    prisma.trade.findMany({ distinct: ["wallet"], select: { wallet: true } }),
    prisma.trade.findMany({ select: { fee: true, valueUsd: true, amountIn: true, side: true, pair: { select: { quote: { select: { decimals: true, priceUsd: true } } } } }, where: { venue: "CURVE" } }),
    prisma.riskAlert.findMany({ where: { status: { in: ["OPEN", "REVIEW"] } }, orderBy: { createdAt: "desc" }, include: { pair: { include: { base: true, quote: true } }, assetRel: true } }),
    prisma.asset.findMany(),
    prisma.protocolState.findUnique({ where: { id: 1 } }),
    prisma.indexerState.findUnique({ where: { id: 1 } }),
    prisma.feeChange.findMany({ orderBy: { timestamp: "desc" }, take: 5 }),
    prisma.trade.count({ where: { timestamp: { gte: dayAgo } } }),
    import("@/lib/admin/auth").then((m) => m.publicClient.getBlockNumber().catch(() => null)),
  ]);

  // trading fees in USD = sum(fee raw → quote units × quote price)
  let feesUsd = 0;
  for (const t of feeAgg) {
    const q = t.pair.quote;
    feesUsd += toNumber(rawToDecimal(t.fee, q.decimals).mul(q.priceUsd ?? 0));
  }
  const protocolShare = state ? state.protocolFeeBps / Math.max(1, state.protocolFeeBps + state.creatorFeeBps) : 0.5;

  const snapshots = await prisma.priceSnapshot.groupBy({
    by: ["timestamp"],
    where: { bucket: "1h", timestamp: { gte: new Date(Date.now() - 7 * 86_400_000) } },
    _sum: { volumeUsd: true, liquidityUsd: true },
    orderBy: { timestamp: "asc" },
  });

  const lag = latestBlock !== null && indexer ? Number(latestBlock - indexer.lastBlock) : null;

  return json({
    metrics: {
      tvlUsd: toNumber(agg._sum.liquidityUsd),
      volume24hUsd: toNumber(agg._sum.volume24hUsd),
      volumeTotalUsd: toNumber(agg._sum.volumeTotalUsd),
      markets: agg._count._all,
      tokens,
      activeUsers: users.length,
      tradingFeesUsd: feesUsd,
      protocolRevenueUsd: feesUsd * protocolShare,
      tradesToday,
    },
    health: {
      indexerLastBlock: indexer?.lastBlock ?? null,
      chainHead: latestBlock,
      indexerLagBlocks: lag,
      indexerUpdatedAt: indexer?.updatedAt ?? null,
      oracles: assets.map((a) => ({ symbol: a.symbol, address: a.address, status: a.oracleStatus, updatedAt: a.oracleUpdatedAt })),
      protocol: state,
    },
    alerts: alerts.map((a) => ({
      id: a.id,
      type: a.type,
      severity: a.severity,
      status: a.status,
      message: a.message,
      createdAt: a.createdAt,
      pair: a.pair ? { pairId: a.pair.pairId, symbol: `${a.pair.base.symbol} / ${a.pair.quote.symbol}` } : null,
      asset: a.assetRel ? { address: a.assetRel.address, symbol: a.assetRel.symbol } : null,
    })),
    series: snapshots.map((s) => ({ t: s.timestamp, volume: toNumber(s._sum.volumeUsd), tvl: toNumber(s._sum.liquidityUsd) })),
    recentFeeChanges: recentFees,
  });
});

export const GET = withNativeApi(localGET);
