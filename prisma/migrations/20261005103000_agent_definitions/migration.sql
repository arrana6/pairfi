-- Additive application tables for user-created PairFi agents.
-- Does not alter AgentSuggestion, AgentPairProposal, Token, Pair, Trade, or discovery tables.
-- Reverse:
--   DROP TABLE "AgentActivity";
--   DROP TABLE "AgentRun";
--   DROP TABLE "AgentDefinition";
--   DROP TYPE "AgentActivityKind";
--   DROP TYPE "AgentRunStatus";
--   DROP TYPE "AgentSchedulePreset";
--   DROP TYPE "AgentDefinitionTemplate";

CREATE TYPE "AgentDefinitionTemplate" AS ENUM ('NEW_LAUNCH_HUNTER', 'WHALE_WATCHER', 'MOMENTUM_SCOUT', 'RWA_SCOUT', 'PAIR_HUNTER', 'CUSTOM');

CREATE TYPE "AgentSchedulePreset" AS ENUM ('EVERY_5_MINUTES', 'EVERY_15_MINUTES', 'HOURLY', 'EVERY_6_HOURS', 'DAILY');

CREATE TYPE "AgentRunStatus" AS ENUM ('REQUESTED', 'RUNNING', 'COMPLETED', 'FAILED');

CREATE TYPE "AgentActivityKind" AS ENUM ('AGENT_CREATED', 'AGENT_UPDATED', 'AGENT_PAUSED', 'AGENT_RESUMED', 'RUN_STARTED', 'RUN_COMPLETED', 'SUGGESTION_CREATED', 'PROPOSAL_CREATED');

CREATE TABLE "AgentDefinition" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "ownerWallet" TEXT,
    "name" TEXT NOT NULL,
    "template" "AgentDefinitionTemplate" NOT NULL,
    "instructions" TEXT NOT NULL,
    "strategyConfig" JSONB NOT NULL,
    "schedulePreset" "AgentSchedulePreset" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),

    CONSTRAINT "AgentDefinition_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentRun" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "status" "AgentRunStatus" NOT NULL,
    "scannedAssets" INTEGER NOT NULL DEFAULT 0,
    "scannedPools" INTEGER NOT NULL DEFAULT 0,
    "scannedWallets" INTEGER NOT NULL DEFAULT 0,
    "signalsGenerated" INTEGER NOT NULL DEFAULT 0,
    "suggestionsCreated" INTEGER NOT NULL DEFAULT 0,
    "errorSummary" TEXT,
    "metadata" JSONB NOT NULL,

    CONSTRAINT "AgentRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentActivity" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "kind" "AgentActivityKind" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB NOT NULL,

    CONSTRAINT "AgentActivity_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentDefinition_ownerId_updatedAt_idx" ON "AgentDefinition"("ownerId", "updatedAt");

CREATE INDEX "AgentRun_agentId_startedAt_idx" ON "AgentRun"("agentId", "startedAt");

CREATE INDEX "AgentActivity_agentId_createdAt_idx" ON "AgentActivity"("agentId", "createdAt");

ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AgentActivity" ADD CONSTRAINT "AgentActivity_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AgentDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
