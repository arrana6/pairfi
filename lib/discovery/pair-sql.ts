import { Prisma } from '@/lib/generated/prisma/client';
import { metricWindow } from './rolling-metrics';

/** Only complete, closed windows can win on volume. Amounts are comparable
 * within a pair because all peers use the same quote asset and decimals. */
export function canonicalPoolOrderSql(now = new Date()) {
  const { start, end } = metricWindow(now);
  return Prisma.sql`p."liquidityUsd" DESC NULLS LAST,
    CASE WHEN p."metricsSince" <= ${start} AND EXISTS (
      SELECT 1 FROM "DiscoveryMetricCursor" c
      WHERE c.id=(p."chainId"::text || ':' || p."venueId") AND c.since <= ${start} AND c.through >= ${end}
    ) THEN (SELECT sum(b."quoteAmount") FROM "DiscoveryMetricBucket" b
      WHERE b."marketId"=p.id AND b."openTime">=${start} AND b."openTime"<${end}) END DESC NULLS LAST,
    p."lastSwapAt" DESC NULLS LAST, p."tradeCount" DESC, p.id ASC`;
}

/** Select one stable ranking record per pair using the existing activity indexes.
 * This is not the headline pool: canonicalPoolOrderSql independently chooses that
 * pool for the bounded returned page. Changing headline pools cannot duplicate pairs. */
export function pairRankRepresentativeSql(venue?: string) {
  const venueFilter=venue==='uniswap-v2'||venue==='uniswap-v4'||venue==='uniswap-v3'?Prisma.sql`AND p."venueId"=${venue}`:Prisma.empty;
  if(venue==='uniswap-v2')return Prisma.sql`true`; // One pair per token set in this single V2 factory.
  return Prisma.sql`NOT EXISTS (
    SELECT 1 FROM (SELECT * FROM "DiscoveredMarket" WHERE "chainId"=m."chainId" AND "liquidityUsd" IS NOT NULL AND "liquidityUsd">coalesce(m."liquidityUsd",-1) ORDER BY "liquidityUsd" DESC OFFSET 0) p
    WHERE true
      AND p."baseAssetId"=m."baseAssetId" AND p."quoteAssetId"=m."quoteAssetId" ${venueFilter}
    OFFSET 0
  ) AND NOT EXISTS (
    SELECT 1 FROM (
      SELECT * FROM "DiscoveredMarket" r WHERE r."chainId"=m."chainId" AND m."lastSwapAt" IS NOT NULL AND r."lastSwapAt" IS NOT NULL AND r."lastSwapAt">=m."lastSwapAt"
      UNION ALL
      SELECT * FROM "DiscoveredMarket" r WHERE m."lastSwapAt" IS NULL AND r."baseAssetId"=m."baseAssetId"
      OFFSET 0
    ) p
    WHERE p."chainId"=m."chainId" AND p."baseAssetId"=m."baseAssetId" AND p."quoteAssetId"=m."quoteAssetId" ${venueFilter}
      AND p."liquidityUsd" IS NOT DISTINCT FROM m."liquidityUsd"
      AND (coalesce(p."lastSwapAt",'-infinity'::timestamp),p."tradeCount",p.id)
        > (coalesce(m."lastSwapAt",'-infinity'::timestamp),m."tradeCount",m.id)
    OFFSET 0
  )`;
}
