-- discovery_v2_metrics_v1_production
-- NOT APPLIED. Do not run this until a separate production approval.
-- Apply only after docs/discovery/discovery-v2-history-v1-production.sql commits.
-- This is not docs/discovery/discovery-v2-metrics-v1.sql. That file only allows
-- the disposable database dexomo_probe_v2_history.
--
-- Session, before this file:
--   SELECT set_config('application_name', 'dexomo-v2-metrics-migration', false);
--   SELECT set_config('dexomo.v2_metrics_target', '<exact database name>', false);
--   SELECT set_config('dexomo.v2_metrics_confirm', 'apply-v2-metrics', false);
-- Run as discovery_migrator, a non-superuser that can CREATE in schema public.
-- Creates HistoricalV2MetricBucket only. The new table is owned by
-- discovery_migrator. Grants discovery_writer SELECT, INSERT, UPDATE, DELETE
-- and discovery_reader SELECT on that new table only. Does not insert
-- 4663:uniswap-v2-events-metrics. Does not ALTER or regrant HistoricalV2Event,
-- DiscoveryMetricBucket, or DiscoveredCandle.
--
-- Recovery is the backup taken before the history migration. See
-- docs/discovery/discovery-v2-production-recovery.md.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_v2_metrics_production$
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'v2 metrics production migration requires PostgreSQL 16';
  END IF;
  IF current_setting('application_name') IS DISTINCT FROM 'dexomo-v2-metrics-migration' THEN
    RAISE EXCEPTION 'v2 metrics production migration requires application_name dexomo-v2-metrics-migration';
  END IF;
  IF current_setting('dexomo.v2_metrics_target', true) IS DISTINCT FROM current_database() THEN
    RAISE EXCEPTION 'v2 metrics production migration target does not match current_database()';
  END IF;
  IF current_setting('dexomo.v2_metrics_confirm', true) IS DISTINCT FROM 'apply-v2-metrics' THEN
    RAISE EXCEPTION 'v2 metrics production migration requires confirm apply-v2-metrics';
  END IF;
  IF current_database() IN ('postgres', 'template0', 'template1') THEN
    RAISE EXCEPTION 'v2 metrics production migration refuses database %', current_database();
  END IF;
  IF current_user IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'v2 metrics production migration must run as discovery_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    RAISE EXCEPTION 'v2 metrics production migration refuses a superuser';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'discovery_writer' AND rolsuper = false) THEN
    RAISE EXCEPTION 'v2 metrics production migration requires discovery_writer';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'discovery_reader' AND rolsuper = false) THEN
    RAISE EXCEPTION 'v2 metrics production migration requires discovery_reader';
  END IF;
  IF pg_has_role('discovery_writer', 'discovery_migrator', 'MEMBER') THEN
    RAISE EXCEPTION 'discovery_writer must not be a member of discovery_migrator';
  END IF;
  IF NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'v2 metrics production migration needs CREATE on schema public';
  END IF;
  IF to_regclass('public."HistoricalV2Event"') IS NULL THEN
    RAISE EXCEPTION 'v2 metrics production migration requires HistoricalV2Event';
  END IF;
  IF to_regclass('public."DiscoveryMetricCursor"') IS NULL THEN
    RAISE EXCEPTION 'v2 metrics production migration requires DiscoveryMetricCursor';
  END IF;
  IF to_regclass('public."HistoricalV2MetricBucket"') IS NOT NULL THEN
    RAISE EXCEPTION 'HistoricalV2MetricBucket already exists. Refusing to skip or alter it.';
  END IF;
END
$dexomo_v2_metrics_production$;

CREATE TABLE "HistoricalV2MetricBucket" (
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

CREATE INDEX "HistoricalV2MetricBucket_open_idx"
    ON "HistoricalV2MetricBucket" ("chainId", "openTime");

CREATE INDEX "HistoricalV2MetricBucket_last_idx"
    ON "HistoricalV2MetricBucket" ("chainId", "lastBlock");

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."HistoricalV2MetricBucket" TO discovery_writer;
GRANT SELECT ON TABLE public."HistoricalV2MetricBucket" TO discovery_reader;

DO $dexomo_v2_metrics_privileges$
BEGIN
  IF pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public."HistoricalV2MetricBucket"'::regclass))
     IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'HistoricalV2MetricBucket must be owned by discovery_migrator';
  END IF;
  IF NOT (
    has_table_privilege('discovery_writer', 'public."HistoricalV2MetricBucket"', 'SELECT')
    AND has_table_privilege('discovery_writer', 'public."HistoricalV2MetricBucket"', 'INSERT')
    AND has_table_privilege('discovery_writer', 'public."HistoricalV2MetricBucket"', 'UPDATE')
    AND has_table_privilege('discovery_writer', 'public."HistoricalV2MetricBucket"', 'DELETE')
    AND NOT has_table_privilege('discovery_writer', 'public."HistoricalV2MetricBucket"', 'TRUNCATE')
    AND has_table_privilege('discovery_reader', 'public."HistoricalV2MetricBucket"', 'SELECT')
    AND NOT has_table_privilege('discovery_reader', 'public."HistoricalV2MetricBucket"', 'INSERT')
    AND NOT has_table_privilege('discovery_reader', 'public."HistoricalV2MetricBucket"', 'UPDATE')
    AND NOT has_table_privilege('discovery_reader', 'public."HistoricalV2MetricBucket"', 'DELETE')
  ) THEN
    RAISE EXCEPTION 'HistoricalV2MetricBucket writer and reader privileges do not match the discovery policy';
  END IF;
END
$dexomo_v2_metrics_privileges$;

COMMIT;
