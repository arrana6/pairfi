-- discovery_writer_fence_v1
-- NOT APPLIED. Do not run against pairfi_discovery until a separate approval.
-- Offline proof database: dexomo_writer_lock_test. Refuse postgres and the restore-check copy.
-- One transaction. Reapply does not reset epoch and does not rewrite "DiscoveryCoverageSpan".
-- The coverage table must already exist. This file does not CREATE, ALTER, DROP, or GRANT it.
-- Before this file: SELECT set_config('dexomo.fence_migration_target', '<exact database name>', false);
-- The session application_name must already be dexomo-fence-migration.
-- Run as discovery_migrator, a non-superuser with CREATE on schema public.

BEGIN;

SET LOCAL search_path = pg_catalog, public, information_schema;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_fence_v1$
DECLARE
  coverage_count bigint;
  coverage_hash text;
  coverage_owner oid;
  coverage_node oid;
  coverage_acl text;
  coverage_count_after bigint;
  coverage_hash_after text;
  fence_comment text;
  fence_shape_mismatch boolean;
  coverage_shape_mismatch boolean;
  catalog_name text;
  direct_coverage_privileges integer;
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'writer fence migration requires PostgreSQL 16';
  END IF;
  IF current_setting('application_name') IS DISTINCT FROM 'dexomo-fence-migration' THEN
    RAISE EXCEPTION 'writer fence migration requires application_name dexomo-fence-migration';
  END IF;
  IF current_setting('dexomo.fence_migration_target', true) IS DISTINCT FROM current_database() THEN
    RAISE EXCEPTION 'writer fence migration target does not match current_database()';
  END IF;
  IF current_database() NOT IN ('pairfi_discovery', 'dexomo_writer_lock_test')
     OR current_database() IN (
       'postgres', 'template0', 'template1', 'pairfi_agents', 'pairfi_native_46630',
       'pairfi_discovery_old_20261130_105032z', 'pairfi_discovery_restore_check'
     ) THEN
    RAISE EXCEPTION 'writer fence migration refuses this database';
  END IF;
  IF current_user IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'writer fence migration must run as discovery_migrator';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    RAISE EXCEPTION 'writer fence migration refuses a superuser';
  END IF;
  IF NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'discovery_migrator needs CREATE on schema public';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'discovery_writer' AND rolsuper = false AND rolcanlogin = true
  ) THEN
    RAISE EXCEPTION 'discovery_writer must be a non-superuser login role';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'discovery_reader' AND rolsuper = false AND rolcanlogin = true
  ) THEN
    RAISE EXCEPTION 'discovery_reader must be a non-superuser login role';
  END IF;
  IF pg_has_role('discovery_writer', 'discovery_migrator', 'MEMBER') THEN
    RAISE EXCEPTION 'discovery_writer must not be a member of discovery_migrator';
  END IF;
  IF has_schema_privilege('discovery_writer', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'discovery_writer must not have CREATE on schema public';
  END IF;

  IF to_regclass('public."DiscoveryCoverageSpan"') IS NULL THEN
    RAISE EXCEPTION 'DiscoveryCoverageSpan is absent; refusing to create it';
  END IF;
  IF (
    SELECT pg_get_userbyid(c.relowner)
    FROM pg_class c
    WHERE c.oid = 'public."DiscoveryCoverageSpan"'::regclass
  ) IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'DiscoveryCoverageSpan must be owned by discovery_migrator';
  END IF;

  WITH expected(ord, name, udt, nullable, def) AS (
    VALUES
      (1, 'chainId', 'int4', false, NULL::text),
      (2, 'venueId', 'text', false, NULL::text),
      (3, 'fromBlock', 'int8', false, NULL::text),
      (4, 'toBlock', 'int8', false, NULL::text),
      (5, 'fromTime', 'timestamp', true, NULL::text),
      (6, 'toTime', 'timestamp', true, NULL::text),
      (7, 'status', 'text', false, NULL::text),
      (8, 'swaps', 'int4', false, '0'),
      (9, 'gapFree', 'bool', false, 'false'),
      (10, 'reason', 'text', true, NULL::text),
      (11, 'checkedAt', 'timestamp', false, 'CURRENT_TIMESTAMP')
  ),
  actual AS (
    SELECT ordinal_position::integer, column_name, udt_name, is_nullable = 'YES', column_default
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'DiscoveryCoverageSpan'
  )
  SELECT EXISTS (SELECT * FROM expected EXCEPT SELECT * FROM actual)
      OR EXISTS (SELECT * FROM actual EXCEPT SELECT * FROM expected)
    INTO coverage_shape_mismatch;
  IF coverage_shape_mismatch THEN
    RAISE EXCEPTION 'DiscoveryCoverageSpan definition is incompatible';
  END IF;
  IF (
    SELECT pg_get_constraintdef(oid)
    FROM pg_constraint
    WHERE conrelid = 'public."DiscoveryCoverageSpan"'::regclass AND contype = 'p'
  ) IS DISTINCT FROM 'PRIMARY KEY ("chainId", "venueId", "fromBlock")' THEN
    RAISE EXCEPTION 'DiscoveryCoverageSpan primary key is incompatible';
  END IF;

  IF NOT (
    has_table_privilege('discovery_writer', 'public."DiscoveryCoverageSpan"', 'SELECT')
    AND has_table_privilege('discovery_writer', 'public."DiscoveryCoverageSpan"', 'INSERT')
    AND has_table_privilege('discovery_writer', 'public."DiscoveryCoverageSpan"', 'UPDATE')
    AND has_table_privilege('discovery_writer', 'public."DiscoveryCoverageSpan"', 'DELETE')
  ) THEN
    RAISE EXCEPTION 'discovery_writer coverage privileges are incomplete';
  END IF;
  SELECT count(DISTINCT privilege_type)::integer
    INTO direct_coverage_privileges
  FROM aclexplode((
    SELECT c.relacl FROM pg_class c WHERE c.oid = 'public."DiscoveryCoverageSpan"'::regclass
  )) AS acl
  JOIN pg_roles grantee_role ON grantee_role.oid = acl.grantee
  WHERE grantee_role.rolname = 'discovery_writer'
    AND acl.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE');
  IF direct_coverage_privileges IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION 'discovery_writer coverage privileges are incomplete';
  END IF;

  FOR catalog_name IN
    SELECT names.name
    FROM (VALUES ('DiscoveredAsset'), ('DiscoveredMarket'), ('DiscoveredSwap'), ('DiscoveryCoverageSpan')) AS names(name)
  LOOP
    IF to_regclass(format('public.%I', catalog_name)) IS NOT NULL THEN
      IF has_table_privilege('discovery_reader', format('public.%I', catalog_name), 'INSERT')
         OR has_table_privilege('discovery_reader', format('public.%I', catalog_name), 'UPDATE')
         OR has_table_privilege('discovery_reader', format('public.%I', catalog_name), 'DELETE')
         OR has_table_privilege('discovery_reader', format('public.%I', catalog_name), 'TRUNCATE') THEN
        RAISE EXCEPTION 'discovery_reader can write %', catalog_name;
      END IF;
    END IF;
  END LOOP;

  SELECT c.relowner, c.relfilenode, c.relacl::text
    INTO STRICT coverage_owner, coverage_node, coverage_acl
  FROM pg_class c
  WHERE c.oid = 'public."DiscoveryCoverageSpan"'::regclass;
  SELECT count(*)::bigint,
         md5(coalesce(string_agg(md5((coverage)::text), '' ORDER BY coverage."chainId", coverage."venueId", coverage."fromBlock"), ''))
    INTO STRICT coverage_count, coverage_hash
  FROM public."DiscoveryCoverageSpan" AS coverage;

  IF to_regclass('public.discovery_writer_fence') IS NOT NULL THEN
    fence_comment := obj_description('public.discovery_writer_fence'::regclass, 'pg_class');
    IF fence_comment IS NOT NULL AND fence_comment IS DISTINCT FROM 'discovery_writer_fence_v1' THEN
      RAISE EXCEPTION 'discovery_writer_fence version is incompatible';
    END IF;
    IF (
      SELECT pg_get_userbyid(c.relowner)
      FROM pg_class c
      WHERE c.oid = 'public.discovery_writer_fence'::regclass
    ) IS DISTINCT FROM 'discovery_migrator' THEN
      RAISE EXCEPTION 'discovery_writer_fence must be owned by discovery_migrator';
    END IF;
  END IF;

  IF to_regclass('public.discovery_writer_fence') IS NULL THEN
    CREATE TABLE public.discovery_writer_fence (
      chain_id integer NOT NULL,
      role text NOT NULL,
      epoch bigint NOT NULL,
      owner_pid integer NOT NULL,
      claimed_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (chain_id, role)
    );
  END IF;

  WITH expected(ord, name, udt, nullable, def) AS (
    VALUES
      (1, 'chain_id', 'int4', false, NULL::text),
      (2, 'role', 'text', false, NULL::text),
      (3, 'epoch', 'int8', false, NULL::text),
      (4, 'owner_pid', 'int4', false, NULL::text),
      (5, 'claimed_at', 'timestamptz', false, 'now()')
  ),
  actual AS (
    SELECT ordinal_position::integer, column_name, udt_name, is_nullable = 'YES', column_default
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'discovery_writer_fence'
  )
  SELECT EXISTS (SELECT * FROM expected EXCEPT SELECT * FROM actual)
      OR EXISTS (SELECT * FROM actual EXCEPT SELECT * FROM expected)
    INTO fence_shape_mismatch;
  IF fence_shape_mismatch THEN
    RAISE EXCEPTION 'discovery_writer_fence definition is incompatible';
  END IF;
  IF (
    SELECT pg_get_constraintdef(oid)
    FROM pg_constraint
    WHERE conrelid = 'public.discovery_writer_fence'::regclass AND contype = 'p'
  ) IS DISTINCT FROM 'PRIMARY KEY (chain_id, role)' THEN
    RAISE EXCEPTION 'discovery_writer_fence primary key is incompatible';
  END IF;

  INSERT INTO public.discovery_writer_fence (chain_id, role, epoch, owner_pid)
  VALUES (4663, 'discovery-4663', 0, 0)
  ON CONFLICT (chain_id, role) DO NOTHING;

  IF (
    SELECT count(*) FROM public.discovery_writer_fence
    WHERE chain_id = 4663 AND role = 'discovery-4663'
  ) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'discovery_writer_fence seed row is missing';
  END IF;

  REVOKE ALL ON TABLE public.discovery_writer_fence FROM PUBLIC;
  REVOKE ALL ON TABLE public.discovery_writer_fence FROM discovery_reader;
  REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.discovery_writer_fence FROM discovery_writer;
  GRANT SELECT, INSERT, UPDATE ON TABLE public.discovery_writer_fence TO discovery_writer;

  IF NOT (
    has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'SELECT')
    AND has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'INSERT')
    AND has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'UPDATE')
    AND NOT has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'DELETE')
    AND NOT has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'TRUNCATE')
    AND NOT has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'REFERENCES')
    AND NOT has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'TRIGGER')
  ) THEN
    RAISE EXCEPTION 'discovery_writer fence privileges are not minimal';
  END IF;
  IF has_table_privilege('discovery_reader', 'public.discovery_writer_fence', 'SELECT')
     OR has_table_privilege('discovery_reader', 'public.discovery_writer_fence', 'INSERT')
     OR has_table_privilege('discovery_reader', 'public.discovery_writer_fence', 'UPDATE')
     OR has_table_privilege('discovery_reader', 'public.discovery_writer_fence', 'DELETE') THEN
    RAISE EXCEPTION 'discovery_reader must not access discovery_writer_fence';
  END IF;

  COMMENT ON TABLE public.discovery_writer_fence IS 'discovery_writer_fence_v1';
  IF obj_description('public.discovery_writer_fence'::regclass, 'pg_class') IS DISTINCT FROM 'discovery_writer_fence_v1' THEN
    RAISE EXCEPTION 'discovery_writer_fence version comment was not recorded';
  END IF;

  SELECT c.relowner IS DISTINCT FROM coverage_owner
      OR c.relfilenode IS DISTINCT FROM coverage_node
      OR c.relacl::text IS DISTINCT FROM coverage_acl
    INTO STRICT coverage_shape_mismatch
  FROM pg_class c
  WHERE c.oid = 'public."DiscoveryCoverageSpan"'::regclass;
  IF coverage_shape_mismatch THEN
    RAISE EXCEPTION 'DiscoveryCoverageSpan storage or privileges changed';
  END IF;
  SELECT count(*)::bigint,
         md5(coalesce(string_agg(md5((coverage)::text), '' ORDER BY coverage."chainId", coverage."venueId", coverage."fromBlock"), ''))
    INTO STRICT coverage_count_after, coverage_hash_after
  FROM public."DiscoveryCoverageSpan" AS coverage;
  IF coverage_count_after IS DISTINCT FROM coverage_count
     OR coverage_hash_after IS DISTINCT FROM coverage_hash THEN
    RAISE EXCEPTION 'DiscoveryCoverageSpan rows changed';
  END IF;

  RAISE NOTICE 'discovery_writer_fence_v1 coverage_rows=% coverage_hash=%', coverage_count, coverage_hash;
END;
$dexomo_fence_v1$;

COMMIT;
