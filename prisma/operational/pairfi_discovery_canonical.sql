-- pairfi_discovery canonical indexing.
-- Database: pairfi_discovery. Role: pairfi_app (database and table owner).
-- Do not run prisma migrate deploy. Do not run this on pairfi_native_46630.
-- The published discovery census is DiscoveredMarket, DiscoveredAsset, MarketVenue,
-- DiscoveredCandle, LiquiditySnapshot, DiscoveryMetricBucket, DiscoveryMetricCursor,
-- DiscoveryIndexerState, and DiscoveredSwap. Statements below no-op when those
-- tables are absent. This script does not drop DiscoveredSwap_txHash_logIndex_key.
--
-- The unique index is created after this transaction commits. It uses
-- CONCURRENTLY so it does not hold a long write lock. Run this file with
-- psql, which commits the transaction before that statement. A second run
-- is safe because of IF NOT EXISTS. Nullable chainId does not bind old rows;
-- pairfi_discovery_swap_identity.sql is the gated backfill.

BEGIN;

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
  IF to_regclass('public."DiscoveredMarket"') IS NULL THEN
    RAISE EXCEPTION 'DiscoveredMarket is absent. This script is only for pairfi_discovery.';
  END IF;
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
  IF to_regclass('public."DiscoveredSwap"') IS NOT NULL THEN
    ALTER TABLE "DiscoveredSwap" ADD COLUMN IF NOT EXISTS "chainId" INTEGER;
  END IF;
  IF to_regclass('public."DiscoveryIndexerState"') IS NOT NULL THEN
    ALTER TABLE "DiscoveryIndexerState" ADD COLUMN IF NOT EXISTS "lastBlockHash" TEXT;
    ALTER TABLE "DiscoveryIndexerState" ADD COLUMN IF NOT EXISTS "lastParentHash" TEXT;
  END IF;
END $$;

COMMIT;

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "DiscoveredSwap_chainId_txHash_logIndex_key"
  ON "DiscoveredSwap"("chainId", "txHash", "logIndex");
