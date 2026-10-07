-- Additive strategy execution fields on the canonical agent tables.
-- Does not recreate AgentDefinition, AgentRun, or AgentActivity.
-- Does not alter Token, Pair, Trade, or market rows.
-- Reverse:
--   DROP TABLE "AgentSignal";
--   ALTER TABLE "AgentActivity" DROP COLUMN "payload";
--   ALTER TABLE "AgentActivity" DROP COLUMN "summary";
--   ALTER TABLE "AgentActivity" DROP COLUMN "runId";
--   ALTER TABLE "AgentRun" DROP COLUMN "proposalIds";
--   ALTER TABLE "AgentRun" DROP COLUMN "suggestionIds";
--   ALTER TABLE "AgentRun" DROP COLUMN "missedIntervals";
--   ALTER TABLE "AgentRun" DROP COLUMN "proposalCount";
--   ALTER TABLE "AgentRun" DROP COLUMN "suggestionCount";
--   ALTER TABLE "AgentRun" DROP COLUMN "signalCount";
--   ALTER TABLE "AgentRun" DROP COLUMN "scannedCount";
--   ALTER TABLE "AgentRun" DROP COLUMN "endedAt";
--   ALTER TABLE "AgentRun" DROP COLUMN "nextAttemptAt";
--   ALTER TABLE "AgentRun" DROP COLUMN "scheduledFor";
--   ALTER TABLE "AgentRun" DROP COLUMN "maxAttempts";
--   ALTER TABLE "AgentRun" DROP COLUMN "attempt";
--   ALTER TABLE "AgentRun" DROP COLUMN "idempotencyKey";
--   ALTER TABLE "AgentRun" DROP COLUMN "trigger";
--   ALTER TABLE "AgentRun" DROP COLUMN "updatedAt";
--   ALTER TABLE "AgentRun" DROP COLUMN "createdAt";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "runId";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "definitionId";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "suggestedAction";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "subjectRef";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "subjectKind";
--   DROP TYPE "AgentSuggestedAction";
--   DROP TYPE "AgentSubjectKind";

CREATE TYPE "AgentSubjectKind" AS ENUM ('TOKEN', 'PAIR', 'POOL', 'WALLET', 'RELATIONSHIP');
CREATE TYPE "AgentSuggestedAction" AS ENUM ('WATCH', 'INVESTIGATE', 'AVOID', 'OPPORTUNITY', 'PROPOSE_PAIR');

ALTER TYPE "AgentRunStatus" ADD VALUE 'QUEUED';
ALTER TYPE "AgentRunStatus" ADD VALUE 'CANCELLED';
ALTER TYPE "AgentActivityKind" ADD VALUE 'RUN_FAILED';
ALTER TYPE "AgentActivityKind" ADD VALUE 'SIGNAL_FOUND';

ALTER TABLE "AgentSuggestion" ADD COLUMN "subjectKind" "AgentSubjectKind" NOT NULL DEFAULT 'RELATIONSHIP';
ALTER TABLE "AgentSuggestion" ADD COLUMN "subjectRef" TEXT NOT NULL DEFAULT '';
ALTER TABLE "AgentSuggestion" ADD COLUMN "suggestedAction" "AgentSuggestedAction" NOT NULL DEFAULT 'OPPORTUNITY';
ALTER TABLE "AgentSuggestion" ADD COLUMN "definitionId" TEXT;
ALTER TABLE "AgentSuggestion" ADD COLUMN "runId" TEXT;

CREATE INDEX "AgentSuggestion_definitionId_subjectKind_idx" ON "AgentSuggestion"("definitionId", "subjectKind");
CREATE INDEX "AgentSuggestion_runId_idx" ON "AgentSuggestion"("runId");
CREATE INDEX "AgentDefinition_enabled_nextRunAt_idx" ON "AgentDefinition"("enabled", "nextRunAt");

ALTER TABLE "AgentRun" ADD COLUMN "trigger" TEXT NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "AgentRun" ADD COLUMN "idempotencyKey" TEXT NOT NULL DEFAULT gen_random_uuid()::text;
ALTER TABLE "AgentRun" ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentRun" ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "AgentRun" ADD COLUMN "scheduledFor" TIMESTAMP(3);
ALTER TABLE "AgentRun" ADD COLUMN "nextAttemptAt" TIMESTAMP(3);
ALTER TABLE "AgentRun" ADD COLUMN "endedAt" TIMESTAMP(3);
ALTER TABLE "AgentRun" ADD COLUMN "scannedCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentRun" ADD COLUMN "signalCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentRun" ADD COLUMN "suggestionCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentRun" ADD COLUMN "proposalCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentRun" ADD COLUMN "missedIntervals" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentRun" ADD COLUMN "suggestionIds" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "AgentRun" ADD COLUMN "proposalIds" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "AgentRun" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "AgentRun" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "AgentRun" ALTER COLUMN "metadata" SET DEFAULT '{}';

CREATE UNIQUE INDEX "AgentRun_agentId_idempotencyKey_key" ON "AgentRun"("agentId", "idempotencyKey");
CREATE INDEX "AgentRun_agentId_status_idx" ON "AgentRun"("agentId", "status");
CREATE INDEX "AgentRun_status_nextAttemptAt_idx" ON "AgentRun"("status", "nextAttemptAt");

CREATE TABLE "AgentSignal" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" DOUBLE PRECISION,
    "normalizedScore" INTEGER NOT NULL,
    "weight" INTEGER NOT NULL,
    "available" BOOLEAN NOT NULL,
    "evidence" JSONB NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL,
    "subjectRef" TEXT NOT NULL,
    CONSTRAINT "AgentSignal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentSignal_runId_type_idx" ON "AgentSignal"("runId", "type");
CREATE INDEX "AgentSignal_agentId_observedAt_idx" ON "AgentSignal"("agentId", "observedAt");

ALTER TABLE "AgentSignal" ADD CONSTRAINT "AgentSignal_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentSignal" ADD CONSTRAINT "AgentSignal_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AgentActivity" ADD COLUMN "runId" TEXT;
ALTER TABLE "AgentActivity" ADD COLUMN "summary" TEXT NOT NULL DEFAULT '';
ALTER TABLE "AgentActivity" ADD COLUMN "payload" JSONB NOT NULL DEFAULT '{}';

CREATE INDEX "AgentActivity_runId_idx" ON "AgentActivity"("runId");
ALTER TABLE "AgentActivity" ADD CONSTRAINT "AgentActivity_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
