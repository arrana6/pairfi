-- discovery_canonical_timestamp_v1 verification. Read-only.
-- Run after discovery-canonical-timestamp-v1.sql commits.
-- Does not add a column, backfill a timestamp, or change a row.

SELECT current_database() AS database_name,
       current_setting('server_version_num') AS server_version_num,
       current_user AS verified_as;

SELECT column_name, udt_name, is_nullable, column_default, datetime_precision
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'CanonicalBlock'
  AND column_name = 'blockTimestamp';

SELECT array_agg(attribute.attname ORDER BY key.ord) AS primary_key
FROM pg_constraint AS constraint_row
JOIN LATERAL unnest(constraint_row.conkey) WITH ORDINALITY AS key(attnum, ord) ON true
JOIN pg_attribute AS attribute
  ON attribute.attrelid = constraint_row.conrelid
 AND attribute.attnum = key.attnum
WHERE constraint_row.conrelid = 'public."CanonicalBlock"'::regclass
  AND constraint_row.contype = 'p';

SELECT count(*) AS hash_indexes
FROM pg_index AS index_row
WHERE index_row.indrelid = 'public."CanonicalBlock"'::regclass
  AND index_row.indisprimary = false
  AND (
    SELECT array_agg(attribute.attname ORDER BY key.ord)
    FROM unnest(index_row.indkey) WITH ORDINALITY AS key(attnum, ord)
    JOIN pg_attribute AS attribute
      ON attribute.attrelid = index_row.indrelid
     AND attribute.attnum = key.attnum
  ) = ARRAY['projector', 'chainId', 'hash']::name[];

SELECT count(*) AS canonical_rows,
       count(*) FILTER (WHERE "blockTimestamp" IS NOT NULL) AS stamped_rows
FROM public."CanonicalBlock";

SELECT count(*) AS coverage_rows FROM public."DiscoveryCoverageSpan";

SELECT id, "venueId", "lastBlock"::text AS last_block
FROM public."DiscoveryIndexerState"
WHERE "chainId" = 4663 AND "venueId" IN ('uniswap-v2', 'uniswap-v4')
ORDER BY id;

SELECT chain_id, role, epoch, owner_pid
FROM public.discovery_writer_fence
WHERE chain_id = 4663 AND role = 'discovery-4663';
