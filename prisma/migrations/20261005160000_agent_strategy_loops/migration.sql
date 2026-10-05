-- Persistent strategy agents. Does not alter Token, Pair, Trade, or market rows.
-- Reverse:
--   DROP TABLE "AgentActivity";
--   DROP TABLE "AgentSignal";
--   DROP TABLE "AgentRun";
--   DROP TABLE "AgentDefinition";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "runId";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "definitionId";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "suggestedAction";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "subjectRef";
--   ALTER TABLE "AgentSuggestion" DROP COLUMN "subjectKind";
--   DROP TYPE "AgentActivityType";
--   DROP TYPE "AgentSuggestedAction";
--   DROP TYPE "AgentSubjectKind";
--   DROP TYPE "AgentRunStatus";
--   DROP TYPE "AgentLoopStatus";

CREATE TYPE "AgentLoopStatus" AS ENUM ('ACTIVE', 'PAUSED');
CREATE TYPE "AgentRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');
CREATE TYPE "AgentSubjectKind" AS ENUM ('TOKEN', 'PAIR', 'POOL', 'WALLET', 'RELATIONSHIP');
CREATE TYPE "AgentSuggestedAction" AS ENUM ('WATCH', 'INVESTIGATE', 'AVOID', 'OPPORTUNITY', 'PROPOSE_PAIR');
CREATE TYPE "AgentActivityType" AS ENUM (
  'AGENT_CREATED',
  'RUN_STARTED',
  'RUN_COMPLETED',
  'RUN_FAILED',
  'SIGNAL_FOUND',
  'SUGGESTION_CREATED',
  'PAIR_PROPOSAL_CREATED',
  'AGENT_PAUSED',
  'AGENT_RESUMED'
);

ALTER TABLE "AgentSuggestion" ADD COLUMN "subjectKind" "AgentSubjectKind" NOT NULL DEFAULT 'RELATIONSHIP';
ALTER TABLE "AgentSuggestion" ADD COLUMN "subjectRef" TEXT NOT NULL DEFAULT '';
ALTER TABLE "AgentSuggestion" ADD COLUMN "suggestedAction" "AgentSuggestedAction" NOT NULL DEFAULT 'OPPORTUNITY';
ALTER TABLE "AgentSuggestion" ADD COLUMN "definitionId" TEXT;
ALTER TABLE "AgentSuggestion" ADD COLUMN "runId" TEXT;

CREATE INDEX "AgentSuggestion_definitionId_subjectKind_idx" ON "AgentSuggestion"("definitionId", "subjectKind");
CREATE INDEX "AgentSuggestion_runId_idx" ON "AgentSuggestion"("runId");

CREATE TABLE "AgentDefinition" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "strategyType" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "compiled" JSONB NOT NULL,
    "schedule" TEXT NOT NULL,
    "status" "AgentLoopStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgentDefinition_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentRun" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "status" "AgentRunStatus" NOT NULL,
    "trigger" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL,
    "scheduledFor" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "scannedCount" INTEGER NOT NULL DEFAULT 0,
    "signalCount" INTEGER NOT NULL DEFAULT 0,
    "suggestionCount" INTEGER NOT NULL DEFAULT 0,
    "proposalCount" INTEGER NOT NULL DEFAULT 0,
    "missedIntervals" INTEGER NOT NULL DEFAULT 0,
    "errorSummary" TEXT,
    "suggestionIds" JSONB NOT NULL,
    "proposalIds" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgentRun_pkey" PRIMARY KEY ("id")
);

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

CREATE TABLE "AgentActivity" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "runId" TEXT,
    "type" "AgentActivityType" NOT NULL,
    "summary" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentActivity_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentDefinition_status_nextRunAt_idx" ON "AgentDefinition"("status", "nextRunAt");
CREATE UNIQUE INDEX "AgentRun_agentId_idempotencyKey_key" ON "AgentRun"("agentId", "idempotencyKey");
CREATE INDEX "AgentRun_agentId_status_idx" ON "AgentRun"("agentId", "status");
CREATE INDEX "AgentRun_status_nextAttemptAt_idx" ON "AgentRun"("status", "nextAttemptAt");
CREATE INDEX "AgentSignal_runId_type_idx" ON "AgentSignal"("runId", "type");
CREATE INDEX "AgentSignal_agentId_observedAt_idx" ON "AgentSignal"("agentId", "observedAt");
CREATE INDEX "AgentActivity_agentId_createdAt_idx" ON "AgentActivity"("agentId", "createdAt");
CREATE INDEX "AgentActivity_runId_idx" ON "AgentActivity"("runId");

ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentSignal" ADD CONSTRAINT "AgentSignal_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentSignal" ADD CONSTRAINT "AgentSignal_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentActivity" ADD CONSTRAINT "AgentActivity_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentActivity" ADD CONSTRAINT "AgentActivity_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
