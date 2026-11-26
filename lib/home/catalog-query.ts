import { pairRankRepresentativeSql } from "@/lib/discovery/pair-sql";
import { metricCoverageSql, metricRecentSql } from "@/lib/discovery/rolling-metrics";
import { nativeQuarantineSql } from "@/lib/indexer/public-quarantine";
import { Prisma } from "@/lib/generated/prisma/client";
import { catalogBoundsActive, type CatalogBounds, type HomeBoard, type HomeVenue } from "./ranking";

function boundWhere(bounds: CatalogBounds | undefined, now: Date): Prisma.Sql {
  if (!catalogBoundsActive(bounds) || !bounds) return Prisma.empty;
  const parts: Prisma.Sql[] = [];
  if (bounds.minLiq != null) parts.push(Prisma.sql`liquidity IS NOT NULL AND liquidity >= ${bounds.minLiq}`);
  if (bounds.maxLiq != null) parts.push(Prisma.sql`liquidity IS NOT NULL AND liquidity <= ${bounds.maxLiq}`);
  if (bounds.minVol != null) parts.push(Prisma.sql`volume IS NOT NULL AND volume >= ${bounds.minVol}`);
  if (bounds.maxVol != null) parts.push(Prisma.sql`volume IS NOT NULL AND volume <= ${bounds.maxVol}`);
  if (bounds.active) {
    const span = bounds.active === "1h" ? 3_600_000 : bounds.active === "24h" ? 86_400_000 : 7 * 86_400_000;
    const sinceActive = new Date(now.getTime() - span);
    parts.push(Prisma.sql`last IS NOT NULL AND last >= ${sinceActive} AND last <= ${now}`);
  }
  return Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}`;
}

export type NativeRankRow = { id: string; volume: string; liquidity: string | null; created: string; last: string | null; trades: number };

export type CatalogEntry = {
  id: string;
  source: "pairfi" | "discovery";
  volume: string | null;
  quoteVolume: string | null;
  trades24h: number | null;
  buys24h: number | null; sells24h: number | null; metricsComplete: boolean;
};
export type CatalogPage = {
  entries: CatalogEntry[];
  pairFiCount: number;
  discoveryCount: number;
};

/** One PostgreSQL snapshot for counts, global ranking and the requested page.
 * Only page IDs/metrics leave the database. No candidate cap or browser-side sort.
 * Offset pagination is deterministic for unchanged data; live metric/catalog changes
 * between requests may still move rows, as with any live offset-based feed.
 */
export function homeCatalogQuery(input: {
  board: HomeBoard; venue: HomeVenue; offset: number; limit: number;
  native: boolean; nativeRows?: NativeRankRow[]; discoveryIds?: string[]; skipDiscoveryCount?: boolean; discovery: boolean; chainId: number; usdQuote: string; now: Date;
  /** Terminal-only. Home callers omit these. `allPools` lists every pool instead of one representative per pair. */
  venueId?: string; allPools?: boolean; minLiquidityUsd?: string | null; maxAgeMs?: number | null;
  /** Null liquidity, volume, and last-swap fail these bounds. Incomplete volume stays null. */
  bounds?: CatalogBounds;
}) {
  const { board, venue, now } = input;
  const since = new Date(now.getTime() - 86_400_000);
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const venueSql = input.venueId
    ? Prisma.sql`AND m."venueId" = ${input.venueId}`
    : venue === "uniswap-v4" || venue === "uniswap-v3" || venue === "uniswap-v2"
      ? Prisma.sql`AND m."venueId" = ${venue}`
      : Prisma.empty;
  const ageFloor = input.maxAgeMs != null && Number.isFinite(input.maxAgeMs) && input.maxAgeMs > 0
    ? new Date(now.getTime() - input.maxAgeMs)
    : null;
  const constraintSql = Prisma.sql`${venueSql}
      ${board === "new" ? Prisma.sql`AND m."createdAt" >= ${week}` : Prisma.empty}
      ${ageFloor ? Prisma.sql`AND m."createdAt" >= ${ageFloor}` : Prisma.empty}
      ${input.minLiquidityUsd != null && input.minLiquidityUsd !== ""
        ? Prisma.sql`AND m."liquidityUsd" IS NOT NULL AND m."liquidityUsd" >= ${input.minLiquidityUsd}::numeric`
        : Prisma.empty}`;
  const metrics = board === "volume" || board === "trending";
  const bounded = catalogBoundsActive(input.bounds);
  const attachVolume = metrics || input.bounds?.minVol != null || input.bounds?.maxVol != null;
  const empty = Prisma.sql`SELECT NULL::text AS id, NULL::text AS source,
    NULL::numeric AS volume, NULL::numeric AS "quoteVolume", NULL::int AS "trades24h",
    NULL::numeric AS liquidity, NULL::timestamp AS created, NULL::timestamp AS last,
    NULL::int AS trades, false AS complete, NULL::int AS buys, NULL::int AS sells WHERE FALSE`;
  const native = input.nativeRows ? Prisma.sql`
    SELECT n.id, 'pairfi'::text AS source, n.volume::numeric AS volume,
      NULL::numeric AS "quoteVolume", NULL::int AS "trades24h", n.liquidity::numeric AS liquidity,
      n.created::timestamp AS created, n.last::timestamp AS last, n.trades,
      true AS complete, NULL::int AS buys, NULL::int AS sells
    FROM jsonb_to_recordset(${JSON.stringify(input.nativeRows)}::jsonb)
      AS n(id text, volume text, liquidity text, created text, last text, trades int)
    ${board === "new" ? Prisma.sql`WHERE n.created::timestamp >= ${week}` : Prisma.empty}
  ` : input.native ? Prisma.sql`
    SELECT p."pairId" AS id, 'pairfi'::text AS source, p."volume24hUsd" AS volume,
      NULL::numeric AS "quoteVolume", NULL::int AS "trades24h",
      CASE WHEN p.status::text IN ('ACTIVE_CURVE', 'GRADUATING') THEN
        trunc(trunc(greatest(p."realQuoteReserve", 0) / power(10::numeric,
          greatest(0, least(36, a.decimals))), 18) * greatest(coalesce(a."priceUsd", 0), 0), 18)
        ELSE p."liquidityUsd" END AS liquidity,
      p."createdAt" AS created, p."lastTradeAt" AS last, p."tradeCount" AS trades, true AS complete, NULL::int AS buys, NULL::int AS sells
    FROM "Pair" p JOIN "Asset" a ON a.address = p."quoteAsset"
    WHERE NOT p.hidden ${nativeQuarantineSql()} ${board === "new" ? Prisma.sql`AND p."createdAt" >= ${week}` : Prisma.empty}
  ` : empty;
  const complete = metricCoverageSql(now);
  const discovery = input.discovery ? Prisma.sql`
    SELECT m.id, 'discovery'::text AS source,
      ${attachVolume ? Prisma.sql`CASE WHEN ${complete} AND lower(a."normalizedAddress") = ${input.usdQuote.toLowerCase()}
        AND a.decimals BETWEEN 0 AND 36 THEN coalesce(s.quote,0) / power(10::numeric, a.decimals) END` : Prisma.sql`NULL::numeric`} AS volume,
      ${attachVolume ? Prisma.sql`CASE WHEN ${complete} AND a.decimals BETWEEN 0 AND 36 THEN coalesce(s.quote,0) / power(10::numeric, a.decimals) END` : Prisma.sql`NULL::numeric`} AS "quoteVolume",
      ${attachVolume ? Prisma.sql`CASE WHEN ${complete} THEN coalesce(s.trades, 0) END` : Prisma.sql`NULL::int`} AS "trades24h",
      m."liquidityUsd" AS liquidity, m."createdAt" AS created, m."lastSwapAt" AS last,
      m."tradeCount" AS trades,
      ${attachVolume ? Prisma.sql`coalesce(${complete},false)` : Prisma.sql`false`} AS complete,
      ${attachVolume ? Prisma.sql`CASE WHEN ${complete} THEN coalesce(s.buys,0) END` : Prisma.sql`NULL::int`} AS buys,
      ${attachVolume ? Prisma.sql`CASE WHEN ${complete} THEN coalesce(s.sells,0) END` : Prisma.sql`NULL::int`} AS sells
    FROM "DiscoveredMarket" m
    ${attachVolume ? Prisma.sql`LEFT JOIN "DiscoveredAsset" a ON a.id = m."quoteAssetId"
      LEFT JOIN recent s ON s."marketId" = m.id
      LEFT JOIN "DiscoveryMetricCursor" c ON c.id=(m."chainId"::text || ':' || m."venueId")` : Prisma.empty}
    WHERE m."chainId" = ${input.chainId}
      ${input.discoveryIds || input.allPools ? Prisma.empty : Prisma.sql`AND ${pairRankRepresentativeSql(venue)}`}
      ${input.discoveryIds ? Prisma.sql`AND m.id IN (${Prisma.join(input.discoveryIds.length ? input.discoveryIds : ["__empty__"])})` : Prisma.empty}
      ${constraintSql}
  ` : empty;
  // Same formula as homeTrendingScore: unavailable volume/trades contribute zero.
  // Native trades24h was unavailable in the existing feed; keep that semantics.
  const score = Prisma.sql`coalesce(volume, 0) + coalesce("trades24h", 0) * 25 +
    CASE WHEN last <= ${now} AND last > ${new Date(now.getTime() - 3_600_000)} THEN 100
      WHEN last <= ${now} AND last > ${since} THEN 10 ELSE 0 END`;
  const order = board === "trending" ? Prisma.sql`complete DESC, ${score} DESC, last DESC NULLS LAST, source, id`
    : board === "volume" ? Prisma.sql`volume DESC NULLS LAST, coalesce("trades24h", 0) DESC, source, id`
    : board === "liquidity" ? Prisma.sql`liquidity DESC NULLS LAST, source, id`
    : board === "new" || board === "pairfi" || venue === "pairfi" ? Prisma.sql`created DESC, source, id`
    : Prisma.sql`CASE WHEN source = 'pairfi' THEN 0 ELSE 1 END,
        last DESC NULLS LAST, trades DESC, created DESC, source, id`;
  const pageSql = Prisma.sql`
    catalog AS (SELECT * FROM native UNION ALL SELECT * FROM discovery),
    page_candidates AS (SELECT * FROM catalog ORDER BY ${order} LIMIT ${input.limit} OFFSET ${input.offset}),
    page AS (
      SELECT id, source, volume::text, "quoteVolume"::text, "trades24h", buys AS "buys24h", sells AS "sells24h", complete AS "metricsComplete",
        row_number() OVER (ORDER BY ${order}) AS ordinal
      FROM page_candidates
    )`;
  const recentCte = input.discovery && attachVolume ? Prisma.sql`recent AS (
      ${metricRecentSql(now, input.discoveryIds)}
    ),` : Prisma.empty;
  if (bounded) {
    return Prisma.sql`WITH
      ${recentCte}
      native_src AS NOT MATERIALIZED (${native}), native AS (SELECT * FROM native_src ${boundWhere(input.bounds, now)}),
      discovery_src AS NOT MATERIALIZED (${discovery}), discovery AS (SELECT * FROM discovery_src ${boundWhere(input.bounds, now)}),
      ${pageSql}
      SELECT (SELECT count(*)::int FROM native) AS "pairFiCount",
        ${input.discovery && !input.skipDiscoveryCount ? Prisma.sql`(SELECT count(*)::int FROM discovery)` : Prisma.sql`0`} AS "discoveryCount",
        coalesce((SELECT jsonb_agg(to_jsonb(page) - 'ordinal' ORDER BY ordinal) FROM page), '[]'::jsonb) AS entries`;
  }
  return Prisma.sql`WITH
    ${recentCte}
    native AS NOT MATERIALIZED (${native}), discovery AS NOT MATERIALIZED (${discovery}),
    ${pageSql}
    SELECT (SELECT count(*)::int FROM native) AS "pairFiCount",
      ${input.discovery && !input.skipDiscoveryCount ? Prisma.sql`(SELECT count(*)::int FROM "DiscoveredMarket" m WHERE m."chainId"=${input.chainId}
      ${constraintSql}
      ${input.discoveryIds ? Prisma.sql`AND m.id IN (${Prisma.join(input.discoveryIds.length ? input.discoveryIds : ["__empty__"])})` : Prisma.empty})` : Prisma.sql`0`} AS "discoveryCount",
      coalesce((SELECT jsonb_agg(to_jsonb(page) - 'ordinal' ORDER BY ordinal) FROM page), '[]'::jsonb) AS entries`;
}

export function nextCatalogOffset(offset: number, page: CatalogPage): number | null {
  const end = offset + page.entries.length;
  return page.entries.length > 0 && end < page.pairFiCount + page.discoveryCount ? end : null;
}
