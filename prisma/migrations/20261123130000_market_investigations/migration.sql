-- Additive read-only investigation records for the agents database.
-- Does not alter DiscoveredSwap, DiscoveryIndexerState, AgentRun, Token, or Pair.
-- Do not apply this file to production from the evidence-engine worktree.
-- Reverse:
--   DROP TABLE "MarketInvestigationEvidence";
--   DROP TABLE "MarketMonitoringRule";
--   DROP TABLE "MarketInvestigation";

CREATE TABLE "MarketInvestigation" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "chainId" INTEGER NOT NULL,
    "venueId" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "windowEnd" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "reportJson" JSONB NOT NULL,

    CONSTRAINT "MarketInvestigation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MarketInvestigationEvidence" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "evidenceKey" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "recordJson" JSONB NOT NULL,

    CONSTRAINT "MarketInvestigationEvidence_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MarketMonitoringRule" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "venueId" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "thresholdBps" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketMonitoringRule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MarketInvestigation_ownerId_idempotencyKey_key" ON "MarketInvestigation"("ownerId", "idempotencyKey");
CREATE INDEX "MarketInvestigation_ownerId_createdAt_idx" ON "MarketInvestigation"("ownerId", "createdAt");
CREATE INDEX "MarketInvestigation_chainId_venueId_poolId_createdAt_idx" ON "MarketInvestigation"("chainId", "venueId", "poolId", "createdAt");
CREATE UNIQUE INDEX "MarketInvestigationEvidence_investigationId_evidenceKey_key" ON "MarketInvestigationEvidence"("investigationId", "evidenceKey");
CREATE INDEX "MarketMonitoringRule_ownerId_createdAt_idx" ON "MarketMonitoringRule"("ownerId", "createdAt");
CREATE INDEX "MarketMonitoringRule_ownerId_chainId_venueId_poolId_idx" ON "MarketMonitoringRule"("ownerId", "chainId", "venueId", "poolId");

ALTER TABLE "MarketInvestigationEvidence" ADD CONSTRAINT "MarketInvestigationEvidence_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "MarketInvestigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
