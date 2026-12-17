-- Rollback for discovery_v2_metrics_v1.
-- NOT APPLIED. Refuses port 5432 and every pairfi database.
-- Drops HistoricalV2MetricBucket and the historical metric watermark only.
-- Does not drop HistoricalV2Event, DiscoveryMetricBucket, or DiscoveredCandle.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_v2_metrics_v1_rollback$
BEGIN
  IF inet_server_port() = 5432 THEN
    RAISE EXCEPTION 'v2 metrics rollback refuses port 5432';
  END IF;
  IF current_database() ILIKE '%pairfi%' OR current_database() IN ('postgres', 'template0', 'template1') THEN
    RAISE EXCEPTION 'v2 metrics rollback refuses database %', current_database();
  END IF;
  IF current_database() IS DISTINCT FROM 'dexomo_probe_v2_history' THEN
    RAISE EXCEPTION 'v2 metrics rollback offline proof allows only dexomo_probe_v2_history';
  END IF;
END
$dexomo_v2_metrics_v1_rollback$;

DELETE FROM "DiscoveryMetricCursor" WHERE id = '4663:uniswap-v2-events-metrics';
DROP TABLE IF EXISTS "HistoricalV2MetricBucket";

COMMIT;
