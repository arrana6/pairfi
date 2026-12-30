-- pairfi_native_46630 canonical indexing.
-- Owner: pairfi_native_owner (NOLOGIN). Runtime: pairfi_native_app, which cannot CREATE.
-- Connect as a role that can SET ROLE pairfi_native_owner. Do not connect as pairfi_native_app.
-- Do not run prisma migrate deploy. The 23 public table names are not in the preflight
-- report, so every existing-table change is guarded by to_regclass. New tables are
-- created only when Pair and Token are present, then granted to pairfi_native_app.
-- This script does not create discovery tables and does not alter TokenTransferCursor.

BEGIN;
SET ROLE pairfi_native_owner;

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
  IF to_regclass('public."Pair"') IS NULL OR to_regclass('public."Token"') IS NULL THEN
    RAISE EXCEPTION 'Pair or Token is absent. Refusing to guess the native schema.';
  END IF;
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
  IF to_regclass('public."IndexerState"') IS NOT NULL THEN
    ALTER TABLE "IndexerState" ADD COLUMN IF NOT EXISTS "lastBlockHash" TEXT;
    ALTER TABLE "IndexerState" ADD COLUMN IF NOT EXISTS "lastParentHash" TEXT;
  END IF;
  IF to_regclass('public."FeeChange"') IS NOT NULL THEN
    ALTER TABLE "FeeChange" ADD COLUMN IF NOT EXISTS "logIndex" INTEGER;
    CREATE UNIQUE INDEX IF NOT EXISTS "FeeChange_txHash_logIndex_key" ON "FeeChange"("txHash", "logIndex");
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  "CanonicalBlock", "CanonicalRecovery", "NativeHolderDelta", "PairQuarantine", "TokenQuarantine", "PriceHistoryGap"
  TO pairfi_native_app;

COMMIT;
