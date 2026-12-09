-- Paper trading tables for trade-copilot and autonomous-trader.
-- APPLY ONLY to a disposable database named pairfi_agents_runtime_test.
-- pairfi_agents is intentionally NOT in this phase's allowlist.
-- Add it later only with a separate approval, by extending the IN list below.
-- Do not put this file in prisma/migrations. That folder is a shared history
-- and scripts/hosted-migrate.mjs would apply it through DATABASE_URL.

DO $$
BEGIN
  IF current_database() NOT IN ('pairfi_agents_runtime_test') THEN
    RAISE EXCEPTION 'paper migration refused for database %', current_database();
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaperTradeStatus') THEN
    CREATE TYPE "PaperTradeStatus" AS ENUM ('PROPOSED', 'SIMULATED', 'REJECTED', 'CANCELLED', 'EXPIRED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PaperAuthorizationStatus') THEN
    CREATE TYPE "PaperAuthorizationStatus" AS ENUM ('ACTIVE', 'PAUSED', 'STOPPED', 'HALTED', 'EXPIRED', 'SUPERSEDED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "PaperConsent" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "bundleVersion" TEXT NOT NULL,
  "documents" JSONB NOT NULL,
  "acknowledgements" JSONB NOT NULL,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaperConsent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PaperConsent_ownerId_acceptedAt_idx" ON "PaperConsent"("ownerId", "acceptedAt");

CREATE TABLE IF NOT EXISTS "PaperStrategyAuthorization" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "strategyVersion" INTEGER NOT NULL,
  "policyVersion" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "PaperAuthorizationStatus" NOT NULL,
  "policy" JSONB NOT NULL,
  "allocatedUsdMicro" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consentId" TEXT NOT NULL,
  "haltCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaperStrategyAuthorization_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PaperStrategyAuthorization_ownerId_slug_status_idx" ON "PaperStrategyAuthorization"("ownerId", "slug", "status");

CREATE TABLE IF NOT EXISTS "PaperAccount" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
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
  CONSTRAINT "PaperAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaperAccount_authorizationId_key" ON "PaperAccount"("authorizationId");
CREATE INDEX IF NOT EXISTS "PaperAccount_ownerId_idx" ON "PaperAccount"("ownerId");

CREATE TABLE IF NOT EXISTS "PaperPosition" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "tokenAddress" TEXT NOT NULL,
  "poolId" TEXT NOT NULL,
  "quantityRaw" TEXT NOT NULL,
  "costUsdMicro" TEXT NOT NULL,
  "markPrice1e18" TEXT NOT NULL,
  "baseDecimals" INTEGER NOT NULL,
  CONSTRAINT "PaperPosition_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaperPosition_accountId_poolId_key" ON "PaperPosition"("accountId", "poolId");
CREATE INDEX IF NOT EXISTS "PaperPosition_accountId_tokenAddress_idx" ON "PaperPosition"("accountId", "tokenAddress");

CREATE TABLE IF NOT EXISTS "PaperCopilotProposal" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "poolId" TEXT NOT NULL,
  "tokenAddress" TEXT NOT NULL,
  "side" TEXT NOT NULL,
  "notionalUsdMicro" TEXT,
  "rationale" TEXT NOT NULL,
  "status" "PaperTradeStatus" NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "intentId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaperCopilotProposal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PaperCopilotProposal_ownerId_createdAt_idx" ON "PaperCopilotProposal"("ownerId", "createdAt");

CREATE TABLE IF NOT EXISTS "PaperTradeIntent" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "authorizationId" TEXT,
  "slug" TEXT NOT NULL,
  "poolId" TEXT NOT NULL,
  "tokenAddress" TEXT NOT NULL,
  "side" TEXT NOT NULL,
  "status" "PaperTradeStatus" NOT NULL,
  "settlementKind" TEXT NOT NULL,
  "executionRequested" TEXT NOT NULL,
  "notionalUsdMicro" TEXT,
  "amountOutRaw" TEXT,
  "rejectionCode" TEXT,
  "rejectionReason" TEXT,
  "eligibilityVerdict" TEXT,
  "eligibilityReasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "simulatedFillRef" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaperTradeIntent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaperTradeIntent_ownerId_idempotencyKey_key" ON "PaperTradeIntent"("ownerId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "PaperTradeIntent_ownerId_createdAt_idx" ON "PaperTradeIntent"("ownerId", "createdAt");

CREATE TABLE IF NOT EXISTS "PaperActivity" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "authorizationId" TEXT,
  "intentId" TEXT,
  "kind" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaperActivity_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PaperActivity_ownerId_createdAt_idx" ON "PaperActivity"("ownerId", "createdAt");

-- One live authorization per owner and strategy. The memory store enforces the
-- same rule in process. PostgreSQL still needs this constraint.
CREATE UNIQUE INDEX IF NOT EXISTS "PaperStrategyAuthorization_one_active"
  ON "PaperStrategyAuthorization"("ownerId", "slug")
  WHERE "status" = 'ACTIVE';
