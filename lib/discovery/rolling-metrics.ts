import { Prisma } from "@/lib/generated/prisma/client";

export type MetricsCoverage = "complete" | "incomplete";
export function metricWindow(now = new Date()) {
  const end = new Date(Math.floor(now.getTime() / 300_000) * 300_000);
  return { end, start: new Date(end.getTime() - 86_400_000) };
}
/** Exact 24 hours of CLOSED five-minute buckets, labelled with the window end. */
export function metricCoverageSql(now = new Date()) {
  const { start, end } = metricWindow(now);
  return Prisma.sql`(m."metricsSince" <= ${start} AND c.since <= ${start} AND c.through >= ${end})`;
}
export function metricRecentSql(now = new Date(), ids?: string[]) {
  const { start, end } = metricWindow(now);
  return Prisma.sql`SELECT "marketId", sum("quoteAmount") AS quote,
    sum(trades)::int AS trades, sum(buys)::int AS buys, sum(sells)::int AS sells
    FROM "DiscoveryMetricBucket" WHERE "openTime" >= ${start} AND "openTime" < ${end}
    ${ids ? Prisma.sql`AND "marketId" IN (${Prisma.join(ids.length ? ids : ["__empty__"])})` : Prisma.empty}
    GROUP BY "marketId"`;
}
export type RollingMetrics = {
  id: string; quote: string | null; usd: string | null; trades: number | null;
  buys: number | null; sells: number | null; complete: boolean; asOf: string;
};
export async function readRollingMetrics(db: Prisma.TransactionClient, ids: string[], now = new Date()) {
  if (!ids.length) return new Map<string, RollingMetrics>();
  const { end } = metricWindow(now);
  const rows = await db.$queryRaw<Omit<RollingMetrics, "asOf">[]>(rollingMetricsQuery(ids, now));
  return new Map(rows.map(r => [r.id, { ...r, asOf: end.toISOString() }]));
}

export function rollingMetricsQuery(ids: string[], now = new Date()) {
  const complete = metricCoverageSql(now);
  return Prisma.sql`
    WITH recent AS (${metricRecentSql(now, ids)})
    SELECT m.id, coalesce(${complete},false) AS complete,
      CASE WHEN ${complete} AND a.decimals BETWEEN 0 AND 36 THEN
        (coalesce(r.quote,0) / power(10::numeric,a.decimals))::text END AS quote,
      NULL::text AS usd,
      CASE WHEN ${complete} THEN coalesce(r.trades,0) END AS trades,
      CASE WHEN ${complete} THEN coalesce(r.buys,0) END AS buys,
      CASE WHEN ${complete} THEN coalesce(r.sells,0) END AS sells
    FROM "DiscoveredMarket" m
    LEFT JOIN "DiscoveredAsset" a ON a.id=m."quoteAssetId"
    LEFT JOIN "DiscoveryMetricCursor" c ON c.id=(m."chainId"::text || ':' || m."venueId")
    LEFT JOIN recent r ON r."marketId"=m.id
    WHERE m.id IN (${Prisma.join(ids.length ? ids : ["__empty__"])})`;
}
