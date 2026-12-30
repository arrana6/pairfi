import { Prisma } from '@/lib/generated/prisma/client';
import { canonicalPoolOrderSql } from '@/lib/discovery/pair-sql';

/** Exact peers of each returned pair, before choosing its headline pool.
 * The chain/base/quote/venue index bounds each lookup to the matching pair;
 * separate asset indexes can build huge bitmaps for popular quote assets.
 * Count and headline selection share one scan and the request's snapshot.
 */
export function homePoolsQuery(ids: string[], venue: string, now: Date) {
  return Prisma.sql`SELECT p.*, m.id AS "representativeId"
    FROM "DiscoveredMarket" m CROSS JOIN LATERAL (
      SELECT p.*, (count(*) OVER ())::int AS "poolCount"
      FROM "DiscoveredMarket" p
      WHERE p."chainId"=m."chainId" AND p."baseAssetId"=m."baseAssetId"
        AND p."quoteAssetId"=m."quoteAssetId"
      ${venue === 'all' ? Prisma.empty : Prisma.sql`AND p."venueId"=${venue}`}
      ORDER BY ${canonicalPoolOrderSql(now)} LIMIT 1
    ) p WHERE m."chainId"=4663 AND m.id=ANY(${ids}::text[])`;
}
