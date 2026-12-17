-- Read-only check for discovery_v2_metrics_v1. Do not run against production
-- until that migration has been applied under a separate approval.
-- Confirms the table, its key, and that the live venue metric cursor id is
-- not the historical watermark.

SELECT c.relname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'HistoricalV2MetricBucket';

SELECT conname
FROM pg_constraint
WHERE conrelid = 'public."HistoricalV2MetricBucket"'::regclass
ORDER BY conname;

SELECT id, "lastBlock"
FROM "DiscoveryMetricCursor"
WHERE id IN ('4663:uniswap-v2', '4663:uniswap-v2-events-metrics');
