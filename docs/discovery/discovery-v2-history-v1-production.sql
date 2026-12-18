-- discovery_v2_history_v1_production
-- NOT APPLIED. Do not run this until a separate production approval.
-- This is not docs/discovery/discovery-v2-history-v1.sql. That file only
-- allows the disposable database dexomo_probe_v2_history.
--
-- Session, before this file:
--   SELECT set_config('application_name', 'dexomo-v2-history-migration', false);
--   SELECT set_config('dexomo.v2_history_target', '<exact database name>', false);
--   SELECT set_config('dexomo.v2_history_confirm', 'apply-v2-history', false);
-- Run as discovery_migrator, a non-superuser that can CREATE in schema public.
-- PostgreSQL 16. CanonicalBlock and DiscoveryIndexerState must already exist.
-- Creates HistoricalV2Event only. The new table is owned by discovery_migrator.
-- Grants discovery_writer SELECT, INSERT, UPDATE, DELETE and discovery_reader
-- SELECT on that new table only. Does not insert a cursor and does not ALTER
-- or regrant DiscoveredSwap, LiquiditySnapshot, CanonicalBlock, or DiscoveryMetricCursor.
--
-- Recovery is the backup taken before this transaction. See
-- docs/discovery/discovery-v2-production-recovery.md.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_v2_history_production$
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'v2 history production migration requires PostgreSQL 16';
  END IF;
  IF current_setting('application_name') IS DISTINCT FROM 'dexomo-v2-history-migration' THEN
    RAISE EXCEPTION 'v2 history production migration requires application_name dexomo-v2-history-migration';
  END IF;
  IF current_setting('dexomo.v2_history_target', true) IS DISTINCT FROM current_database() THEN
    RAISE EXCEPTION 'v2 history production migration target does not match current_database()';
  END IF;
  IF current_setting('dexomo.v2_history_confirm', true) IS DISTINCT FROM 'apply-v2-history' THEN
    RAISE EXCEPTION 'v2 history production migration requires confirm apply-v2-history';
  END IF;
  IF current_database() IN ('postgres', 'template0', 'template1') THEN
    RAISE EXCEPTION 'v2 history production migration refuses database %', current_database();
  END IF;
  IF current_user IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'v2 history production migration must run as discovery_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    RAISE EXCEPTION 'v2 history production migration refuses a superuser';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'discovery_writer' AND rolsuper = false) THEN
    RAISE EXCEPTION 'v2 history production migration requires discovery_writer';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'discovery_reader' AND rolsuper = false) THEN
    RAISE EXCEPTION 'v2 history production migration requires discovery_reader';
  END IF;
  IF pg_has_role('discovery_writer', 'discovery_migrator', 'MEMBER') THEN
    RAISE EXCEPTION 'discovery_writer must not be a member of discovery_migrator';
  END IF;
  IF NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'v2 history production migration needs CREATE on schema public';
  END IF;
  IF to_regclass('public."CanonicalBlock"') IS NULL THEN
    RAISE EXCEPTION 'v2 history production migration requires CanonicalBlock';
  END IF;
  IF to_regclass('public."DiscoveryIndexerState"') IS NULL THEN
    RAISE EXCEPTION 'v2 history production migration requires DiscoveryIndexerState';
  END IF;
  IF to_regclass('public."HistoricalV2Event"') IS NOT NULL THEN
    RAISE EXCEPTION 'HistoricalV2Event already exists. Refusing to skip or alter it.';
  END IF;
END
$dexomo_v2_history_production$;

CREATE TABLE "HistoricalV2Event" (
    id TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "venueId" TEXT NOT NULL,
    "poolAddress" TEXT NOT NULL,
    kind TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "blockHash" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    timestamp TIMESTAMP(3) NOT NULL,
    sender TEXT,
    recipient TEXT,
    "amount0In" DECIMAL(78, 0),
    "amount1In" DECIMAL(78, 0),
    "amount0Out" DECIMAL(78, 0),
    "amount1Out" DECIMAL(78, 0),
    reserve0 DECIMAL(78, 0),
    reserve1 DECIMAL(78, 0),
    CONSTRAINT "HistoricalV2Event_pkey" PRIMARY KEY (id),
    CONSTRAINT "HistoricalV2Event_chain_tx_log" UNIQUE ("chainId", "txHash", "logIndex"),
    CONSTRAINT "HistoricalV2Event_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "HistoricalV2Event_venue" CHECK ("venueId" = 'uniswap-v2'),
    CONSTRAINT "HistoricalV2Event_kind" CHECK (kind IN ('swap', 'sync')),
    CONSTRAINT "HistoricalV2Event_pool" CHECK ("poolAddress" ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "HistoricalV2Event_hash" CHECK ("blockHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV2Event_tx" CHECK ("txHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV2Event_payload" CHECK (
        (kind = 'swap'
            AND "amount0In" IS NOT NULL AND "amount1In" IS NOT NULL
            AND "amount0Out" IS NOT NULL AND "amount1Out" IS NOT NULL
            AND reserve0 IS NULL AND reserve1 IS NULL)
        OR
        (kind = 'sync'
            AND reserve0 IS NOT NULL AND reserve1 IS NOT NULL
            AND "amount0In" IS NULL AND "amount1In" IS NULL
            AND "amount0Out" IS NULL AND "amount1Out" IS NULL)
    )
);

CREATE INDEX "HistoricalV2Event_pool_range_idx"
    ON "HistoricalV2Event" ("chainId", "poolAddress", "blockNumber", "logIndex");

CREATE INDEX "HistoricalV2Event_block_range_idx"
    ON "HistoricalV2Event" ("chainId", "blockNumber", "logIndex");

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."HistoricalV2Event" TO discovery_writer;
GRANT SELECT ON TABLE public."HistoricalV2Event" TO discovery_reader;

DO $dexomo_v2_history_privileges$
BEGIN
  IF pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public."HistoricalV2Event"'::regclass))
     IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'HistoricalV2Event must be owned by discovery_migrator';
  END IF;
  IF NOT (
    has_table_privilege('discovery_writer', 'public."HistoricalV2Event"', 'SELECT')
    AND has_table_privilege('discovery_writer', 'public."HistoricalV2Event"', 'INSERT')
    AND has_table_privilege('discovery_writer', 'public."HistoricalV2Event"', 'UPDATE')
    AND has_table_privilege('discovery_writer', 'public."HistoricalV2Event"', 'DELETE')
    AND NOT has_table_privilege('discovery_writer', 'public."HistoricalV2Event"', 'TRUNCATE')
    AND has_table_privilege('discovery_reader', 'public."HistoricalV2Event"', 'SELECT')
    AND NOT has_table_privilege('discovery_reader', 'public."HistoricalV2Event"', 'INSERT')
    AND NOT has_table_privilege('discovery_reader', 'public."HistoricalV2Event"', 'UPDATE')
    AND NOT has_table_privilege('discovery_reader', 'public."HistoricalV2Event"', 'DELETE')
  ) THEN
    RAISE EXCEPTION 'HistoricalV2Event writer and reader privileges do not match the discovery policy';
  END IF;
END
$dexomo_v2_history_privileges$;

COMMIT;
