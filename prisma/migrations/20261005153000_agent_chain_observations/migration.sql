-- Additive Agent observation snapshots and a transfer reorg index.
-- Does not alter Token, Pair, Trade, DiscoveredMarket, or public market rows.
-- Reverse:
--   DROP TABLE "PoolObservation";
--   DROP TABLE "AssetObservation";
--   DROP INDEX "TokenTransfer_chainId_blockNumber_idx";

CREATE TABLE "AssetObservation" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "token" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "symbol" TEXT,
    "name" TEXT,
    "priceUsd" DECIMAL(60,30),
    "volumeUsd" DECIMAL(38,6),
    "liquidityUsd" DECIMAL(38,6),
    "transferCount" INTEGER,
    "holderCount" INTEGER,
    "pairFiNative" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT,
    "firstSeenAt" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3),
    "metadata" JSONB,
    CONSTRAINT "AssetObservation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PoolObservation" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "poolId" TEXT NOT NULL,
    "poolAddress" TEXT,
    "sourceType" TEXT NOT NULL,
    "venue" TEXT NOT NULL,
    "baseToken" TEXT NOT NULL,
    "quoteToken" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "price" DECIMAL(60,30),
    "priceUsd" DECIMAL(60,30),
    "volumeUsd" DECIMAL(38,6),
    "liquidityUsd" DECIMAL(38,6),
    "trades" INTEGER,
    "poolCreatedAt" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3),
    "metadata" JSONB,
    CONSTRAINT "PoolObservation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AssetObservation_chainId_token_observedAt_idx" ON "AssetObservation"("chainId", "token", "observedAt");
CREATE INDEX "AssetObservation_chainId_sourceType_observedAt_idx" ON "AssetObservation"("chainId", "sourceType", "observedAt");
CREATE INDEX "PoolObservation_chainId_poolId_observedAt_idx" ON "PoolObservation"("chainId", "poolId", "observedAt");
CREATE INDEX "PoolObservation_chainId_baseToken_observedAt_idx" ON "PoolObservation"("chainId", "baseToken", "observedAt");
CREATE INDEX "PoolObservation_chainId_sourceType_observedAt_idx" ON "PoolObservation"("chainId", "sourceType", "observedAt");
CREATE INDEX "TokenTransfer_chainId_blockNumber_idx" ON "TokenTransfer"("chainId", "blockNumber");
