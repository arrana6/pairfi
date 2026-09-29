-- Additive application tables for DYOR transfer facts and PairFi Agents V1.
-- Does not alter Token, Pair, Trade, Holder, or discovery market tables.
-- Reverse:
--   DROP TABLE "AgentPairProposal";
--   DROP TABLE "AgentSuggestion";
--   DROP TYPE "AgentApprovalMode";
--   DROP TYPE "AgentProposalStatus";
--   DROP TYPE "AgentSuggestionStatus";
--   DROP TYPE "AgentKind";
--   DROP TABLE "TokenTransferCursor";
--   DROP TABLE "WalletObservation";
--   DROP TABLE "HolderSnapshot";
--   DROP TABLE "WalletTokenBalance";
--   DROP TABLE "TokenTransfer";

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

CREATE TYPE "AgentKind" AS ENUM ('PAIR_SCOUT', 'DYOR', 'PAIR_BUILDER');
CREATE TYPE "AgentSuggestionStatus" AS ENUM ('SUGGESTED', 'REVIEWING', 'APPROVED', 'REJECTED', 'EXPIRED', 'NOT_ELIGIBLE', 'AWAITING_CREATOR', 'CREATED');
CREATE TYPE "AgentProposalStatus" AS ENUM ('PROPOSED', 'ELIGIBILITY_CHECKED', 'AWAITING_APPROVAL', 'APPROVED', 'REJECTED', 'AWAITING_CREATOR', 'READY_TO_CREATE', 'CREATED', 'EXPIRED');
CREATE TYPE "AgentApprovalMode" AS ENUM ('HUMAN_REVIEW', 'AUTO_APPROVE');

CREATE TABLE "AgentSuggestion" (
    "id" TEXT NOT NULL,
    "agentType" "AgentKind" NOT NULL,
    "baseToken" TEXT NOT NULL,
    "baseSymbol" TEXT NOT NULL,
    "quoteAsset" TEXT NOT NULL,
    "quoteSymbol" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "confidence" INTEGER NOT NULL,
    "confidenceLabel" TEXT NOT NULL,
    "rationale" JSONB NOT NULL,
    "signalData" JSONB NOT NULL,
    "status" "AgentSuggestionStatus" NOT NULL,
    "eligibility" TEXT NOT NULL,
    "eligibilityReason" TEXT,
    "creator" TEXT NOT NULL,
    "pairId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgentSuggestion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentPairProposal" (
    "id" TEXT NOT NULL,
    "suggestionId" TEXT,
    "sourceAgent" "AgentKind" NOT NULL,
    "sourceSignals" JSONB NOT NULL,
    "baseToken" TEXT NOT NULL,
    "baseSymbol" TEXT NOT NULL,
    "quoteAsset" TEXT NOT NULL,
    "quoteSymbol" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" "AgentProposalStatus" NOT NULL,
    "approvalPolicy" "AgentApprovalMode" NOT NULL,
    "approvedBy" TEXT,
    "rejectedBy" TEXT,
    "rejectionReason" TEXT,
    "eligibility" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "executedTxHash" TEXT,
    "executedPairId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgentPairProposal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentSuggestion_status_expiresAt_idx" ON "AgentSuggestion"("status", "expiresAt");
CREATE INDEX "AgentSuggestion_creator_idx" ON "AgentSuggestion"("creator");
CREATE INDEX "AgentSuggestion_baseToken_quoteAsset_idx" ON "AgentSuggestion"("baseToken", "quoteAsset");
CREATE INDEX "AgentPairProposal_status_createdAt_idx" ON "AgentPairProposal"("status", "createdAt");
CREATE INDEX "AgentPairProposal_baseToken_quoteAsset_idx" ON "AgentPairProposal"("baseToken", "quoteAsset");
CREATE INDEX "AgentPairProposal_suggestionId_idx" ON "AgentPairProposal"("suggestionId");
ALTER TABLE "AgentPairProposal" ADD CONSTRAINT "AgentPairProposal_suggestionId_fkey" FOREIGN KEY ("suggestionId") REFERENCES "AgentSuggestion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
