-- Additive AI DYOR phase 2 transfer intelligence.
-- Does not alter Token, Pair, Trade, Holder, or discovery market tables.

CREATE TABLE "TokenTransfer" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "tokenAddress" TEXT NOT NULL,
    "fromAddress" TEXT NOT NULL,
    "toAddress" TEXT NOT NULL,
    "amount" DECIMAL(78,0) NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TokenTransfer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WalletTokenBalance" (
    "chainId" INTEGER NOT NULL,
    "tokenAddress" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "received" DECIMAL(78,0) NOT NULL,
    "sent" DECIMAL(78,0) NOT NULL,
    "balance" DECIMAL(78,0) NOT NULL,
    "inboundCount" INTEGER NOT NULL DEFAULT 0,
    "outboundCount" INTEGER NOT NULL DEFAULT 0,
    "firstObservedAt" TIMESTAMP(3) NOT NULL,
    "latestObservedAt" TIMESTAMP(3) NOT NULL,
    "latestTxHash" TEXT,
    "latestBlock" BIGINT,
    "latestLogIndex" INTEGER,
    "balanceDerivable" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WalletTokenBalance_pkey" PRIMARY KEY ("chainId","tokenAddress","wallet")
);

CREATE TABLE "HolderSnapshot" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "tokenAddress" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "holderCount" INTEGER,
    "top10Concentration" DECIMAL(20,8),
    "top20Concentration" DECIMAL(20,8),
    "completeness" TEXT NOT NULL,
    "source" TEXT NOT NULL,

    CONSTRAINT "HolderSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WalletObservation" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "tokenAddress" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "window" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "netFlow" DECIMAL(78,0) NOT NULL,
    "txHash" TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "logIndex" INTEGER,
    "evidenceJson" JSONB NOT NULL,

    CONSTRAINT "WalletObservation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TokenTransferCursor" (
    "chainId" INTEGER NOT NULL,
    "tokenAddress" TEXT NOT NULL,
    "startBlock" BIGINT NOT NULL,
    "indexedToBlock" BIGINT NOT NULL,
    "coveredFrom" TIMESTAMP(3),
    "coveredTo" TIMESTAMP(3),
    "completeness" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TokenTransferCursor_pkey" PRIMARY KEY ("chainId","tokenAddress")
);

CREATE UNIQUE INDEX "TokenTransfer_chainId_txHash_logIndex_key" ON "TokenTransfer"("chainId", "txHash", "logIndex");
CREATE INDEX "TokenTransfer_chainId_tokenAddress_timestamp_idx" ON "TokenTransfer"("chainId", "tokenAddress", "timestamp");
CREATE INDEX "TokenTransfer_chainId_tokenAddress_fromAddress_timestamp_idx" ON "TokenTransfer"("chainId", "tokenAddress", "fromAddress", "timestamp");
CREATE INDEX "TokenTransfer_chainId_tokenAddress_toAddress_timestamp_idx" ON "TokenTransfer"("chainId", "tokenAddress", "toAddress", "timestamp");
CREATE INDEX "TokenTransfer_chainId_tokenAddress_blockNumber_idx" ON "TokenTransfer"("chainId", "tokenAddress", "blockNumber");
CREATE INDEX "WalletTokenBalance_chainId_tokenAddress_balance_idx" ON "WalletTokenBalance"("chainId", "tokenAddress", "balance");
CREATE UNIQUE INDEX "HolderSnapshot_chainId_tokenAddress_capturedAt_key" ON "HolderSnapshot"("chainId", "tokenAddress", "capturedAt");
CREATE INDEX "HolderSnapshot_chainId_tokenAddress_capturedAt_idx" ON "HolderSnapshot"("chainId", "tokenAddress", "capturedAt");
CREATE INDEX "WalletObservation_chainId_tokenAddress_classification_observedAt_idx" ON "WalletObservation"("chainId", "tokenAddress", "classification", "observedAt");
CREATE INDEX "WalletObservation_chainId_tokenAddress_wallet_observedAt_idx" ON "WalletObservation"("chainId", "tokenAddress", "wallet", "observedAt");
