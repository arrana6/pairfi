-- discovery_writer_fence_v1 rollback
-- Not part of apply. Run only after a separate rollback approval, with writers still frozen.
-- Drops discovery_writer_fence only when no writer lock session is connected, advisory lock (4663, 910001)
-- is absent, no other session holds the table, and every fence row is still epoch 0 with owner_pid 0.
-- An advanced epoch aborts this transaction. The DROP does not run, and the epoch stays.
-- Does not drop, rewrite, or revoke privileges on "DiscoveryCoverageSpan".
-- Before this file: SELECT set_config('dexomo.fence_migration_target', '<exact database name>', false);
-- The session application_name must already be dexomo-fence-rollback.
-- Run as discovery_migrator.

BEGIN;

SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5s';

DO $dexomo_fence_v1_rollback$
DECLARE
  coverage_before bigint;
  coverage_node oid;
BEGIN
  IF current_setting('application_name') IS DISTINCT FROM 'dexomo-fence-rollback' THEN
    RAISE EXCEPTION 'writer fence rollback requires application_name dexomo-fence-rollback';
  END IF;
  IF current_setting('dexomo.fence_migration_target', true) IS DISTINCT FROM current_database() THEN
    RAISE EXCEPTION 'writer fence rollback target does not match current_database()';
  END IF;
  IF current_database() NOT IN ('pairfi_discovery', 'dexomo_writer_lock_test') THEN
    RAISE EXCEPTION 'writer fence rollback refuses this database';
  END IF;
  IF current_user IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'writer fence rollback must run as discovery_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    RAISE EXCEPTION 'writer fence rollback refuses a superuser';
  END IF;
  IF to_regclass('public."DiscoveryCoverageSpan"') IS NULL THEN
    RAISE EXCEPTION 'refusing rollback because DiscoveryCoverageSpan is absent';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_locks
    WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND granted
  ) THEN
    RAISE EXCEPTION 'refusing rollback while advisory lock (4663, 910001) is held';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_stat_activity
    WHERE datname = current_database()
      AND application_name = 'dexomo-discovery-writer-lock'
      AND pid IS DISTINCT FROM pg_backend_pid()
  ) THEN
    RAISE EXCEPTION 'refusing rollback while a writer lock session is connected';
  END IF;
  IF to_regclass('public.discovery_writer_fence') IS NOT NULL THEN
    BEGIN
      LOCK TABLE public.discovery_writer_fence IN ACCESS EXCLUSIVE MODE NOWAIT;
    EXCEPTION
      WHEN lock_not_available THEN
        RAISE EXCEPTION 'refusing rollback while another session locks discovery_writer_fence';
    END;
    IF EXISTS (
      SELECT 1 FROM public.discovery_writer_fence
      WHERE epoch IS DISTINCT FROM 0 OR owner_pid IS DISTINCT FROM 0
    ) THEN
      RAISE EXCEPTION 'refusing rollback because the fence epoch has advanced';
    END IF;
  END IF;
  SELECT count(*)::bigint INTO STRICT coverage_before FROM public."DiscoveryCoverageSpan";
  SELECT c.relfilenode INTO STRICT coverage_node
  FROM pg_class c
  WHERE c.oid = 'public."DiscoveryCoverageSpan"'::regclass;
  PERFORM set_config('dexomo.coverage_rows_before_rollback', coverage_before::text, true);
  PERFORM set_config('dexomo.coverage_filenode_before_rollback', coverage_node::text, true);
END;
$dexomo_fence_v1_rollback$;

DROP TABLE IF EXISTS public.discovery_writer_fence;

DO $dexomo_fence_v1_rollback_check$
BEGIN
  IF to_regclass('public."DiscoveryCoverageSpan"') IS NULL THEN
    RAISE EXCEPTION 'DiscoveryCoverageSpan disappeared during rollback';
  END IF;
  IF (SELECT count(*)::text FROM public."DiscoveryCoverageSpan")
       IS DISTINCT FROM current_setting('dexomo.coverage_rows_before_rollback', true) THEN
    RAISE EXCEPTION 'DiscoveryCoverageSpan row count changed during rollback';
  END IF;
  IF (
    SELECT c.relfilenode::text
    FROM pg_class c
    WHERE c.oid = 'public."DiscoveryCoverageSpan"'::regclass
  ) IS DISTINCT FROM current_setting('dexomo.coverage_filenode_before_rollback', true) THEN
    RAISE EXCEPTION 'DiscoveryCoverageSpan storage changed during rollback';
  END IF;
  IF to_regclass('public.discovery_writer_fence') IS NOT NULL THEN
    RAISE EXCEPTION 'discovery_writer_fence still exists after rollback';
  END IF;
END;
$dexomo_fence_v1_rollback_check$;

COMMIT;
