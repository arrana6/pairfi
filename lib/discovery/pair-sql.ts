import { Prisma } from '@/lib/generated/prisma/client';
/** Index each priority separately. A combined row comparison makes PostgreSQL
 * repeatedly scan every market for a popular quote asset on this catalog.
 * V4 active L is never used as token liquidity. */
export function canonicalPoolSql(venue?: string) {
  const venueFilter=venue==='uniswap-v2'||venue==='uniswap-v4'?Prisma.sql`AND p."venueId"=${venue}`:Prisma.empty;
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
