-- Durable monitoring-worker lease + idempotent evaluation records.
-- Target ONLY pairfi_evidence_dev (INTELLIGENCE_DATABASE_URL).
-- Do NOT apply to Discovery (pairfi / pairfi_discovery), Native, Agents, Preview, or production
-- from an unapproved window. This sprint commits source only; do not run migrate deploy here.
-- Reverse:
--   DROP TABLE "MarketMonitoringEvaluation";
--   DROP TABLE "MarketMonitoringWorkerLease";

CREATE TABLE "MarketMonitoringWorkerLease" (
    "id" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "leaseUntil" TIMESTAMP(3) NOT NULL,
    "batchSize" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketMonitoringWorkerLease_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MarketMonitoringWorkerLease_leaseUntil_idx" ON "MarketMonitoringWorkerLease"("leaseUntil");

CREATE TABLE "MarketMonitoringEvaluation" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "triggered" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "freshnessOk" BOOLEAN NOT NULL,
    "coverageOk" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketMonitoringEvaluation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MarketMonitoringEvaluation_ownerId_ruleId_investigationId_key"
  ON "MarketMonitoringEvaluation"("ownerId", "ruleId", "investigationId");
CREATE INDEX "MarketMonitoringEvaluation_ownerId_createdAt_idx"
  ON "MarketMonitoringEvaluation"("ownerId", "createdAt");
CREATE INDEX "MarketMonitoringEvaluation_ruleId_createdAt_idx"
  ON "MarketMonitoringEvaluation"("ruleId", "createdAt");
