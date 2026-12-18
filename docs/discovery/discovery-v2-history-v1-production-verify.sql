-- Read-only check for discovery_v2_history_v1_production.
-- NOT a migration. Raises if the session is not the intended database or the
-- table shape is missing. Does not insert, update, or drop.
--
-- Session, before this file, as discovery_migrator:
--   SELECT set_config('application_name', 'dexomo-v2-history-verify', false);
--   SELECT set_config('dexomo.v2_history_target', '<exact database name>', false);

BEGIN;

SET TRANSACTION READ ONLY;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_v2_history_verify$
DECLARE
  missing text;
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'v2 history verify requires PostgreSQL 16';
  END IF;
  IF current_setting('application_name') IS DISTINCT FROM 'dexomo-v2-history-verify' THEN
    RAISE EXCEPTION 'v2 history verify requires application_name dexomo-v2-history-verify';
  END IF;
  IF current_setting('dexomo.v2_history_target', true) IS DISTINCT FROM current_database() THEN
    RAISE EXCEPTION 'v2 history verify target does not match current_database()';
  END IF;
  IF current_database() IN ('postgres', 'template0', 'template1') THEN
    RAISE EXCEPTION 'v2 history verify refuses database %', current_database();
  END IF;
  IF current_user IS DISTINCT FROM 'discovery_migrator' THEN
    RAISE EXCEPTION 'v2 history verify must run as discovery_migrator';
  END IF;
  IF to_regclass('public."HistoricalV2Event"') IS NULL THEN
    RAISE EXCEPTION 'HistoricalV2Event is absent';
  END IF;
  SELECT string_agg(required.name, ', ')
    INTO missing
  FROM (VALUES
    ('id'), ('chainId'), ('venueId'), ('poolAddress'), ('kind'), ('blockNumber'),
    ('blockHash'), ('txHash'), ('logIndex'), ('timestamp'), ('sender'), ('recipient'),
    ('amount0In'), ('amount1In'), ('amount0Out'), ('amount1Out'), ('reserve0'), ('reserve1')
  ) AS required(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'HistoricalV2Event' AND column_name = required.name
  );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'HistoricalV2Event is missing columns: %', missing;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public."HistoricalV2Event"'::regclass AND contype = 'p'
  ) THEN
    RAISE EXCEPTION 'HistoricalV2Event has no primary key';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public."HistoricalV2Event"'::regclass AND conname = 'HistoricalV2Event_chain_tx_log'
  ) THEN
    RAISE EXCEPTION 'HistoricalV2Event is missing the chain, transaction, and log identity';
  END IF;
  SELECT string_agg(required.name, ', ')
    INTO missing
  FROM (VALUES
    ('HistoricalV2Event_chain_4663'), ('HistoricalV2Event_venue'), ('HistoricalV2Event_kind'),
    ('HistoricalV2Event_pool'), ('HistoricalV2Event_hash'), ('HistoricalV2Event_tx'),
    ('HistoricalV2Event_payload')
  ) AS required(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public."HistoricalV2Event"'::regclass AND conname = required.name
  );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'HistoricalV2Event is missing constraints: %', missing;
  END IF;
  IF to_regclass('public."HistoricalV2Event_pool_range_idx"') IS NULL
     OR to_regclass('public."HistoricalV2Event_block_range_idx"') IS NULL THEN
    RAISE EXCEPTION 'HistoricalV2Event is missing an index';
  END IF;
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
$dexomo_v2_history_verify$;

ROLLBACK;
