-- discovery_v2_mint_burn_v4_liquidity_v1_production
-- APPLIED to pairfi_discovery (verified 2026-12-30). HistoricalV2LiquidityEvent and HistoricalV4LiquidityEvent are present. Do not reapply without a separate production approval.
-- Apply only after docs/discovery/discovery-v2-history-v1-production.sql and
-- docs/discovery/discovery-v2-metrics-v1-production.sql commit.
-- This is not docs/discovery/discovery-v2-mint-burn-v4-liquidity-v1.sql.
-- That file only allows the disposable database dexomo_probe_v2_liquidity.
--
-- Session, before this file:
--   SELECT set_config('application_name', 'dexomo-v2-liquidity-migration', false);
--   SELECT set_config('dexomo.v2_liquidity_target', '<exact database name>', false);
--   SELECT set_config('dexomo.v2_liquidity_confirm', 'apply-v2-mint-burn-v4-liquidity', false);
-- Run as discovery_migrator, a non-superuser that can CREATE in schema public.
-- PostgreSQL 16. HistoricalV2Event and HistoricalV2MetricBucket must already exist.
-- Creates HistoricalV2LiquidityEvent and HistoricalV4LiquidityEvent only.
-- Both tables are owned by discovery_migrator. Grants discovery_writer
-- SELECT, INSERT, UPDATE, DELETE and discovery_reader SELECT on those tables
-- only. Does not ALTER HistoricalV2Event, LiquiditySnapshot, or any cursor.
-- After this file commits, docs/discovery/discovery-writer-commit-fence-v1-production.sql
-- must list both tables as required fenced writer tables.
--
-- Recovery is the backup taken before this transaction.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_v2_liquidity_production$
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration requires PostgreSQL 16';
  END IF;
  IF current_setting('application_name') IS DISTINCT FROM 'dexomo-v2-liquidity-migration' THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration requires application_name dexomo-v2-liquidity-migration';
  END IF;
  IF current_setting('dexomo.v2_liquidity_target', true) IS DISTINCT FROM current_database() THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration target does not match current_database()';
  END IF;
  IF current_setting('dexomo.v2_liquidity_confirm', true) IS DISTINCT FROM 'apply-v2-mint-burn-v4-liquidity' THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration requires confirm apply-v2-mint-burn-v4-liquidity';
  END IF;
  IF current_database() IN ('postgres', 'template0', 'template1') THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration refuses database %', current_database();
  END IF;
  IF current_user IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration must run as discovery_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration refuses a superuser';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'discovery_writer' AND rolsuper = false) THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration requires discovery_writer';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'discovery_reader' AND rolsuper = false) THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration requires discovery_reader';
  END IF;
  IF pg_has_role('discovery_writer', 'discovery_migrator', 'MEMBER') THEN
    RAISE EXCEPTION 'discovery_writer must not be a member of discovery_migrator';
  END IF;
  IF NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration needs CREATE on schema public';
  END IF;
  IF to_regclass('public."HistoricalV2Event"') IS NULL THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration requires HistoricalV2Event';
  END IF;
  IF to_regclass('public."HistoricalV2MetricBucket"') IS NULL THEN
    RAISE EXCEPTION 'v2 mint/burn v4 liquidity production migration requires HistoricalV2MetricBucket';
  END IF;
  IF to_regclass('public."HistoricalV2LiquidityEvent"') IS NOT NULL THEN
    RAISE EXCEPTION 'HistoricalV2LiquidityEvent already exists. Refusing to skip or alter it.';
  END IF;
  IF to_regclass('public."HistoricalV4LiquidityEvent"') IS NOT NULL THEN
    RAISE EXCEPTION 'HistoricalV4LiquidityEvent already exists. Refusing to skip or alter it.';
  END IF;
END
$dexomo_v2_liquidity_production$;

CREATE TABLE "HistoricalV2LiquidityEvent" (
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
    sender TEXT NOT NULL,
    recipient TEXT,
    amount0 DECIMAL(78, 0) NOT NULL,
    amount1 DECIMAL(78, 0) NOT NULL,
    CONSTRAINT "HistoricalV2LiquidityEvent_pkey" PRIMARY KEY (id),
    CONSTRAINT "HistoricalV2LiquidityEvent_chain_tx_log" UNIQUE ("chainId", "txHash", "logIndex"),
    CONSTRAINT "HistoricalV2LiquidityEvent_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "HistoricalV2LiquidityEvent_venue" CHECK ("venueId" = 'uniswap-v2'),
    CONSTRAINT "HistoricalV2LiquidityEvent_kind" CHECK (kind IN ('mint', 'burn')),
    CONSTRAINT "HistoricalV2LiquidityEvent_pool" CHECK ("poolAddress" ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "HistoricalV2LiquidityEvent_hash" CHECK ("blockHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV2LiquidityEvent_tx" CHECK ("txHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV2LiquidityEvent_sender" CHECK (sender ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "HistoricalV2LiquidityEvent_payload" CHECK (
        (kind = 'mint' AND recipient IS NULL)
        OR
        (kind = 'burn' AND recipient IS NOT NULL AND recipient ~ '^0x[0-9a-f]{40}$')
    )
);

CREATE INDEX "HistoricalV2LiquidityEvent_pool_range_idx"
    ON "HistoricalV2LiquidityEvent" ("chainId", "poolAddress", "blockNumber", "logIndex");

CREATE INDEX "HistoricalV2LiquidityEvent_block_range_idx"
    ON "HistoricalV2LiquidityEvent" ("chainId", "blockNumber", "logIndex");

CREATE TABLE "HistoricalV4LiquidityEvent" (
    id TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "venueId" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "blockHash" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    timestamp TIMESTAMP(3) NOT NULL,
    sender TEXT NOT NULL,
    "tickLower" INTEGER NOT NULL,
    "tickUpper" INTEGER NOT NULL,
    "liquidityDelta" DECIMAL(78, 0) NOT NULL,
    salt TEXT NOT NULL,
    CONSTRAINT "HistoricalV4LiquidityEvent_pkey" PRIMARY KEY (id),
    CONSTRAINT "HistoricalV4LiquidityEvent_chain_tx_log" UNIQUE ("chainId", "txHash", "logIndex"),
    CONSTRAINT "HistoricalV4LiquidityEvent_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "HistoricalV4LiquidityEvent_venue" CHECK ("venueId" = 'uniswap-v4'),
    CONSTRAINT "HistoricalV4LiquidityEvent_pool" CHECK ("poolId" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_hash" CHECK ("blockHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_tx" CHECK ("txHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_sender" CHECK (sender ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_salt" CHECK (salt ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "HistoricalV4LiquidityEvent_ticks" CHECK ("tickLower" < "tickUpper")
);

CREATE INDEX "HistoricalV4LiquidityEvent_pool_range_idx"
    ON "HistoricalV4LiquidityEvent" ("chainId", "poolId", "blockNumber", "logIndex");

CREATE INDEX "HistoricalV4LiquidityEvent_block_range_idx"
    ON "HistoricalV4LiquidityEvent" ("chainId", "blockNumber", "logIndex");

ALTER TABLE public."HistoricalV2LiquidityEvent" OWNER TO discovery_migrator;
ALTER TABLE public."HistoricalV4LiquidityEvent" OWNER TO discovery_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."HistoricalV2LiquidityEvent" TO discovery_writer;
GRANT SELECT ON TABLE public."HistoricalV2LiquidityEvent" TO discovery_reader;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."HistoricalV4LiquidityEvent" TO discovery_writer;
GRANT SELECT ON TABLE public."HistoricalV4LiquidityEvent" TO discovery_reader;

DO $dexomo_v2_liquidity_privileges$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['HistoricalV2LiquidityEvent', 'HistoricalV4LiquidityEvent'] LOOP
    IF pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = format('public.%I', target)::regclass))
       IS DISTINCT FROM 'discovery_migrator' THEN
      RAISE EXCEPTION '% must be owned by discovery_migrator', target;
    END IF;
    IF NOT (
      has_table_privilege('discovery_writer', format('public.%I', target), 'SELECT')
      AND has_table_privilege('discovery_writer', format('public.%I', target), 'INSERT')
      AND has_table_privilege('discovery_writer', format('public.%I', target), 'UPDATE')
      AND has_table_privilege('discovery_writer', format('public.%I', target), 'DELETE')
      AND NOT has_table_privilege('discovery_writer', format('public.%I', target), 'TRUNCATE')
      AND has_table_privilege('discovery_reader', format('public.%I', target), 'SELECT')
      AND NOT has_table_privilege('discovery_reader', format('public.%I', target), 'INSERT')
      AND NOT has_table_privilege('discovery_reader', format('public.%I', target), 'UPDATE')
      AND NOT has_table_privilege('discovery_reader', format('public.%I', target), 'DELETE')
    ) THEN
      RAISE EXCEPTION '% writer and reader privileges do not match the discovery policy', target;
    END IF;
  END LOOP;
END
$dexomo_v2_liquidity_privileges$;

COMMIT;
