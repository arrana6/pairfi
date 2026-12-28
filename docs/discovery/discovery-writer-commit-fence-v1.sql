-- discovery_writer_commit_fence_v1
-- Disposable proof only. Not a production migration.
-- Production execution is docs/discovery/discovery-writer-commit-fence-v1-production.sql.
-- That file is not loaded or executed here. WRITER_COMMIT_FENCE_MIGRATION_APPLIED stays false.
--
-- This proof refuses every database whose name contains pairfi, the database
-- named postgres, any name that does not start with dexomo_, and port 5432.
-- A disposable test must set dexomo.commit_fence_confirm to apply-commit-fence
-- for the session first.
--
-- Required tables are the ones this proof creates. A missing required table
-- aborts the script. Named optional tables are attached when present and are
-- not created here. No other table is attached.
--
-- The trigger runs at COMMIT. It rejects the transaction unless this backend
-- holds advisory lock (4663, 910001). Disconnect before COMMIT aborts the
-- backend, so the trigger never gets a successful commit.
-- The table owner can disable the trigger. This proof transfers ownership
-- only when discovery_migrator already exists. It does not create roles.

DO $$
DECLARE
  target text;
  required text[] := ARRAY[
    'DiscoveryIndexerState',
    'DiscoveryMetricCursor',
    'CanonicalBlock',
    'HistoricalV2Event',
    'HistoricalV2MetricBucket',
    'HistoricalV2LiquidityEvent',
    'HistoricalV4LiquidityEvent',
    'DiscoveredSwap',
    'ContractDiscoveryCursor'
  ];
  optional text[] := ARRAY[
    'DiscoveredMarket',
    'DiscoveredAsset',
    'DiscoveredCandle',
    'DiscoveryMetricBucket',
    'LiquiditySnapshot',
    'MarketVenue',
    'DiscoveredContract',
    'ContractDiscoveryHeader',
    'discovery_writer_fence',
    'DiscoveryCoverageSpan'
  ];
BEGIN
  IF current_setting('dexomo.commit_fence_confirm', true) IS DISTINCT FROM 'apply-commit-fence' THEN
    RAISE EXCEPTION 'commit fence migration is not confirmed';
  END IF;
  IF current_database() ~* 'pairfi' OR current_database() = 'postgres' THEN
    RAISE EXCEPTION 'commit fence migration refuses %', current_database();
  END IF;
  IF current_database() !~ '^dexomo_' THEN
    RAISE EXCEPTION 'commit fence migration refuses %', current_database();
  END IF;
  IF inet_server_port() = 5432 THEN
    RAISE EXCEPTION 'commit fence migration refuses port 5432';
  END IF;
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'commit fence migration requires PostgreSQL 16';
  END IF;

  CREATE OR REPLACE FUNCTION public.dexomo_discovery_commit_fence()
  RETURNS trigger
  LANGUAGE plpgsql
  AS $fn$
  BEGIN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_locks
      WHERE locktype = 'advisory'
        AND classid = 4663
        AND objid = 910001
        AND objsubid = 2
        AND pid = pg_backend_pid()
        AND granted
    ) THEN
      RAISE EXCEPTION 'discovery writer commit refused: backend % does not hold advisory lock (4663, 910001)', pg_backend_pid()
        USING ERRCODE = '42501';
    END IF;
    RETURN NULL;
  END
  $fn$;

  FOREACH target IN ARRAY required LOOP
    IF to_regclass(format('public.%I', target)) IS NULL THEN
      RAISE EXCEPTION 'required commit-fence table % is absent', target;
    END IF;
  END LOOP;

  FOREACH target IN ARRAY required || optional LOOP
    IF to_regclass(format('public.%I', target)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS dexomo_discovery_commit_fence ON public.%I', target);
    EXECUTE format(
      'CREATE CONSTRAINT TRIGGER dexomo_discovery_commit_fence
       AFTER INSERT OR UPDATE OR DELETE ON public.%I
       DEFERRABLE INITIALLY DEFERRED
       FOR EACH ROW
       EXECUTE FUNCTION public.dexomo_discovery_commit_fence()',
      target
    );
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'discovery_migrator') THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO discovery_migrator', target);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'discovery_writer') THEN
        EXECUTE format('REVOKE TRIGGER ON TABLE public.%I FROM discovery_writer', target);
      END IF;
    END IF;
  END LOOP;
END $$;
