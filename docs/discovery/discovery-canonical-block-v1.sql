-- discovery_canonical_block_v1
-- NOT APPLIED to pairfi_discovery, AWS, or port 5432.
-- Review artifact for a later approval. This increment executes it only on
-- disposable database dexomo_canonical_test.
--
-- Order relative to the writer fence:
-- 1. docs/discovery/discovery-writer-fence-v1.sql stays unchanged and is still
--    not applied to pairfi_discovery. WRITER_FENCING_MIGRATION_APPLIED stays false.
-- 2. This file adds CanonicalBlock. It does not alter the fence table, its
--    checksum, or DiscoveryCoverageSpan.
-- 3. The writer must not start until both artifacts are approved and applied.
--    DISCOVERY_HEAD_PUBLICATION_ENABLED stays false.
--
-- Existing checkpoints have no hash. Do not backfill a hash from the block
-- number. planLegacyCheckpointResync() names the bounded header range an
-- operator would read later. This file does not read RPC and does not write
-- those rows.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_canonical_v1$
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'canonical block migration requires PostgreSQL 16';
  END IF;
  IF inet_server_port() = 5432 THEN
    RAISE EXCEPTION 'canonical block migration refuses port 5432';
  END IF;
  IF current_database() IN (
    'pairfi_discovery', 'pairfi', 'pairfi_agents', 'pairfi_native_46630',
    'pairfi_discovery_old_20261130_105032z', 'pairfi_discovery_restore_check',
    'postgres', 'template0', 'template1'
  ) THEN
    RAISE EXCEPTION 'canonical block migration refuses database %', current_database();
  END IF;
  IF current_database() IS DISTINCT FROM 'dexomo_canonical_test' THEN
    RAISE EXCEPTION 'canonical block migration offline proof allows only dexomo_canonical_test';
  END IF;
END
$dexomo_canonical_v1$;

CREATE TABLE IF NOT EXISTS "CanonicalBlock" (
    "projector" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "number" BIGINT NOT NULL,
    "hash" TEXT NOT NULL,
    "parentHash" TEXT NOT NULL,
    "blockTimestamp" TIMESTAMP(3),
    CONSTRAINT "CanonicalBlock_pkey" PRIMARY KEY ("projector", "chainId", "number"),
    CONSTRAINT "CanonicalBlock_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "CanonicalBlock_hash_shape" CHECK ("hash" ~ '^0x[0-9a-f]{64}$' AND "parentHash" ~ '^0x[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS "CanonicalBlock_projector_chainId_hash_idx"
    ON "CanonicalBlock" ("projector", "chainId", "hash");

COMMIT;
