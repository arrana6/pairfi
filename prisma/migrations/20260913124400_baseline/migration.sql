-- Pre-V4 PairFi schema snapshot (parent 07c261364728c2f5e02607db28988d712fd91b22).
-- Generated with: prisma migrate diff --from-empty --to-schema <pre-V4 schema> --script
--
-- Fresh databases: applied by `prisma migrate deploy` before 20260913124500_pair_v4_graduation.
-- Existing db:push databases: do NOT execute this SQL. Record history only:
--   pnpm exec prisma migrate resolve --applied 20260913124400_baseline
-- Then apply the additive sidecar with `prisma migrate deploy`.
--
-- This file creates tables. It does not DROP tables, DROP columns, or rewrite Pair / Trade / Holder / PFTL rows.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AssetType" AS ENUM ('CRYPTO', 'STABLECOIN', 'STOCK_TOKEN', 'ETF', 'COMMODITY', 'RWA', 'FAN_TOKEN', 'OTHER');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('PENDING', 'ACTIVE', 'PAUSED', 'DEPRECATED');

-- CreateEnum
CREATE TYPE "VerificationLevel" AS ENUM ('EXPERIMENTAL', 'COMMUNITY', 'VERIFIED');

-- CreateEnum
CREATE TYPE "MarketStatus" AS ENUM ('CREATED', 'ACTIVE_CURVE', 'GRADUATING', 'GRADUATED', 'PAUSED', 'DEPRECATED');

-- CreateEnum
CREATE TYPE "TradeSide" AS ENUM ('BUY', 'SELL');

-- CreateEnum
CREATE TYPE "TradeVenue" AS ENUM ('CURVE', 'AMM');

-- CreateEnum
CREATE TYPE "OracleStatus" AS ENUM ('UNKNOWN', 'HEALTHY', 'STALE', 'DEVIATING', 'HALTED');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'REVIEW', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('DRAFT', 'PENDING_SIGNATURES', 'QUEUED', 'EXECUTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AdminRole" AS ENUM ('SUPER_ADMIN', 'OPERATIONS', 'ASSET_MANAGER', 'RISK_MANAGER', 'TREASURY_MANAGER', 'ANALYST', 'SUPPORT');

-- CreateTable
CREATE TABLE "Asset" (
    "address" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AssetType" NOT NULL,
    "decimals" INTEGER NOT NULL,
    "oracle" TEXT,
    "status" "AssetStatus" NOT NULL,
    "verificationLevel" "VerificationLevel" NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "addedTxHash" TEXT,
    "priceUsd" DECIMAL(60,30),
    "oracleUpdatedAt" TIMESTAMP(3),
    "oracleStatus" "OracleStatus" NOT NULL DEFAULT 'UNKNOWN',
    "marketCount" INTEGER NOT NULL DEFAULT 0,
    "volumeTotalUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "liquidityTotalUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("address")
);

-- CreateTable
CREATE TABLE "Token" (
    "address" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "totalSupply" DECIMAL(78,0) NOT NULL,
    "creator" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "txHash" TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,

    CONSTRAINT "Token_pkey" PRIMARY KEY ("address")
);

-- CreateTable
CREATE TABLE "TokenMetadata" (
    "id" TEXT NOT NULL,
    "tokenAddress" TEXT,
    "creator" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "description" TEXT,
    "logoUrl" TEXT,
    "website" TEXT,
    "x" TEXT,
    "telegram" TEXT,
    "discord" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TokenMetadata_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pair" (
    "pairId" TEXT NOT NULL,
    "baseToken" TEXT NOT NULL,
    "quoteAsset" TEXT NOT NULL,
    "bondingCurve" TEXT NOT NULL,
    "ammPool" TEXT,
    "creator" TEXT NOT NULL,
    "status" "MarketStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "graduatedAt" TIMESTAMP(3),
    "blockNumber" BIGINT NOT NULL,
    "txHash" TEXT NOT NULL,
    "metadataURI" TEXT,
    "totalSupply" DECIMAL(78,0) NOT NULL,
    "curveSupply" DECIMAL(78,0) NOT NULL,
    "virtualQuote0" DECIMAL(78,0) NOT NULL,
    "virtualToken0" DECIMAL(78,0) NOT NULL,
    "graduationTarget" DECIMAL(78,0) NOT NULL,
    "realQuoteReserve" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "tokensSold" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "priceQuote" DECIMAL(60,30) NOT NULL DEFAULT 0,
    "priceUsd" DECIMAL(60,30) NOT NULL DEFAULT 0,
    "marketCapUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "liquidityUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "volume24hUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "volumeTotalUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "tradeCount" INTEGER NOT NULL DEFAULT 0,
    "buyCount" INTEGER NOT NULL DEFAULT 0,
    "sellCount" INTEGER NOT NULL DEFAULT 0,
    "holderCount" INTEGER NOT NULL DEFAULT 0,
    "uniqueTraders" INTEGER NOT NULL DEFAULT 0,
    "lastTradeAt" TIMESTAMP(3),
    "launchPriceUsd" DECIMAL(60,30),
    "launchQuoteUsd" DECIMAL(60,30),
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "flagNote" TEXT,

    CONSTRAINT "Pair_pkey" PRIMARY KEY ("pairId")
);

-- CreateTable
CREATE TABLE "Trade" (
    "id" TEXT NOT NULL,
    "pairId" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "wallet" TEXT NOT NULL,
    "side" "TradeSide" NOT NULL,
    "venue" "TradeVenue" NOT NULL,
    "amountIn" DECIMAL(78,0) NOT NULL,
    "amountOut" DECIMAL(78,0) NOT NULL,
    "fee" DECIMAL(78,0) NOT NULL,
    "priceQuote" DECIMAL(60,30) NOT NULL,
    "priceUsd" DECIMAL(60,30) NOT NULL,
    "valueUsd" DECIMAL(38,6) NOT NULL,

    CONSTRAINT "Trade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holder" (
    "tokenAddress" TEXT NOT NULL,
    "pairId" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "balance" DECIMAL(78,0) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Holder_pkey" PRIMARY KEY ("tokenAddress","wallet")
);

-- CreateTable
CREATE TABLE "Position" (
    "pairId" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "quantity" DECIMAL(78,0) NOT NULL,
    "costBasisQuote" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "costBasisUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "realizedPnlUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "totalBoughtUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "totalSoldUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "tradeCount" INTEGER NOT NULL DEFAULT 0,
    "firstTradeAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Position_pkey" PRIMARY KEY ("pairId","wallet")
);

-- CreateTable
CREATE TABLE "PriceSnapshot" (
    "pairId" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "open" DECIMAL(60,30) NOT NULL,
    "high" DECIMAL(60,30) NOT NULL,
    "low" DECIMAL(60,30) NOT NULL,
    "close" DECIMAL(60,30) NOT NULL,
    "closeUsd" DECIMAL(60,30) NOT NULL,
    "quoteUsd" DECIMAL(60,30) NOT NULL,
    "volumeUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "marketCapUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "liquidityUsd" DECIMAL(38,6) NOT NULL DEFAULT 0,
    "trades" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PriceSnapshot_pkey" PRIMARY KEY ("pairId","bucket","timestamp")
);

-- CreateTable
CREATE TABLE "OracleSnapshot" (
    "id" TEXT NOT NULL,
    "asset" TEXT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "priceUsd" DECIMAL(60,30) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "status" "OracleStatus" NOT NULL,

    CONSTRAINT "OracleSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolState" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "creatorFeeBps" INTEGER NOT NULL,
    "protocolFeeBps" INTEGER NOT NULL,
    "launchFee" DECIMAL(78,0) NOT NULL,
    "launchesPaused" BOOLEAN NOT NULL DEFAULT false,
    "tradingPaused" BOOLEAN NOT NULL DEFAULT false,
    "assetRegistryPaused" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProtocolState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeeChange" (
    "id" TEXT NOT NULL,
    "feeType" TEXT NOT NULL,
    "previous" TEXT NOT NULL,
    "current" TEXT NOT NULL,
    "changedBy" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeeChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TreasuryTransaction" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "counterparty" TEXT NOT NULL,
    "amount" DECIMAL(78,0) NOT NULL,
    "reason" TEXT,
    "by" TEXT,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreasuryTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IndexerState" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "lastBlock" BIGINT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IndexerState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Narrative" (
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,

    CONSTRAINT "Narrative_pkey" PRIMARY KEY ("slug")
);

-- CreateTable
CREATE TABLE "PairNarrative" (
    "pairId" TEXT NOT NULL,
    "narrativeSlug" TEXT NOT NULL,

    CONSTRAINT "PairNarrative_pkey" PRIMARY KEY ("pairId","narrativeSlug")
);

-- CreateTable
CREATE TABLE "AdminUser" (
    "wallet" TEXT NOT NULL,
    "label" TEXT,
    "roles" "AdminRole"[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminUser_pkey" PRIMARY KEY ("wallet")
);

-- CreateTable
CREATE TABLE "AdminSession" (
    "id" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userAgent" TEXT,
    "ip" TEXT,

    CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminNonce" (
    "nonce" TEXT NOT NULL,
    "wallet" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminNonce_pkey" PRIMARY KEY ("nonce")
);

-- CreateTable
CREATE TABLE "AdminAction" (
    "id" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT,
    "oldValue" TEXT,
    "newValue" TEXT,
    "txHash" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RiskAlert" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" "AlertSeverity" NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "message" TEXT NOT NULL,
    "pairId" TEXT,
    "asset" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedBy" TEXT,

    CONSTRAINT "RiskAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MultisigProposal" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "target" TEXT NOT NULL,
    "calldata" TEXT NOT NULL,
    "value" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "decoded" JSONB,
    "status" "ProposalStatus" NOT NULL DEFAULT 'DRAFT',
    "createdBy" TEXT NOT NULL,
    "safeTxHash" TEXT,
    "txHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MultisigProposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Asset_status_idx" ON "Asset"("status");

-- CreateIndex
CREATE INDEX "Asset_type_idx" ON "Asset"("type");

-- CreateIndex
CREATE INDEX "Token_symbol_idx" ON "Token"("symbol");

-- CreateIndex
CREATE INDEX "Token_creator_idx" ON "Token"("creator");

-- CreateIndex
CREATE UNIQUE INDEX "TokenMetadata_tokenAddress_key" ON "TokenMetadata"("tokenAddress");

-- CreateIndex
CREATE UNIQUE INDEX "Pair_bondingCurve_key" ON "Pair"("bondingCurve");

-- CreateIndex
CREATE INDEX "Pair_quoteAsset_idx" ON "Pair"("quoteAsset");

-- CreateIndex
CREATE INDEX "Pair_status_idx" ON "Pair"("status");

-- CreateIndex
CREATE INDEX "Pair_creator_idx" ON "Pair"("creator");

-- CreateIndex
CREATE INDEX "Pair_volume24hUsd_idx" ON "Pair"("volume24hUsd");

-- CreateIndex
CREATE INDEX "Pair_createdAt_idx" ON "Pair"("createdAt");

-- CreateIndex
CREATE INDEX "Trade_pairId_timestamp_idx" ON "Trade"("pairId", "timestamp");

-- CreateIndex
CREATE INDEX "Trade_wallet_idx" ON "Trade"("wallet");

-- CreateIndex
CREATE UNIQUE INDEX "Trade_txHash_logIndex_key" ON "Trade"("txHash", "logIndex");

-- CreateIndex
CREATE INDEX "Holder_pairId_balance_idx" ON "Holder"("pairId", "balance");

-- CreateIndex
CREATE INDEX "Holder_wallet_idx" ON "Holder"("wallet");

-- CreateIndex
CREATE INDEX "Position_wallet_idx" ON "Position"("wallet");

-- CreateIndex
CREATE INDEX "PriceSnapshot_pairId_bucket_timestamp_idx" ON "PriceSnapshot"("pairId", "bucket", "timestamp" DESC);

-- CreateIndex
CREATE INDEX "OracleSnapshot_asset_timestamp_idx" ON "OracleSnapshot"("asset", "timestamp" DESC);

-- CreateIndex
CREATE INDEX "FeeChange_timestamp_idx" ON "FeeChange"("timestamp" DESC);

-- CreateIndex
CREATE INDEX "TreasuryTransaction_timestamp_idx" ON "TreasuryTransaction"("timestamp" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "TreasuryTransaction_txHash_logIndex_key" ON "TreasuryTransaction"("txHash", "logIndex");

-- CreateIndex
CREATE INDEX "AdminSession_wallet_idx" ON "AdminSession"("wallet");

-- CreateIndex
CREATE INDEX "AdminAction_createdAt_idx" ON "AdminAction"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "AdminAction_wallet_idx" ON "AdminAction"("wallet");

-- CreateIndex
CREATE INDEX "RiskAlert_status_createdAt_idx" ON "RiskAlert"("status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "MultisigProposal_status_createdAt_idx" ON "MultisigProposal"("status", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "TokenMetadata" ADD CONSTRAINT "TokenMetadata_tokenAddress_fkey" FOREIGN KEY ("tokenAddress") REFERENCES "Token"("address") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pair" ADD CONSTRAINT "Pair_baseToken_fkey" FOREIGN KEY ("baseToken") REFERENCES "Token"("address") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pair" ADD CONSTRAINT "Pair_quoteAsset_fkey" FOREIGN KEY ("quoteAsset") REFERENCES "Asset"("address") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trade" ADD CONSTRAINT "Trade_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holder" ADD CONSTRAINT "Holder_tokenAddress_fkey" FOREIGN KEY ("tokenAddress") REFERENCES "Token"("address") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holder" ADD CONSTRAINT "Holder_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Position" ADD CONSTRAINT "Position_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceSnapshot" ADD CONSTRAINT "PriceSnapshot_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OracleSnapshot" ADD CONSTRAINT "OracleSnapshot_asset_fkey" FOREIGN KEY ("asset") REFERENCES "Asset"("address") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PairNarrative" ADD CONSTRAINT "PairNarrative_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PairNarrative" ADD CONSTRAINT "PairNarrative_narrativeSlug_fkey" FOREIGN KEY ("narrativeSlug") REFERENCES "Narrative"("slug") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminSession" ADD CONSTRAINT "AdminSession_wallet_fkey" FOREIGN KEY ("wallet") REFERENCES "AdminUser"("wallet") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminAction" ADD CONSTRAINT "AdminAction_wallet_fkey" FOREIGN KEY ("wallet") REFERENCES "AdminUser"("wallet") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RiskAlert" ADD CONSTRAINT "RiskAlert_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RiskAlert" ADD CONSTRAINT "RiskAlert_asset_fkey" FOREIGN KEY ("asset") REFERENCES "Asset"("address") ON DELETE SET NULL ON UPDATE CASCADE;

