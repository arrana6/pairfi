-- Read-only check for discovery_v2_metrics_v1_production.
-- NOT a migration. Raises if the session is not the intended database or the
-- bucket shape is missing. Does not insert, update, or drop.
--
-- Session, before this file, as discovery_migrator:
--   SELECT set_config('application_name', 'dexomo-v2-metrics-verify', false);
--   SELECT set_config('dexomo.v2_metrics_target', '<exact database name>', false);

BEGIN;

SET TRANSACTION READ ONLY;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_v2_metrics_verify$
DECLARE
  missing text;
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'v2 metrics verify requires PostgreSQL 16';
  END IF;
  IF current_setting('application_name') IS DISTINCT FROM 'dexomo-v2-metrics-verify' THEN
    RAISE EXCEPTION 'v2 metrics verify requires application_name dexomo-v2-metrics-verify';
  END IF;
  IF current_setting('dexomo.v2_metrics_target', true) IS DISTINCT FROM current_database() THEN
    RAISE EXCEPTION 'v2 metrics verify target does not match current_database()';
  END IF;
  IF current_database() IN ('postgres', 'template0', 'template1') THEN
    RAISE EXCEPTION 'v2 metrics verify refuses database %', current_database();
  END IF;
  IF current_user IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'v2 metrics verify must run as discovery_migrator';
  END IF;
  IF to_regclass('public."HistoricalV2MetricBucket"') IS NULL THEN
    RAISE EXCEPTION 'HistoricalV2MetricBucket is absent';
  END IF;
  IF to_regclass('public."DiscoveryMetricCursor"') IS NULL THEN
    RAISE EXCEPTION 'DiscoveryMetricCursor is absent';
  END IF;
  SELECT string_agg(required.name, ', ')
    INTO missing
  FROM (VALUES
    ('chainId'), ('poolAddress'), ('interval'), ('openTime'), ('swapCount'),
    ('volume0'), ('volume1'), ('syncCount'), ('reserve0Close'), ('reserve1Close'),
    ('firstBlock'), ('lastBlock')
  ) AS required(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'HistoricalV2MetricBucket' AND column_name = required.name
  );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'HistoricalV2MetricBucket is missing columns: %', missing;
  END IF;
  SELECT string_agg(required.name, ', ')
    INTO missing
  FROM (VALUES
    ('HistoricalV2MetricBucket_chain_4663'), ('HistoricalV2MetricBucket_pool'),
    ('HistoricalV2MetricBucket_interval'), ('HistoricalV2MetricBucket_counts'),
    ('HistoricalV2MetricBucket_span'), ('HistoricalV2MetricBucket_reserves')
  ) AS required(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public."HistoricalV2MetricBucket"'::regclass AND conname = required.name
  );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'HistoricalV2MetricBucket is missing constraints: %', missing;
  END IF;
  IF to_regclass('public."HistoricalV2MetricBucket_open_idx"') IS NULL
     OR to_regclass('public."HistoricalV2MetricBucket_last_idx"') IS NULL THEN
    RAISE EXCEPTION 'HistoricalV2MetricBucket is missing an index';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "DiscoveryMetricCursor" WHERE id = '4663:uniswap-v2-events-metrics'
  ) THEN
    RAISE EXCEPTION 'historical metric watermark was inserted by the migration. It must be created by the metrics writer.';
  END IF;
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
$dexomo_v2_metrics_verify$;

ROLLBACK;
