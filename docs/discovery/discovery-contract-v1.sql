-- discovery_contract_v1
-- NOT APPLIED to pairfi_discovery, AWS, or port 5432.
-- Review artifact only. This increment does not execute it.
--
-- Contract rows are not DiscoveredMarket rows and not PairFi launches.
-- verification_state cannot be promoted to verified by this file.
-- completeness cannot be exhaustive unless trace_support is available.
-- The DEX DiscoveryIndexerState checkpoint is not this cursor.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $dexomo_contract_v1$
BEGIN
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'contract discovery migration requires PostgreSQL 16';
  END IF;
  IF inet_server_port() = 5432 THEN
    RAISE EXCEPTION 'contract discovery migration refuses port 5432';
  END IF;
  IF current_database() IN (
    'pairfi_discovery', 'pairfi', 'pairfi_agents', 'pairfi_native_46630',
    'pairfi_discovery_old_20261130_105032z', 'pairfi_discovery_restore_check',
    'postgres', 'template0', 'template1'
  ) THEN
    RAISE EXCEPTION 'contract discovery migration refuses database %', current_database();
  END IF;
  IF current_database() IS DISTINCT FROM 'dexomo_canonical_test' THEN
    RAISE EXCEPTION 'contract discovery migration offline proof allows only dexomo_canonical_test';
  END IF;
END
$dexomo_contract_v1$;

CREATE TABLE IF NOT EXISTS "DiscoveredContract" (
    "chainId" INTEGER NOT NULL,
    "normalizedAddress" TEXT NOT NULL,
    "creationTxHash" TEXT NOT NULL,
    "creationBlock" BIGINT NOT NULL,
    "creationBlockHash" TEXT NOT NULL,
    "creationTxIndex" INTEGER NOT NULL,
    "detectionSource" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "metadataStatus" TEXT NOT NULL,
    "verificationState" TEXT NOT NULL DEFAULT 'unverified',
    "canonicalStatus" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DiscoveredContract_pkey" PRIMARY KEY ("chainId", "normalizedAddress"),
    CONSTRAINT "DiscoveredContract_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "DiscoveredContract_address_shape" CHECK ("normalizedAddress" ~ '^0x[0-9a-f]{40}$'),
    CONSTRAINT "DiscoveredContract_hash_shape" CHECK ("creationTxHash" ~ '^0x[0-9a-f]{64}$' AND "creationBlockHash" ~ '^0x[0-9a-f]{64}$'),
    CONSTRAINT "DiscoveredContract_source" CHECK ("detectionSource" IN ('top_level_receipt', 'trace_create', 'trace_create2', 'factory_event')),
    CONSTRAINT "DiscoveredContract_class" CHECK ("classification" IN ('erc20_like', 'proxy_incomplete', 'non_token', 'unknown')),
    CONSTRAINT "DiscoveredContract_unverified" CHECK ("verificationState" = 'unverified'),
    CONSTRAINT "DiscoveredContract_canonical" CHECK ("canonicalStatus" IN ('canonical', 'reorged'))
);

CREATE INDEX IF NOT EXISTS "DiscoveredContract_chainId_creationBlock_idx"
    ON "DiscoveredContract" ("chainId", "creationBlock");

CREATE TABLE IF NOT EXISTS "ContractDiscoveryHeader" (
    "chainId" INTEGER NOT NULL,
    "number" BIGINT NOT NULL,
    "hash" TEXT NOT NULL,
    "parentHash" TEXT NOT NULL,
    "receiptsSeen" BOOLEAN NOT NULL,
    "tracesSeen" BOOLEAN NOT NULL,
    CONSTRAINT "ContractDiscoveryHeader_pkey" PRIMARY KEY ("chainId", "number"),
    CONSTRAINT "ContractDiscoveryHeader_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "ContractDiscoveryHeader_hash_shape" CHECK ("hash" ~ '^0x[0-9a-f]{64}$' AND "parentHash" ~ '^0x[0-9a-f]{64}$')
);

CREATE TABLE IF NOT EXISTS "ContractDiscoveryCursor" (
    "chainId" INTEGER NOT NULL,
    "tipBlock" BIGINT,
    "tipHash" TEXT,
    "lastReceiptBlock" BIGINT,
    "exhaustiveBlock" BIGINT,
    "traceSupport" TEXT NOT NULL,
    "completeness" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContractDiscoveryCursor_pkey" PRIMARY KEY ("chainId"),
    CONSTRAINT "ContractDiscoveryCursor_chain_4663" CHECK ("chainId" = 4663),
    CONSTRAINT "ContractDiscoveryCursor_trace" CHECK ("traceSupport" IN ('unsupported', 'partial', 'available')),
    CONSTRAINT "ContractDiscoveryCursor_completeness" CHECK ("completeness" IN ('none', 'top_level_only', 'incomplete', 'exhaustive')),
    CONSTRAINT "ContractDiscoveryCursor_exhaustive_needs_traces" CHECK ("completeness" <> 'exhaustive' OR "traceSupport" = 'available')
);

COMMIT;
