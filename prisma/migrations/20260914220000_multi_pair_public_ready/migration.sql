-- Additive multi-pair + protocol fee attribution. No DROP / rewrite of existing Pair or Token rows.

-- AlterTable
ALTER TABLE "Pair" ADD COLUMN "isPrimary" BOOLEAN NOT NULL DEFAULT true;

-- Existing tokens with more than one pair: keep the earliest as primary.
UPDATE "Pair" AS p
SET "isPrimary" = false
WHERE EXISTS (
  SELECT 1 FROM "Pair" AS older
  WHERE older."baseToken" = p."baseToken"
    AND older."createdAt" < p."createdAt"
);

-- CreateIndex
CREATE UNIQUE INDEX "Pair_baseToken_quoteAsset_key" ON "Pair"("baseToken", "quoteAsset");

-- CreateIndex
CREATE INDEX "Pair_isPrimary_idx" ON "Pair"("isPrimary");

-- AlterTable
ALTER TABLE "ProtocolState" ADD COLUMN "secondaryPairActivationFeeUsd" DECIMAL(78,0) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ProtocolFeeEvent" (
    "id" TEXT NOT NULL,
    "pairId" TEXT NOT NULL,
    "asset" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "amount" DECIMAL(78,0) NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProtocolFeeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolFeeEvent_txHash_logIndex_key" ON "ProtocolFeeEvent"("txHash", "logIndex");

-- CreateIndex
CREATE INDEX "ProtocolFeeEvent_pairId_idx" ON "ProtocolFeeEvent"("pairId");

-- CreateIndex
CREATE INDEX "ProtocolFeeEvent_asset_idx" ON "ProtocolFeeEvent"("asset");

-- CreateIndex
CREATE INDEX "ProtocolFeeEvent_source_idx" ON "ProtocolFeeEvent"("source");

-- CreateIndex
CREATE INDEX "ProtocolFeeEvent_timestamp_idx" ON "ProtocolFeeEvent"("timestamp" DESC);

-- AddForeignKey
ALTER TABLE "ProtocolFeeEvent" ADD CONSTRAINT "ProtocolFeeEvent_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId") ON DELETE RESTRICT ON UPDATE CASCADE;
