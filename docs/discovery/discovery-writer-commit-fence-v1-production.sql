-- discovery_writer_commit_fence_v1_production
-- APPLIED to pairfi_discovery on December 22, 2026 (13 deferred triggers at that apply). Verified 2026-12-30: 15 deferred commit-fence triggers after the V2/V4 liquidity migration added 2 more. Do not reapply without a separate production approval.
-- This is not docs/discovery/discovery-writer-commit-fence-v1.sql. That file
-- is a disposable proof: it refuses every database whose name contains pairfi,
-- refuses port 5432, and is the only SQL the writer test loader reads.
--
-- Order, each already committed under its own approval:
--   1. docs/discovery/discovery-writer-fence-v1.sql
--      discovery_writer_fence exists. DiscoveryCoverageSpan already exists
--      and is owned by discovery_migrator. The December 16, 2026 apply is the
--      recorded production fence. This file does not reapply it.
--   2. docs/discovery/discovery-canonical-timestamp-v1.sql
--      CanonicalBlock already exists. That file adds nullable blockTimestamp.
--      docs/discovery/discovery-canonical-block-v1.sql refuses pairfi_discovery
--      and must not be used to recreate the table.
--   3. docs/discovery/discovery-v2-history-v1-production.sql
--      HistoricalV2Event exists and is owned by discovery_migrator.
--   4. docs/discovery/discovery-v2-metrics-v1-production.sql
--      HistoricalV2MetricBucket exists and is owned by discovery_migrator.
--   5. docs/discovery/discovery-v2-mint-burn-v4-liquidity-v1-production.sql
--      HistoricalV2LiquidityEvent and HistoricalV4LiquidityEvent exist and
--      are owned by discovery_migrator.
--   6. This file. It attaches the deferred commit trigger. It does not create
--      tables, roles, or rows, and it does not edit the files above.
--
-- Session, before this file:
--   SELECT set_config('application_name', 'dexomo-commit-fence-migration', false);
--   SELECT set_config('dexomo.commit_fence_target', 'pairfi_discovery', false);
--   SELECT set_config('dexomo.commit_fence_confirm', 'apply-commit-fence-production', false);
-- Run as discovery_migrator, a non-superuser that already owns the tables.
-- The only accepted database name is pairfi_discovery. pairfi, postgres, and
-- every pairfi_discovery backup or restore name are refused. A matching target
-- GUC is required, so a lookalike database cannot reuse this confirmation.
--
-- Reviewed table policy for pairfi_discovery:
--   Fenced writer tables, required. A missing one aborts the transaction:
--     discovery_writer_fence, DiscoveryIndexerState, DiscoveryMetricCursor,
--     CanonicalBlock, HistoricalV2Event, HistoricalV2MetricBucket,
--     HistoricalV2LiquidityEvent, HistoricalV4LiquidityEvent,
--     DiscoveredMarket, DiscoveredAsset, DiscoveredSwap, DiscoveredCandle,
--     DiscoveryMetricBucket, LiquiditySnapshot, MarketVenue.
--   Fenced only when already present. Absence does not fail this rollout.
--     Contract tables belong to the disabled scanner:
--     DiscoveredContract, ContractDiscoveryHeader, ContractDiscoveryCursor.
--   Present in the production catalog and not written by this runtime writer.
--     A missing one aborts. This file revokes INSERT, UPDATE, DELETE,
--     TRUNCATE, TRIGGER, and REFERENCES from discovery_writer and from PUBLIC.
--     SELECT remains. No commit trigger is added:
--     DiscoveryCoverageSpan, CanonicalRecovery, DiscoveryHistoryGap,
--     DiscoverySwapReceipt.
--   Any other public ordinary or partitioned table is an unreviewed public
--     table. This file aborts and does not fence or regrant it.
-- Adding a new writer table requires editing this file before that path runs.
--
-- discovery_migrator remains the owner, so the migrator can still disable a
-- trigger. discovery_writer must not be the owner, a member of the migrator,
-- a superuser, or able to disable triggers. session_replication_role=replica
-- skips triggers and can be set only by a superuser. This file does not
-- remove that superuser bypass.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = pg_catalog, public;

DO $dexomo_commit_fence_production$
DECLARE
  target text;
  present text[] := ARRAY[]::text[];
  required text[] := ARRAY[
    'discovery_writer_fence',
    'DiscoveryIndexerState',
    'DiscoveryMetricCursor',
    'CanonicalBlock',
    'HistoricalV2Event',
    'HistoricalV2MetricBucket',
    'HistoricalV2LiquidityEvent',
    'HistoricalV4LiquidityEvent',
    'DiscoveredMarket',
    'DiscoveredAsset',
    'DiscoveredSwap',
    'DiscoveredCandle',
    'DiscoveryMetricBucket',
    'LiquiditySnapshot',
    'MarketVenue'
  ];
  later text[] := ARRAY[
    'DiscoveredContract',
    'ContractDiscoveryHeader',
    'ContractDiscoveryCursor'
  ];
  retained text[] := ARRAY[
    'DiscoveryCoverageSpan',
    'CanonicalRecovery',
    'DiscoveryHistoryGap',
    'DiscoverySwapReceipt'
  ];
  reviewed text[];
  unknown_table text;
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'commit fence production migration requires PostgreSQL 16';
  END IF;
  IF current_setting('application_name') IS DISTINCT FROM 'dexomo-commit-fence-migration' THEN
    RAISE EXCEPTION 'commit fence production migration requires application_name dexomo-commit-fence-migration';
  END IF;
  IF current_setting('dexomo.commit_fence_target', true) IS DISTINCT FROM current_database() THEN
    RAISE EXCEPTION 'commit fence production migration target does not match current_database()';
  END IF;
  IF current_setting('dexomo.commit_fence_confirm', true) IS DISTINCT FROM 'apply-commit-fence-production' THEN
    RAISE EXCEPTION 'commit fence production migration requires confirm apply-commit-fence-production';
  END IF;
  IF current_database() IS DISTINCT FROM 'pairfi_discovery' THEN
    RAISE EXCEPTION 'commit fence production migration refuses %', current_database();
  END IF;
  IF current_user IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'commit fence production migration must run as discovery_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    RAISE EXCEPTION 'commit fence production migration refuses a superuser';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'discovery_writer'
      AND rolsuper = false
      AND rolcanlogin = true
      AND rolreplication = false
      AND rolbypassrls = false
      AND rolcreaterole = false
  ) THEN
    RAISE EXCEPTION 'discovery_writer must be a non-superuser login role without replication or bypassrls';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'discovery_reader' AND rolsuper = false AND rolcanlogin = true
  ) THEN
    RAISE EXCEPTION 'commit fence production migration requires discovery_reader';
  END IF;
  IF pg_has_role('discovery_writer', 'discovery_migrator', 'MEMBER')
     OR pg_has_role('discovery_reader', 'discovery_migrator', 'MEMBER') THEN
    RAISE EXCEPTION 'discovery_writer and discovery_reader must not be members of discovery_migrator';
  END IF;
  IF has_schema_privilege('discovery_writer', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'discovery_writer must not have CREATE on schema public';
  END IF;

  FOREACH target IN ARRAY required LOOP
    IF to_regclass(format('public.%I', target)) IS NULL THEN
      RAISE EXCEPTION 'required authoritative table % is absent', target;
    END IF;
    present := present || target;
  END LOOP;
  FOREACH target IN ARRAY later LOOP
    IF to_regclass(format('public.%I', target)) IS NOT NULL THEN
      present := present || target;
    END IF;
  END LOOP;
  FOREACH target IN ARRAY retained LOOP
    IF to_regclass(format('public.%I', target)) IS NULL THEN
      RAISE EXCEPTION 'required retained table % is absent', target;
    END IF;
  END LOOP;

  reviewed := required || later || retained;
  SELECT c.relname
    INTO unknown_table
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind IN ('r', 'p')
     AND NOT (c.relname = ANY (reviewed))
   ORDER BY c.relname
   LIMIT 1;
  IF unknown_table IS NOT NULL THEN
    RAISE EXCEPTION 'unreviewed public table % is present', unknown_table;
  END IF;

  FOREACH target IN ARRAY retained LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO discovery_migrator', target);
    EXECUTE format(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON TABLE public.%I FROM discovery_writer, PUBLIC',
      target
    );
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO discovery_writer', target);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO discovery_reader', target);
    EXECUTE format(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON TABLE public.%I FROM discovery_reader',
      target
    );
    IF NOT has_table_privilege('discovery_writer', format('public.%I', target), 'SELECT')
       OR has_table_privilege('discovery_writer', format('public.%I', target), 'INSERT')
       OR has_table_privilege('discovery_writer', format('public.%I', target), 'UPDATE')
       OR has_table_privilege('discovery_writer', format('public.%I', target), 'DELETE')
       OR has_table_privilege('discovery_writer', format('public.%I', target), 'TRUNCATE')
       OR has_table_privilege('discovery_writer', format('public.%I', target), 'TRIGGER') THEN
      RAISE EXCEPTION 'discovery_writer retained privileges must be SELECT only on %', target;
    END IF;
    IF EXISTS (
      SELECT 1
      FROM pg_trigger
      WHERE tgrelid = format('public.%I', target)::regclass
        AND NOT tgisinternal
    ) THEN
      RAISE EXCEPTION 'retained table % must not carry a noninternal trigger', target;
    END IF;
    IF pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = format('public.%I', target)::regclass))
       IS DISTINCT FROM 'discovery_migrator' THEN
      RAISE EXCEPTION '% must be owned by discovery_migrator', target;
    END IF;
  END LOOP;

  CREATE OR REPLACE FUNCTION public.dexomo_discovery_commit_fence()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
  AS $fn$
  BEGIN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_locks
      WHERE locktype = 'advisory'
        AND classid = 4663
        AND objid = 910001
        AND objsubid = 2
        AND pid = pg_catalog.pg_backend_pid()
        AND granted
    ) THEN
      RAISE EXCEPTION 'discovery writer commit refused: backend % does not hold advisory lock (4663, 910001)', pg_catalog.pg_backend_pid()
        USING ERRCODE = '42501';
    END IF;
    RETURN NULL;
  END
  $fn$;

  REVOKE ALL ON FUNCTION public.dexomo_discovery_commit_fence() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.dexomo_discovery_commit_fence() TO discovery_writer;

  FOREACH target IN ARRAY present LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO discovery_migrator', target);
    EXECUTE format('DROP TRIGGER IF EXISTS dexomo_discovery_commit_fence ON public.%I', target);
    EXECUTE format(
      'CREATE CONSTRAINT TRIGGER dexomo_discovery_commit_fence
       AFTER INSERT OR UPDATE OR DELETE ON public.%I
       DEFERRABLE INITIALLY DEFERRED
       FOR EACH ROW
       EXECUTE FUNCTION public.dexomo_discovery_commit_fence()',
      target
    );
    IF target = 'discovery_writer_fence' THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO discovery_writer', target);
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO discovery_writer', target);
    END IF;
    EXECUTE format('REVOKE TRIGGER, TRUNCATE, REFERENCES ON TABLE public.%I FROM discovery_writer', target);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO discovery_reader', target);
    EXECUTE format(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON TABLE public.%I FROM discovery_reader',
      target
    );
    IF pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = format('public.%I', target)::regclass))
       IS DISTINCT FROM 'discovery_migrator' THEN
      RAISE EXCEPTION '% must be owned by discovery_migrator', target;
    END IF;
    IF has_table_privilege('discovery_writer', format('public.%I', target), 'TRIGGER') THEN
      RAISE EXCEPTION 'discovery_writer must not hold TRIGGER on %', target;
    END IF;
    IF NOT has_table_privilege('discovery_writer', format('public.%I', target), 'INSERT')
       OR NOT has_table_privilege('discovery_writer', format('public.%I', target), 'UPDATE') THEN
      RAISE EXCEPTION 'discovery_writer lost INSERT or UPDATE on %', target;
    END IF;
    IF target <> 'discovery_writer_fence'
       AND NOT has_table_privilege('discovery_writer', format('public.%I', target), 'DELETE') THEN
      RAISE EXCEPTION 'discovery_writer lost DELETE on %', target;
    END IF;
    IF target = 'discovery_writer_fence'
       AND has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'DELETE') THEN
      RAISE EXCEPTION 'discovery_writer must not hold DELETE on discovery_writer_fence';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_trigger
      WHERE tgname = 'dexomo_discovery_commit_fence'
        AND tgrelid = format('public.%I', target)::regclass
        AND NOT tgisinternal
        AND tgdeferrable
        AND tginitdeferred
    ) THEN
      RAISE EXCEPTION 'deferred commit trigger is missing on %', target;
    END IF;
  END LOOP;

  IF pg_get_userbyid((SELECT proowner FROM pg_proc WHERE proname = 'dexomo_discovery_commit_fence'))
     IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'commit fence function must be owned by discovery_migrator';
  END IF;
END
$dexomo_commit_fence_production$;

COMMIT;
