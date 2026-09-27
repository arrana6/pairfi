-- CODE ONLY: apply only during the separately approved storage maintenance.
-- Keep every unique identity/dedup constraint and every checkpoint.
DROP INDEX IF EXISTS "DiscoveredMarket_chainId_venueId_idx";
DROP INDEX IF EXISTS "DiscoveredAsset_normalizedAddress_idx";
DROP INDEX IF EXISTS "DiscoveredCandle_marketId_interval_openTime_idx";
DROP INDEX IF EXISTS "LiquiditySnapshot_marketId_timestamp_idx";
ALTER TABLE "DiscoveredMarket" ADD COLUMN "metricsSince" TIMESTAMP(3);
CREATE INDEX "DiscoveredCandle_openTime_idx" ON "DiscoveredCandle"("openTime");
CREATE TABLE "DiscoveryMetricBucket" (
  "marketId" TEXT NOT NULL,
  "openTime" TIMESTAMP(3) NOT NULL,
  "quoteAmount" DECIMAL(78,0) NOT NULL,
  trades INTEGER NOT NULL,
  buys INTEGER NOT NULL,
  sells INTEGER NOT NULL,
  CONSTRAINT "DiscoveryMetricBucket_pkey" PRIMARY KEY ("marketId","openTime")
);
CREATE INDEX "DiscoveryMetricBucket_openTime_idx" ON "DiscoveryMetricBucket"("openTime");
CREATE TABLE "DiscoveryMetricCursor" (
  id TEXT PRIMARY KEY,
  "lastBlock" BIGINT NOT NULL,
  since TIMESTAMP(3),
  through TIMESTAMP(3) NOT NULL
);
-- Intentionally no aggregate backfill from partial raw history. Coverage starts with live ingestion.
