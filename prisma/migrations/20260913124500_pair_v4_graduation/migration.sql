-- Additive V4 graduation sidecar. Generated offline with:
--   prisma migrate diff --from-schema <07c2613 schema> --to-schema prisma/schema.prisma --script
-- Does not alter Pair.ammPool, drop tables, or rewrite trades.

-- CreateTable
CREATE TABLE "PairV4Graduation" (
    "pairId" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "hook" TEXT NOT NULL,
    "locker" TEXT NOT NULL,
    "fee" INTEGER NOT NULL,
    "tickSpacing" INTEGER NOT NULL,
    "currency0" TEXT,
    "currency1" TEXT,
    "sqrtPriceX96" TEXT,
    "tickLower" INTEGER,
    "tickUpper" INTEGER,
    "liquidity" TEXT,
    "baseAmount" DECIMAL(78,0),
    "quoteAmount" DECIMAL(78,0),
    "dustBase" DECIMAL(78,0),
    "dustQuote" DECIMAL(78,0),
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "txHash" TEXT NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PairV4Graduation_pkey" PRIMARY KEY ("pairId")
);

-- CreateIndex
CREATE INDEX "PairV4Graduation_poolId_idx" ON "PairV4Graduation"("poolId");

-- CreateIndex
CREATE INDEX "PairV4Graduation_locker_idx" ON "PairV4Graduation"("locker");

-- CreateIndex
CREATE INDEX "PairV4Graduation_hook_idx" ON "PairV4Graduation"("hook");

-- AddForeignKey
ALTER TABLE "PairV4Graduation" ADD CONSTRAINT "PairV4Graduation_pairId_fkey" FOREIGN KEY ("pairId") REFERENCES "Pair"("pairId") ON DELETE CASCADE ON UPDATE CASCADE;
