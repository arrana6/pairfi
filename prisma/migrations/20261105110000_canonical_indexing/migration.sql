-- Local Prisma history for canonical indexing.
-- Do not run this file with prisma migrate deploy on Oracle. Those databases were not
-- built from this migration history. Use prisma/operational/ instead:
--   pairfi_discovery_canonical.sql as pairfi_app
--   pairfi_native_46630_canonical.sql as pairfi_native_owner
--   pairfi_discovery_swap_identity.sql only after its backfill proof
--   transfer_cursor_no_change.sql documents why no transfer DDL is emitted
-- This file does not drop DiscoveredSwap_txHash_logIndex_key and does not touch
-- TokenTransferCursor. Pair, Trade, Holder, and Position do not gain chainId.
-- prisma/schema.prisma now declares only the chain-scoped DiscoveredSwap unique.
-- That is the intended end state. This migration still does not drop the old
-- unique. pairfi_discovery_swap_identity.sql is the required activation step
-- before the live database matches the schema. Do not db push to reconcile it.

CREATE TABLE IF NOT EXISTS "CanonicalBlock" (
    "projector" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "number" BIGINT NOT NULL,
    "hash" TEXT NOT NULL,
    "parentHash" TEXT NOT NULL,
    CONSTRAINT "CanonicalBlock_pkey" PRIMARY KEY ("projector","chainId","number")
);

CREATE INDEX IF NOT EXISTS "CanonicalBlock_projector_chainId_hash_idx" ON "CanonicalBlock"("projector", "chainId", "hash");

CREATE TABLE IF NOT EXISTS "CanonicalRecovery" (
    "id" TEXT NOT NULL,
    "projector" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "checkpointNumber" BIGINT NOT NULL,
    "checkpointHash" TEXT,
    "checkpointParentHash" TEXT,
    "affectedFrom" BIGINT,
    "affectedTo" BIGINT,
    "error" TEXT NOT NULL,
    "proposedNumber" BIGINT,
    "proposedHash" TEXT,
    "proposedParentHash" TEXT,
    "evidenceJson" JSONB,
    "operatorNote" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    CONSTRAINT "CanonicalRecovery_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CanonicalRecovery_projector_chainId_status_idx" ON "CanonicalRecovery"("projector", "chainId", "status");

DO $$
BEGIN
  IF to_regclass('public."Pair"') IS NOT NULL THEN
    CREATE TABLE IF NOT EXISTS "NativeHolderDelta" (
      "chainId" INTEGER NOT NULL,
      "txHash" TEXT NOT NULL,
      "logIndex" INTEGER NOT NULL,
      "wallet" TEXT NOT NULL,
      "tokenAddress" TEXT NOT NULL,
      "delta" DECIMAL(78,0) NOT NULL,
      "blockNumber" BIGINT NOT NULL,
      CONSTRAINT "NativeHolderDelta_pkey" PRIMARY KEY ("chainId","txHash","logIndex","wallet")
    );
    CREATE INDEX IF NOT EXISTS "NativeHolderDelta_chainId_blockNumber_idx" ON "NativeHolderDelta"("chainId", "blockNumber");
  END IF;

  IF to_regclass('public."Pair"') IS NOT NULL AND to_regclass('public."Token"') IS NOT NULL THEN
    CREATE TABLE IF NOT EXISTS "PairQuarantine" (
      "pairId" TEXT NOT NULL,
      "chainId" INTEGER NOT NULL,
      "blockNumber" BIGINT NOT NULL,
      "blockHash" TEXT,
      "reason" TEXT NOT NULL,
      "evidenceJson" JSONB NOT NULL,
      "quarantinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "releasedAt" TIMESTAMP(3),
      CONSTRAINT "PairQuarantine_pkey" PRIMARY KEY ("pairId"),
      CONSTRAINT "PairQuarantine_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId")
    );
    CREATE TABLE IF NOT EXISTS "TokenQuarantine" (
      "tokenAddress" TEXT NOT NULL,
      "chainId" INTEGER NOT NULL,
      "blockNumber" BIGINT NOT NULL,
      "blockHash" TEXT,
      "reason" TEXT NOT NULL,
      "evidenceJson" JSONB NOT NULL,
      "quarantinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "releasedAt" TIMESTAMP(3),
      CONSTRAINT "TokenQuarantine_pkey" PRIMARY KEY ("tokenAddress"),
      CONSTRAINT "TokenQuarantine_tokenAddress_fkey" FOREIGN KEY ("tokenAddress") REFERENCES "Token"("address")
    );
    CREATE TABLE IF NOT EXISTS "PriceHistoryGap" (
      "id" TEXT NOT NULL,
      "pairId" TEXT NOT NULL,
      "bucket" TEXT NOT NULL,
      "openTime" TIMESTAMP(3) NOT NULL,
      "reason" TEXT NOT NULL,
      CONSTRAINT "PriceHistoryGap_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "PriceHistoryGap_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId")
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "PriceHistoryGap_pairId_bucket_openTime_key" ON "PriceHistoryGap"("pairId", "bucket", "openTime");
  END IF;

  IF to_regclass('public."IndexerState"') IS NOT NULL THEN
    ALTER TABLE "IndexerState" ADD COLUMN IF NOT EXISTS "lastBlockHash" TEXT;
    ALTER TABLE "IndexerState" ADD COLUMN IF NOT EXISTS "lastParentHash" TEXT;
  END IF;

  IF to_regclass('public."FeeChange"') IS NOT NULL THEN
    ALTER TABLE "FeeChange" ADD COLUMN IF NOT EXISTS "logIndex" INTEGER;
    CREATE UNIQUE INDEX IF NOT EXISTS "FeeChange_txHash_logIndex_key" ON "FeeChange"("txHash", "logIndex");
  END IF;

  IF to_regclass('public."DiscoveredMarket"') IS NOT NULL THEN
    CREATE TABLE IF NOT EXISTS "DiscoverySwapReceipt" (
      "chainId" INTEGER NOT NULL,
      "txHash" TEXT NOT NULL,
      "logIndex" INTEGER NOT NULL,
      "marketId" TEXT NOT NULL,
      "side" TEXT NOT NULL,
      "blockNumber" BIGINT NOT NULL,
      CONSTRAINT "DiscoverySwapReceipt_pkey" PRIMARY KEY ("chainId","txHash","logIndex")
    );
    CREATE INDEX IF NOT EXISTS "DiscoverySwapReceipt_marketId_blockNumber_idx" ON "DiscoverySwapReceipt"("marketId", "blockNumber");
    CREATE TABLE IF NOT EXISTS "DiscoveryHistoryGap" (
      "id" TEXT NOT NULL,
      "marketId" TEXT NOT NULL,
      "interval" TEXT NOT NULL,
      "openTime" TIMESTAMP(3) NOT NULL,
      "reason" TEXT NOT NULL,
      CONSTRAINT "DiscoveryHistoryGap_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "DiscoveryHistoryGap_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "DiscoveredMarket"("id")
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "DiscoveryHistoryGap_marketId_interval_openTime_key" ON "DiscoveryHistoryGap"("marketId", "interval", "openTime");
  END IF;

  IF to_regclass('public."DiscoveredSwap"') IS NOT NULL THEN
    ALTER TABLE "DiscoveredSwap" ADD COLUMN IF NOT EXISTS "chainId" INTEGER;
    CREATE UNIQUE INDEX IF NOT EXISTS "DiscoveredSwap_chainId_txHash_logIndex_key" ON "DiscoveredSwap"("chainId", "txHash", "logIndex");
  END IF;

  IF to_regclass('public."DiscoveryIndexerState"') IS NOT NULL THEN
    ALTER TABLE "DiscoveryIndexerState" ADD COLUMN IF NOT EXISTS "lastBlockHash" TEXT;
    ALTER TABLE "DiscoveryIndexerState" ADD COLUMN IF NOT EXISTS "lastParentHash" TEXT;
  END IF;
END $$;
