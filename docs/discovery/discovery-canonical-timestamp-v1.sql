-- discovery_canonical_timestamp_v1
-- NOT APPLIED. Additive nullable "blockTimestamp" on the existing CanonicalBlock table.
-- Does not create the table. Does not backfill. Does not update hashes, checkpoints,
-- swaps, coverage, or the writer fence.
--
-- Approved targets: pairfi_discovery, and the offline proof database
-- dexomo_block_timestamp_test. The proof database is refused on port 5432.
-- docs/discovery/discovery-canonical-block-v1.sql stays the disposable CREATE
-- and must not be used here.
--
-- Before this file:
--   SELECT set_config('application_name', 'dexomo-canonical-timestamp-migration', false);
--   SELECT set_config('dexomo.canonical_timestamp_target', '<exact database name>', false);
-- Run as discovery_migrator, a non-superuser that owns CanonicalBlock and has
-- CREATE on schema public. discovery_writer must not be a member of that role.
--
-- Failure handling:
-- Any RAISE aborts this transaction. A failed ADD COLUMN leaves the table as it was.
-- A committed column is nullable, has no default, and does not rewrite existing rows.
-- Do not DROP COLUMN as rollback. WAL archiving is off. Restore the pre-migration
-- backup if the committed definition is wrong. Reapply is safe when the column
-- already matches TIMESTAMP(3) NULL with no default; stored timestamps are left intact.

BEGIN;

SET LOCAL search_path = pg_catalog, public, information_schema;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $dexomo_canonical_timestamp_v1$
DECLARE
  canonical_rows bigint;
  canonical_hash text;
  coverage_rows bigint;
  checkpoint_rows bigint;
  swap_rows bigint;
  fence_epoch bigint;
  fence_owner integer;
  canonical_rows_after bigint;
  canonical_hash_after text;
  coverage_rows_after bigint;
  checkpoint_rows_after bigint;
  swap_rows_after bigint;
  fence_epoch_after bigint;
  fence_owner_after integer;
  stamped_before bigint;
  stamped_after bigint;
  column_udt text;
  column_nullable text;
  column_default text;
  column_precision integer;
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'canonical timestamp migration requires PostgreSQL 16';
  END IF;
  IF current_setting('application_name') IS DISTINCT FROM 'dexomo-canonical-timestamp-migration' THEN
    RAISE EXCEPTION 'canonical timestamp migration requires application_name dexomo-canonical-timestamp-migration';
  END IF;
  IF current_setting('dexomo.canonical_timestamp_target', true) IS DISTINCT FROM current_database() THEN
    RAISE EXCEPTION 'canonical timestamp migration target does not match current_database()';
  END IF;
  IF current_database() NOT IN ('pairfi_discovery', 'dexomo_block_timestamp_test') THEN
    RAISE EXCEPTION 'canonical timestamp migration refuses database %', current_database();
  END IF;
  IF current_database() = 'dexomo_block_timestamp_test' AND inet_server_port() = 5432 THEN
    RAISE EXCEPTION 'canonical timestamp proof refuses port 5432';
  END IF;
  IF current_user IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'canonical timestamp migration must run as discovery_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    RAISE EXCEPTION 'canonical timestamp migration refuses a superuser';
  END IF;
  IF NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'discovery_migrator needs CREATE on schema public';
  END IF;
  IF pg_has_role('discovery_writer', 'discovery_migrator', 'MEMBER') THEN
    RAISE EXCEPTION 'discovery_writer must not be a member of discovery_migrator';
  END IF;
  IF has_schema_privilege('discovery_writer', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'discovery_writer must not have CREATE on schema public';
  END IF;

  IF to_regclass('public."CanonicalBlock"') IS NULL THEN
    RAISE EXCEPTION 'CanonicalBlock is absent; refusing to create it';
  END IF;
  IF (
    SELECT pg_get_userbyid(c.relowner)
    FROM pg_class c
    WHERE c.oid = 'public."CanonicalBlock"'::regclass
  ) IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'CanonicalBlock must be owned by discovery_migrator';
  END IF;
  IF to_regclass('public.discovery_writer_fence') IS NULL
     OR obj_description('public.discovery_writer_fence'::regclass, 'pg_class') IS DISTINCT FROM 'discovery_writer_fence_v1' THEN
    RAISE EXCEPTION 'discovery_writer_fence_v1 must already be installed';
  END IF;
  IF to_regclass('public."DiscoveryCoverageSpan"') IS NULL
     OR to_regclass('public."DiscoveryIndexerState"') IS NULL
     OR to_regclass('public."DiscoveredSwap"') IS NULL THEN
    RAISE EXCEPTION 'canonical timestamp migration requires coverage, checkpoints, and swaps to already exist';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'CanonicalBlock'
      AND column_name NOT IN ('projector', 'chainId', 'number', 'hash', 'parentHash', 'blockTimestamp')
  ) THEN
    RAISE EXCEPTION 'CanonicalBlock has an unexpected column';
  END IF;

  IF EXISTS (
    WITH expected(name, udt, nullable) AS (
      VALUES
        ('projector', 'text', 'NO'),
        ('chainId', 'int4', 'NO'),
        ('number', 'int8', 'NO'),
        ('hash', 'text', 'NO'),
        ('parentHash', 'text', 'NO')
    ),
    identity_columns AS (
      SELECT column_name, udt_name, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'CanonicalBlock'
        AND column_name <> 'blockTimestamp'
    )
    SELECT 1
    FROM expected
    FULL JOIN identity_columns AS actual ON actual.column_name = expected.name
    WHERE expected.name IS NULL
       OR actual.column_name IS NULL
       OR actual.udt_name IS DISTINCT FROM expected.udt
       OR actual.is_nullable IS DISTINCT FROM expected.nullable
  ) THEN
    RAISE EXCEPTION 'CanonicalBlock identity columns are incompatible';
  END IF;

  IF (
    SELECT array_agg(attribute.attname ORDER BY key.ord)
    FROM pg_constraint AS constraint_row
    JOIN LATERAL unnest(constraint_row.conkey) WITH ORDINALITY AS key(attnum, ord) ON true
    JOIN pg_attribute AS attribute
      ON attribute.attrelid = constraint_row.conrelid
     AND attribute.attnum = key.attnum
    WHERE constraint_row.conrelid = 'public."CanonicalBlock"'::regclass
      AND constraint_row.contype = 'p'
  ) IS DISTINCT FROM ARRAY['projector', 'chainId', 'number']::name[] THEN
    RAISE EXCEPTION 'CanonicalBlock primary key is incompatible';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_index AS index_row
    WHERE index_row.indrelid = 'public."CanonicalBlock"'::regclass
      AND index_row.indisprimary = false
      AND (
        SELECT array_agg(attribute.attname ORDER BY key.ord)
        FROM unnest(index_row.indkey) WITH ORDINALITY AS key(attnum, ord)
        JOIN pg_attribute AS attribute
          ON attribute.attrelid = index_row.indrelid
         AND attribute.attnum = key.attnum
      ) = ARRAY['projector', 'chainId', 'hash']::name[]
  ) THEN
    RAISE EXCEPTION 'CanonicalBlock hash index is absent';
  END IF;

  SELECT column_row.udt_name, column_row.is_nullable, column_row.column_default, column_row.datetime_precision
    INTO column_udt, column_nullable, column_default, column_precision
  FROM information_schema.columns AS column_row
  WHERE column_row.table_schema = 'public'
    AND column_row.table_name = 'CanonicalBlock'
    AND column_row.column_name = 'blockTimestamp';
  IF FOUND THEN
    IF column_udt IS DISTINCT FROM 'timestamp'
       OR column_nullable IS DISTINCT FROM 'YES'
       OR column_default IS NOT NULL
       OR column_precision IS DISTINCT FROM 3 THEN
      RAISE EXCEPTION 'CanonicalBlock.blockTimestamp definition is incompatible';
    END IF;
    EXECUTE 'SELECT count(*) FROM public."CanonicalBlock" WHERE "blockTimestamp" IS NOT NULL' INTO stamped_before;
  ELSE
    stamped_before := 0;
  END IF;

  SELECT count(*)::bigint,
         md5(coalesce(string_agg(md5((block.projector, block."chainId", block.number, block.hash, block."parentHash")::text), '' ORDER BY block.projector, block."chainId", block.number), ''))
    INTO STRICT canonical_rows, canonical_hash
  FROM public."CanonicalBlock" AS block;
  SELECT count(*)::bigint INTO STRICT coverage_rows FROM public."DiscoveryCoverageSpan";
  SELECT count(*)::bigint INTO STRICT checkpoint_rows FROM public."DiscoveryIndexerState";
  SELECT count(*)::bigint INTO STRICT swap_rows FROM public."DiscoveredSwap";
  SELECT epoch, owner_pid
    INTO STRICT fence_epoch, fence_owner
  FROM public.discovery_writer_fence
  WHERE chain_id = 4663 AND role = 'discovery-4663';

  IF column_udt IS NULL THEN
    ALTER TABLE public."CanonicalBlock" ADD COLUMN "blockTimestamp" TIMESTAMP(3);
  END IF;

  SELECT column_row.udt_name, column_row.is_nullable, column_row.column_default, column_row.datetime_precision
    INTO column_udt, column_nullable, column_default, column_precision
  FROM information_schema.columns AS column_row
  WHERE column_row.table_schema = 'public'
    AND column_row.table_name = 'CanonicalBlock'
    AND column_row.column_name = 'blockTimestamp';
  IF column_udt IS DISTINCT FROM 'timestamp'
     OR column_nullable IS DISTINCT FROM 'YES'
     OR column_default IS NOT NULL
     OR column_precision IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'CanonicalBlock.blockTimestamp was not recorded as TIMESTAMP(3) NULL';
  END IF;

  EXECUTE 'SELECT count(*) FROM public."CanonicalBlock" WHERE "blockTimestamp" IS NOT NULL' INTO stamped_after;
  IF stamped_after IS DISTINCT FROM stamped_before THEN
    RAISE EXCEPTION 'canonical timestamp migration changed existing timestamps';
  END IF;

  SELECT count(*)::bigint,
         md5(coalesce(string_agg(md5((block.projector, block."chainId", block.number, block.hash, block."parentHash")::text), '' ORDER BY block.projector, block."chainId", block.number), ''))
    INTO STRICT canonical_rows_after, canonical_hash_after
  FROM public."CanonicalBlock" AS block;
  SELECT count(*)::bigint INTO STRICT coverage_rows_after FROM public."DiscoveryCoverageSpan";
  SELECT count(*)::bigint INTO STRICT checkpoint_rows_after FROM public."DiscoveryIndexerState";
  SELECT count(*)::bigint INTO STRICT swap_rows_after FROM public."DiscoveredSwap";
  SELECT epoch, owner_pid
    INTO STRICT fence_epoch_after, fence_owner_after
  FROM public.discovery_writer_fence
  WHERE chain_id = 4663 AND role = 'discovery-4663';

  IF canonical_rows_after IS DISTINCT FROM canonical_rows
     OR canonical_hash_after IS DISTINCT FROM canonical_hash
     OR coverage_rows_after IS DISTINCT FROM coverage_rows
     OR checkpoint_rows_after IS DISTINCT FROM checkpoint_rows
     OR swap_rows_after IS DISTINCT FROM swap_rows
     OR fence_epoch_after IS DISTINCT FROM fence_epoch
     OR fence_owner_after IS DISTINCT FROM fence_owner THEN
    RAISE EXCEPTION 'canonical timestamp migration changed existing rows';
  END IF;

  RAISE NOTICE 'discovery_canonical_timestamp_v1 canonical_rows=% coverage_rows=% checkpoint_rows=% swap_rows=% fence_epoch=%',
    canonical_rows, coverage_rows, checkpoint_rows, swap_rows, fence_epoch;
END;
$dexomo_canonical_timestamp_v1$;

COMMIT;
