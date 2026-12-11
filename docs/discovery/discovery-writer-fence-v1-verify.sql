-- discovery_writer_fence_v1 verification. Read-only. Do not run the migration from this file.
-- Expect fence_version discovery_writer_fence_v1, one seed row, and coverage_rows unchanged
-- from the freeze-time count. On the December 10, 2026 baseline that count is 1945.

SELECT current_database() AS database_name,
       current_setting('server_version_num') AS server_version_num,
       current_user AS verified_as;

SELECT to_regclass('public.discovery_writer_fence') IS NOT NULL AS fence_present,
       obj_description('public.discovery_writer_fence'::regclass, 'pg_class') AS fence_version,
       pg_get_userbyid(c.relowner) AS fence_owner
FROM pg_class c
WHERE c.oid = 'public.discovery_writer_fence'::regclass;

SELECT chain_id, role, epoch, owner_pid
FROM public.discovery_writer_fence
WHERE chain_id = 4663 AND role = 'discovery-4663';

SELECT pg_get_userbyid(c.relowner) AS coverage_owner,
       c.relfilenode AS coverage_filenode,
       (SELECT count(*) FROM public."DiscoveryCoverageSpan") AS coverage_rows
FROM pg_class c
WHERE c.oid = 'public."DiscoveryCoverageSpan"'::regclass;

SELECT column_name, udt_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'DiscoveryCoverageSpan'
ORDER BY ordinal_position;

SELECT has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'SELECT') AS writer_select,
       has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'INSERT') AS writer_insert,
       has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'UPDATE') AS writer_update,
       has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'DELETE') AS writer_delete,
       has_table_privilege('discovery_writer', 'public.discovery_writer_fence', 'TRUNCATE') AS writer_truncate,
       has_table_privilege('discovery_reader', 'public.discovery_writer_fence', 'SELECT') AS reader_select,
       has_table_privilege('discovery_reader', 'public.discovery_writer_fence', 'INSERT') AS reader_insert,
       has_table_privilege('discovery_writer', 'public."DiscoveryCoverageSpan"', 'SELECT') AS coverage_select,
       has_table_privilege('discovery_writer', 'public."DiscoveryCoverageSpan"', 'INSERT') AS coverage_insert,
       has_table_privilege('discovery_writer', 'public."DiscoveryCoverageSpan"', 'UPDATE') AS coverage_update,
       has_table_privilege('discovery_writer', 'public."DiscoveryCoverageSpan"', 'DELETE') AS coverage_delete,
       has_table_privilege('discovery_reader', 'public."DiscoveryCoverageSpan"', 'INSERT') AS reader_coverage_insert;

SELECT count(*) AS advisory_writer_locks
FROM pg_locks
WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND granted;

SELECT count(*) AS writer_lock_sessions
FROM pg_stat_activity
WHERE application_name = 'dexomo-discovery-writer-lock';
