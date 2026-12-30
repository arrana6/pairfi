-- Agents application storage only. Apply to AGENTS_DATABASE_URL.
-- CreateTable
CREATE TABLE "AgentOwnerRuntime" (
    "ownerId" TEXT NOT NULL,
    "lastManualRunAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentOwnerRuntime_pkey" PRIMARY KEY ("ownerId")
);

-- CreateTable
CREATE TABLE "AgentNotification" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "suggestionId" TEXT NOT NULL,
    "subjectRef" TEXT NOT NULL,
    "market" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "deepLink" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentNotificationPreference" (
    "ownerId" TEXT NOT NULL,
    "verifiedEmail" TEXT,
    "emailEnabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentNotificationPreference_pkey" PRIMARY KEY ("ownerId")
);

-- CreateTable
CREATE TABLE "AgentEmailDelivery" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "claimToken" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentEmailDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentNotification_suggestionId_key" ON "AgentNotification"("suggestionId");

-- CreateIndex
CREATE INDEX "AgentNotification_ownerId_createdAt_idx" ON "AgentNotification"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentNotification_ownerId_readAt_idx" ON "AgentNotification"("ownerId", "readAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentEmailDelivery_notificationId_key" ON "AgentEmailDelivery"("notificationId");

-- CreateIndex
CREATE INDEX "AgentEmailDelivery_status_nextAttemptAt_idx" ON "AgentEmailDelivery"("status", "nextAttemptAt");
