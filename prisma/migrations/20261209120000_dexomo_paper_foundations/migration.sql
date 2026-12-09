-- CreateEnum
CREATE TYPE "TradingExperience" AS ENUM ('MANUAL', 'AGENT', 'AUTOPILOT');

-- CreateEnum
CREATE TYPE "StrategyRunStatus" AS ENUM ('ACTIVE', 'PAUSED', 'STOPPED', 'HALTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "TradeIntentStatus" AS ENUM ('SIMULATED', 'REJECTED');

-- CreateEnum
CREATE TYPE "TradeIntentSide" AS ENUM ('BUY', 'SELL');

-- CreateEnum
CREATE TYPE "SettlementKind" AS ENUM ('PAPER_SIMULATION');

-- CreateEnum
CREATE TYPE "EligibilityVerdict" AS ENUM ('ELIGIBLE', 'INELIGIBLE', 'UNKNOWN', 'STALE');

-- CreateEnum
CREATE TYPE "AgentProposalStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED', 'EXPIRED');

-- CreateTable
CREATE TABLE "TradingNonce" (
    "nonce" TEXT NOT NULL,
    "wallet" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TradingNonce_pkey" PRIMARY KEY ("nonce")
);

-- CreateTable
CREATE TABLE "TradingSession" (
    "id" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userAgent" TEXT,
    "ip" TEXT,

    CONSTRAINT "TradingSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsentRecord" (
    "id" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "bundleVersion" TEXT NOT NULL,
    "documents" JSONB NOT NULL,
    "acknowledgements" JSONB NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "ConsentRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StrategyAuthorization" (
    "id" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "strategyId" TEXT NOT NULL,
    "strategyVersion" INTEGER NOT NULL,
    "experience" "TradingExperience" NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "status" "StrategyRunStatus" NOT NULL,
    "policy" JSONB NOT NULL,
    "allocatedUsdMicro" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consentRecordId" TEXT NOT NULL,
    "haltCode" TEXT,
    "protectiveExitIntentId" TEXT,
    "pausedAt" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "StrategyAuthorization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaperAccount" (
    "id" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "authorizationId" TEXT NOT NULL,
    "cashUsdMicro" TEXT NOT NULL,
    "allocatedUsdMicro" TEXT NOT NULL,
    "highWaterUsdMicro" TEXT NOT NULL,
    "dayStartUsdMicro" TEXT NOT NULL,
    "dayStartDate" TEXT NOT NULL,
    "realizedPnlUsdMicro" TEXT NOT NULL,
    "lastEntryAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaperAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaperPosition" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "pairId" TEXT NOT NULL,
    "quantityRaw" TEXT NOT NULL,
    "costUsdMicro" TEXT NOT NULL,
    "markPrice1e18" TEXT NOT NULL,
    "baseDecimals" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaperPosition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TradeIntent" (
    "id" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "authorizationId" TEXT,
    "experience" "TradingExperience" NOT NULL,
    "strategyId" TEXT,
    "strategyVersion" INTEGER,
    "pairId" TEXT NOT NULL,
    "side" "TradeIntentSide" NOT NULL,
    "status" "TradeIntentStatus" NOT NULL,
    "settlementKind" "SettlementKind" NOT NULL DEFAULT 'PAPER_SIMULATION',
    "executionRequested" TEXT NOT NULL,
    "notionalUsdMicro" TEXT,
    "quantityRaw" TEXT,
    "amountOutRaw" TEXT,
    "proceedsUsdMicro" TEXT,
    "rejectionCode" TEXT,
    "rejectionReason" TEXT,
    "eligibilityVersion" TEXT,
    "eligibilityVerdict" "EligibilityVerdict",
    "eligibilityReasons" TEXT[],
    "simulatedFillRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TradeIntent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityEvent" (
    "id" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "authorizationId" TEXT,
    "intentId" TEXT,
    "kind" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentProposal" (
    "id" TEXT NOT NULL,
    "wallet" TEXT NOT NULL,
    "authorizationId" TEXT NOT NULL,
    "pairId" TEXT NOT NULL,
    "side" "TradeIntentSide" NOT NULL,
    "notionalUsdMicro" TEXT,
    "quantityRaw" TEXT,
    "fullPosition" BOOLEAN NOT NULL DEFAULT false,
    "rationale" TEXT NOT NULL,
    "eligibilityVerdict" "EligibilityVerdict" NOT NULL,
    "eligibilityReasons" TEXT[],
    "status" "AgentProposalStatus" NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "intentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentProposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TradingSession_wallet_idx" ON "TradingSession"("wallet");

-- CreateIndex
CREATE INDEX "ConsentRecord_wallet_acceptedAt_idx" ON "ConsentRecord"("wallet", "acceptedAt");

-- CreateIndex
CREATE INDEX "StrategyAuthorization_wallet_status_idx" ON "StrategyAuthorization"("wallet", "status");

-- CreateIndex
CREATE INDEX "StrategyAuthorization_wallet_strategyId_idx" ON "StrategyAuthorization"("wallet", "strategyId");

-- CreateIndex
CREATE UNIQUE INDEX "PaperAccount_authorizationId_key" ON "PaperAccount"("authorizationId");

-- CreateIndex
CREATE INDEX "PaperAccount_wallet_idx" ON "PaperAccount"("wallet");

-- CreateIndex
CREATE UNIQUE INDEX "PaperPosition_accountId_pairId_key" ON "PaperPosition"("accountId", "pairId");

-- CreateIndex
CREATE INDEX "TradeIntent_wallet_createdAt_idx" ON "TradeIntent"("wallet", "createdAt");

-- CreateIndex
CREATE INDEX "TradeIntent_authorizationId_createdAt_idx" ON "TradeIntent"("authorizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TradeIntent_wallet_idempotencyKey_key" ON "TradeIntent"("wallet", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ActivityEvent_wallet_createdAt_idx" ON "ActivityEvent"("wallet", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityEvent_authorizationId_createdAt_idx" ON "ActivityEvent"("authorizationId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentProposal_wallet_createdAt_idx" ON "AgentProposal"("wallet", "createdAt");

-- CreateIndex
CREATE INDEX "AgentProposal_authorizationId_idx" ON "AgentProposal"("authorizationId");

-- AddForeignKey
ALTER TABLE "PaperAccount" ADD CONSTRAINT "PaperAccount_authorizationId_fkey" FOREIGN KEY ("authorizationId") REFERENCES "StrategyAuthorization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaperPosition" ADD CONSTRAINT "PaperPosition_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "PaperAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
