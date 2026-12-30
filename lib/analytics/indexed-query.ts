/** One PostgreSQL snapshot; no market-page limit applies to any denominator.
 * $1 is a bound as-of timestamp. LIMIT applies only AFTER ranking all eligible rows.
 * A 1m price observation must be within five minutes before the requested start.
 */
export const INDEXED_ANALYTICS_SQL = `
WITH trade_observations AS (
  SELECT "pairId", count(*) AS observations,
    coalesce(sum("valueUsd") FILTER (WHERE timestamp >= ($1::timestamptz AT TIME ZONE 'UTC') - interval '24 hours'), 0) AS volume
  FROM "Trade" WHERE timestamp <= ($1::timestamptz AT TIME ZONE 'UTC') GROUP BY "pairId"
), visible AS (
  SELECT p.*, a.symbol AS "quoteSymbol", a.type AS "quoteType", t.symbol AS "baseSymbol",
    a."priceUsd" AS "quotePriceUsd",
    CASE WHEN o.observations > 0 THEN o.volume WHEN p."tradeCount" = 0 THEN 0 ELSE NULL END AS "observedVolume24h",
    CASE WHEN p.status IN ('ACTIVE_CURVE', 'GRADUATING') THEN
      CASE WHEN p."realQuoteReserve" = 0 THEN 0
        WHEN a."priceUsd" > 0 THEN p."realQuoteReserve" / power(10::numeric, a.decimals) * a."priceUsd"
        ELSE NULL END
      ELSE p."liquidityUsd" END AS liquidity
  FROM "Pair" p JOIN "Asset" a ON a.address = p."quoteAsset"
  JOIN "Token" t ON t.address = p."baseToken"
  LEFT JOIN trade_observations o ON o."pairId" = p."pairId" WHERE NOT p.hidden
), returns AS (
  SELECT p.*, CASE WHEN p."createdAt" <= ($1::timestamptz AT TIME ZONE 'UTC') - interval '24 hours'
      AND s."closeUsd" > 0 AND s."quoteUsd" > 0 AND p."priceUsd" > 0 AND p."quotePriceUsd" > 0
    THEN (p."priceUsd" / s."closeUsd" - 1) * 100 END AS "tokenReturn",
    CASE WHEN p."createdAt" <= ($1::timestamptz AT TIME ZONE 'UTC') - interval '24 hours'
      AND s."closeUsd" > 0 AND s."quoteUsd" > 0 AND p."priceUsd" > 0 AND p."quotePriceUsd" > 0
    THEN (p."quotePriceUsd" / s."quoteUsd" - 1) * 100 END AS "quoteReturn"
  FROM visible p LEFT JOIN LATERAL (
    SELECT s."closeUsd", s."quoteUsd" FROM "PriceSnapshot" s
    WHERE s."pairId" = p."pairId" AND s.bucket = '1m'
      AND s.timestamp <= ($1::timestamptz AT TIME ZONE 'UTC') - interval '24 hours'
      AND s.timestamp >= ($1::timestamptz AT TIME ZONE 'UTC') - interval '24 hours 5 minutes'
    ORDER BY s.timestamp DESC LIMIT 1
  ) s ON true
), leaders AS (
  SELECT "pairId", "baseSymbol", "quoteSymbol", "tokenReturn" AS "change24h", "quoteReturn" AS "quoteChange24h",
    "tokenReturn" - "quoteReturn" AS "relative24h"
  FROM returns WHERE "tokenReturn" IS NOT NULL AND "quoteReturn" IS NOT NULL
  ORDER BY "relative24h" DESC, "pairId" ASC LIMIT 8
), retained AS (
  SELECT count(DISTINCT lower(t.wallet))::int AS traders, count(*)::int AS trades,
    min(t.timestamp) AS "firstTradeAt", max(t.timestamp) AS "lastTradeAt"
  FROM "Trade" t JOIN visible p ON p."pairId" = t."pairId" WHERE t.timestamp <= ($1::timestamptz AT TIME ZONE 'UTC')
), totals AS (
  SELECT count(*)::int AS markets, count(DISTINCT "baseToken")::int AS tokens,
    CASE WHEN count(*) = 0 THEN 0 ELSE sum("observedVolume24h") END AS "volume24hUsd",
    count("observedVolume24h")::int AS "volumeCovered",
    coalesce(sum("volumeTotalUsd"), 0) AS "volumeTotalUsd",
    CASE WHEN count(*) = 0 THEN 0 ELSE sum(liquidity) END AS "tvlUsd",
    count(liquidity)::int AS "liquidityCovered",
    count("tokenReturn")::int AS "relativeCovered",
    coalesce(sum("tradeCount"), 0)::bigint AS "indexedTrades"
  FROM returns
), lifecycle AS (SELECT status, count(*)::int AS n FROM visible GROUP BY status),
quotes AS (SELECT "quoteAsset" AS address, "quoteSymbol" AS symbol, count(*)::int AS markets FROM visible GROUP BY "quoteAsset", "quoteSymbol"),
categories AS (
  SELECT "quoteType" AS type, count(*)::int AS "marketCount", count(DISTINCT "quoteAsset")::int AS "assetCount",
    sum("observedVolume24h") AS "volume24hUsd", count("observedVolume24h")::int AS "volumeCovered", sum(liquidity) AS "liquidityUsd", count(liquidity)::int AS "liquidityCovered"
  FROM visible GROUP BY "quoteType"
), narratives AS (
  SELECT n.slug, n.name, n.description, count(p."pairId")::int AS "marketCount",
    CASE WHEN count(p."pairId") = 0 THEN 0 ELSE sum(p."observedVolume24h") END AS "volume24hUsd",
    count(p."observedVolume24h")::int AS "volumeCovered",
    CASE WHEN count(p."pairId") = 0 THEN 0 ELSE sum(p.liquidity) END AS "liquidityUsd",
    count(p.liquidity)::int AS "liquidityCovered",
    count(*) FILTER (WHERE p."tokenReturn" IS NOT NULL AND p.liquidity > 0)::int AS "indexCovered",
    sum(p."tokenReturn" * p.liquidity) FILTER (WHERE p."tokenReturn" IS NOT NULL AND p.liquidity > 0)
      / nullif(sum(p.liquidity) FILTER (WHERE p."tokenReturn" IS NOT NULL AND p.liquidity > 0), 0) AS "index24h"
  FROM "Narrative" n LEFT JOIN "PairNarrative" pn ON pn."narrativeSlug" = n.slug
  LEFT JOIN returns p ON p."pairId" = pn."pairId" GROUP BY n.slug, n.name, n.description
)
SELECT row_to_json(totals) AS totals, row_to_json(retained) AS retained,
  (SELECT count(*)::int FROM "Asset" WHERE status = 'ACTIVE') AS "quoteAssets",
  coalesce((SELECT json_object_agg(status, n) FROM lifecycle), '{}'::json) AS lifecycle,
  coalesce((SELECT json_agg(quotes ORDER BY address) FROM quotes), '[]'::json) AS "byQuote",
  coalesce((SELECT json_agg(leaders ORDER BY "relative24h" DESC, "pairId") FROM leaders), '[]'::json) AS relative,
  coalesce((SELECT json_agg(categories ORDER BY type) FROM categories), '[]'::json) AS categories,
  coalesce((SELECT json_agg(narratives ORDER BY name) FROM narratives), '[]'::json) AS narratives
FROM totals CROSS JOIN retained`;
