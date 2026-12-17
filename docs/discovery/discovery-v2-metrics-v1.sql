-- discovery_v2_metrics_v1
-- NOT APPLIED to pairfi_discovery, AWS, or port 5432.
-- Apply only after docs/discovery/discovery-v2-history-v1.sql.
-- Adds HistoricalV2MetricBucket only. It does not ALTER DiscoveredSwap,
-- DiscoveryMetricBucket, DiscoveredCandle, or HistoricalV2Event.
-- The metric watermark is a new DiscoveryMetricCursor id,
-- 4663:uniswap-v2-events-metrics. This file does not insert that row.
-- Disposable proof database: dexomo_probe_v2_history.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_v2_metrics_v1$
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'v2 metrics migration requires PostgreSQL 16';
  END IF;
  IF inet_server_port() = 5432 THEN
    RAISE EXCEPTION 'v2 metrics migration refuses port 5432';
  END IF;
  IF current_database() IN (
    'pairfi_discovery', 'pairfi', 'pairfi_agents', 'pairfi_native_46630',
    'pairfi_discovery_old_20261130_105032z', 'pairfi_discovery_restore_check',
    'postgres', 'template0', 'template1'
  ) OR current_database() ILIKE '%pairfi%' THEN
    RAISE EXCEPTION 'v2 metrics migration refuses database %', current_database();
  END IF;
  IF current_database() IS DISTINCT FROM 'dexomo_probe_v2_history' THEN
    RAISE EXCEPTION 'v2 metrics migration offline proof allows only dexomo_probe_v2_history';
  END IF;
  IF to_regclass('public."HistoricalV2Event"') IS NULL THEN
    RAISE EXCEPTION 'v2 metrics migration requires HistoricalV2Event';
  END IF;
END
$dexomo_v2_metrics_v1$;

CREATE TABLE IF NOT EXISTS "HistoricalV2MetricBucket" (
    "chainId" INTEGER NOT NULL,
    "poolAddress" TEXT NOT NULL,
    interval TEXT NOT NULL,
    "openTime" TIMESTAMP(3) NOT NULL,
    "swapCount" INTEGER NOT NULL,
    volume0 DECIMAL(78, 0) NOT NULL,
    volume1 DECIMAL(78, 0) NOT NULL,
    "syncCount" INTEGER NOT NULL,
    "reserve0Close" DECIMAL(78, 0),
    "reserve1Close" DECIMAL(78, 0),
    "firstBlock" BIGINT NOT NULL,
    "lastBlock" BIGINT NOT NULL,
    CONSTRAINT "HistoricalV2MetricBucket_pkey" PRIMARY KEY ("chainId", "poolAddress", interval, "openTime"),
    CONSTRAINT "HistoricalV2MetricBucket_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "HistoricalV2MetricBucket_pool" CHECK ("poolAddress" ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "HistoricalV2MetricBucket_interval" CHECK (interval IN ('5m', '1h', '1d')),
    CONSTRAINT "HistoricalV2MetricBucket_counts" CHECK ("swapCount" >= 0 AND "syncCount" >= 0),
    CONSTRAINT "HistoricalV2MetricBucket_span" CHECK ("firstBlock" >= 0 AND "lastBlock" >= "firstBlock"),
    CONSTRAINT "HistoricalV2MetricBucket_reserves" CHECK (
        ("syncCount" = 0 AND "reserve0Close" IS NULL AND "reserve1Close" IS NULL)
        OR ("syncCount" > 0 AND "reserve0Close" IS NOT NULL AND "reserve1Close" IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS "HistoricalV2MetricBucket_open_idx"
    ON "HistoricalV2MetricBucket" ("chainId", "openTime");

CREATE INDEX IF NOT EXISTS "HistoricalV2MetricBucket_last_idx"
    ON "HistoricalV2MetricBucket" ("chainId", "lastBlock");

COMMIT;
