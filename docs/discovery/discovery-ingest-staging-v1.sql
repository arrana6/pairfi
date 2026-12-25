-- discovery_ingest_staging_v1
-- NOT APPLIED to pairfi_discovery, AWS, or port 5432.
-- Disposable proof database only: dexomo_ingest_staging_test.
-- Staging tables are not canonical tables. The fenced writer remains the
-- sole canonical mutator.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_ingest_staging_v1$
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'ingest staging migration requires PostgreSQL 16';
  END IF;
  IF inet_server_port() IS NULL OR inet_server_port() = 5432 THEN
    RAISE EXCEPTION 'ingest staging migration refuses port 5432 and Unix-socket sessions';
  END IF;
  IF current_database() IN (
    'pairfi_discovery', 'pairfi', 'pairfi_agents', 'pairfi_native_46630',
    'pairfi_discovery_old_20261130_105032z', 'pairfi_discovery_restore_check',
    'postgres', 'template0', 'template1'
  ) THEN
    RAISE EXCEPTION 'ingest staging migration refuses database %', current_database();
  END IF;
  IF current_database() IS DISTINCT FROM 'dexomo_ingest_staging_test' THEN
    RAISE EXCEPTION 'ingest staging migration offline proof allows only dexomo_ingest_staging_test';
  END IF;
END
$dexomo_ingest_staging_v1$;

CREATE TABLE IF NOT EXISTS "DiscoveryIngestStagingBlock" (
    "chainId" INTEGER NOT NULL,
    "number" BIGINT NOT NULL,
    "hash" TEXT NOT NULL,
    "parentHash" TEXT NOT NULL,
    "timestamp" BIGINT NOT NULL,
    "logs" JSONB NOT NULL,
    "transactions" JSONB,
    "receiptsPresent" BOOLEAN NOT NULL,
    "source" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "observedAt" TIMESTAMPTZ NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "orphan" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "DiscoveryIngestStagingBlock_pkey" PRIMARY KEY ("chainId", "number", "hash", "source"),
    CONSTRAINT "DiscoveryIngestStagingBlock_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "DiscoveryIngestStagingBlock_hash_shape" CHECK ("hash" ~ '^0x[0-9a-f]{64}$' AND "parentHash" ~ '^0x[0-9a-f]{64}$')
);

CREATE TABLE IF NOT EXISTS "DiscoveryIngestDelivery" (
    "source" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "number" BIGINT NOT NULL,
    "hash" TEXT NOT NULL,
    CONSTRAINT "DiscoveryIngestDelivery_pkey" PRIMARY KEY ("source", "deliveryId"),
    CONSTRAINT "DiscoveryIngestDelivery_chain_4663" CHECK ("chainId" = 4663)
);

CREATE TABLE IF NOT EXISTS "DiscoveryIngestStagingCheckpoint" (
    "chainId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "lastBlock" BIGINT NOT NULL,
    "hash" TEXT NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "DiscoveryIngestStagingCheckpoint_pkey" PRIMARY KEY ("chainId", "kind"),
    CONSTRAINT "DiscoveryIngestStagingCheckpoint_kind" CHECK ("kind" IN ('historical', 'near-head', 'staging')),
    CONSTRAINT "DiscoveryIngestStagingCheckpoint_chain_4663" CHECK ("chainId" = 4663)
);

CREATE TABLE IF NOT EXISTS "DiscoveryIngestCoverageGap" (
    "chainId" INTEGER NOT NULL,
    "fromBlock" BIGINT NOT NULL,
    "toBlock" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "recordedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "DiscoveryIngestCoverageGap_pkey" PRIMARY KEY ("chainId", "fromBlock", "toBlock"),
    CONSTRAINT "DiscoveryIngestCoverageGap_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "DiscoveryIngestCoverageGap_range" CHECK ("toBlock" >= "fromBlock")
);

CREATE TABLE IF NOT EXISTS "DiscoveryIngestProvenance" (
    "id" BIGSERIAL PRIMARY KEY,
    "chainId" INTEGER NOT NULL,
    "number" BIGINT NOT NULL,
    "hash" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "observedAt" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "DiscoveryIngestProvenance_chain_4663" CHECK ("chainId" = 4663)
);

COMMIT;
