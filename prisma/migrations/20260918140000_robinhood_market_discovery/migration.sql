-- Additive Robinhood market discovery tables.
-- Does not alter Token, Pair, Trade, Holder, or IndexerState.

-- CreateTable
CREATE TABLE "DiscoveredAsset" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "address" TEXT NOT NULL,
    "normalizedAddress" TEXT NOT NULL,
    "name" TEXT,
    "symbol" TEXT,
    "decimals" INTEGER,
    "totalSupply" DECIMAL(78,0),
    "firstSeenBlock" BIGINT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL,
    "metadataStatus" TEXT NOT NULL,
    "metadataError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DiscoveredAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketVenue" (
    "id" TEXT NOT NULL,
    "venueId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "factory" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketVenue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscoveredMarket" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "marketKey" TEXT NOT NULL,
    "venueRowId" TEXT NOT NULL,
    "venueId" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "poolAddress" TEXT,
    "baseAssetId" TEXT NOT NULL,
    "quoteAssetId" TEXT NOT NULL,
    "currency0" TEXT NOT NULL,
    "currency1" TEXT NOT NULL,
    "feeTier" INTEGER,
    "hooks" TEXT,
    "tickSpacing" INTEGER,
    "createdBlock" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "discoveredAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "sqrtPriceX96" TEXT,
    "tick" INTEGER,
    "liquidity" TEXT,
    "priceQuote" DECIMAL(60,30),
    "priceUsd" DECIMAL(60,30),
    "liquidityUsd" DECIMAL(38,6),
    "tradeCount" INTEGER NOT NULL DEFAULT 0,
    "buyCount" INTEGER NOT NULL DEFAULT 0,
    "sellCount" INTEGER NOT NULL DEFAULT 0,
    "lastSwapAt" TIMESTAMP(3),
    "lastSwapBlock" BIGINT,
    "createdTxHash" TEXT,
    "createdLogIndex" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DiscoveredMarket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscoveredSwap" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "trader" TEXT,
    "sender" TEXT,
    "amount0" DECIMAL(78,0) NOT NULL,
    "amount1" DECIMAL(78,0) NOT NULL,
    "baseAmount" DECIMAL(78,0) NOT NULL,
    "quoteAmount" DECIMAL(78,0) NOT NULL,
    "priceQuote" DECIMAL(60,30) NOT NULL,
    "priceUsd" DECIMAL(60,30),
    "side" TEXT NOT NULL,
    "sqrtPriceX96" TEXT,
    "liquidity" TEXT,

    CONSTRAINT "DiscoveredSwap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiquiditySnapshot" (
    "id" TEXT NOT NULL,
    "marketId" TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "liquidity" TEXT,
    "reserveBase" DECIMAL(78,0),
    "reserveQuote" DECIMAL(78,0),
    "token0Amount" DECIMAL(78,0),
    "token1Amount" DECIMAL(78,0),
    "liquidityUsd" DECIMAL(38,6),
    "sqrtPriceX96" TEXT,
    "source" TEXT NOT NULL,

    CONSTRAINT "LiquiditySnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscoveredCandle" (
    "marketId" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "openTime" TIMESTAMP(3) NOT NULL,
    "open" DECIMAL(60,30) NOT NULL,
    "high" DECIMAL(60,30) NOT NULL,
    "low" DECIMAL(60,30) NOT NULL,
    "close" DECIMAL(60,30) NOT NULL,
    "openUsd" DECIMAL(60,30),
    "highUsd" DECIMAL(60,30),
    "lowUsd" DECIMAL(60,30),
    "closeUsd" DECIMAL(60,30),
    "volumeBase" DECIMAL(78,18) NOT NULL DEFAULT 0,
    "volumeQuote" DECIMAL(78,18) NOT NULL DEFAULT 0,
    "volumeUsd" DECIMAL(38,6),
    "txCount" INTEGER NOT NULL DEFAULT 0,
    "buyCount" INTEGER NOT NULL DEFAULT 0,
    "sellCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DiscoveredCandle_pkey" PRIMARY KEY ("marketId","interval","openTime")
);

-- CreateTable
CREATE TABLE "DiscoveryIndexerState" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "venueId" TEXT NOT NULL,
    "lastBlock" BIGINT NOT NULL,
    "safeBlock" BIGINT NOT NULL,
    "startBlock" BIGINT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DiscoveryIndexerState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveredAsset_chainId_normalizedAddress_key" ON "DiscoveredAsset"("chainId", "normalizedAddress");

-- CreateIndex
CREATE INDEX "DiscoveredAsset_symbol_idx" ON "DiscoveredAsset"("symbol");

-- CreateIndex
CREATE INDEX "DiscoveredAsset_name_idx" ON "DiscoveredAsset"("name");

-- CreateIndex
CREATE INDEX "DiscoveredAsset_normalizedAddress_idx" ON "DiscoveredAsset"("normalizedAddress");

-- CreateIndex
CREATE UNIQUE INDEX "MarketVenue_chainId_venueId_key" ON "MarketVenue"("chainId", "venueId");

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveredMarket_marketKey_key" ON "DiscoveredMarket"("marketKey");

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveredMarket_chainId_venueId_poolId_key" ON "DiscoveredMarket"("chainId", "venueId", "poolId");

-- CreateIndex
CREATE INDEX "DiscoveredMarket_chainId_createdAt_idx" ON "DiscoveredMarket"("chainId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "DiscoveredMarket_chainId_venueId_idx" ON "DiscoveredMarket"("chainId", "venueId");

-- CreateIndex
CREATE INDEX "DiscoveredMarket_baseAssetId_idx" ON "DiscoveredMarket"("baseAssetId");

-- CreateIndex
CREATE INDEX "DiscoveredMarket_quoteAssetId_idx" ON "DiscoveredMarket"("quoteAssetId");

-- CreateIndex
CREATE INDEX "DiscoveredMarket_poolId_idx" ON "DiscoveredMarket"("poolId");

-- CreateIndex
CREATE INDEX "DiscoveredMarket_poolAddress_idx" ON "DiscoveredMarket"("poolAddress");

-- CreateIndex
CREATE INDEX "DiscoveredMarket_classification_idx" ON "DiscoveredMarket"("classification");

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveredSwap_txHash_logIndex_key" ON "DiscoveredSwap"("txHash", "logIndex");

-- CreateIndex
CREATE INDEX "DiscoveredSwap_marketId_timestamp_idx" ON "DiscoveredSwap"("marketId", "timestamp");

-- CreateIndex
CREATE INDEX "DiscoveredSwap_timestamp_idx" ON "DiscoveredSwap"("timestamp" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "LiquiditySnapshot_marketId_blockNumber_source_key" ON "LiquiditySnapshot"("marketId", "blockNumber", "source");

-- CreateIndex
CREATE INDEX "LiquiditySnapshot_marketId_timestamp_idx" ON "LiquiditySnapshot"("marketId", "timestamp" DESC);

-- CreateIndex
CREATE INDEX "DiscoveredCandle_marketId_interval_openTime_idx" ON "DiscoveredCandle"("marketId", "interval", "openTime" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveryIndexerState_chainId_venueId_key" ON "DiscoveryIndexerState"("chainId", "venueId");

-- AddForeignKey
ALTER TABLE "DiscoveredMarket" ADD CONSTRAINT "DiscoveredMarket_venueRowId_fkey" FOREIGN KEY ("venueRowId") REFERENCES "MarketVenue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveredMarket" ADD CONSTRAINT "DiscoveredMarket_baseAssetId_fkey" FOREIGN KEY ("baseAssetId") REFERENCES "DiscoveredAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveredMarket" ADD CONSTRAINT "DiscoveredMarket_quoteAssetId_fkey" FOREIGN KEY ("quoteAssetId") REFERENCES "DiscoveredAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveredSwap" ADD CONSTRAINT "DiscoveredSwap_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "DiscoveredMarket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiquiditySnapshot" ADD CONSTRAINT "LiquiditySnapshot_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "DiscoveredMarket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveredCandle" ADD CONSTRAINT "DiscoveredCandle_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "DiscoveredMarket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
