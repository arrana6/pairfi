-- Transfer storage only. Apply to TRANSFER_DATABASE_URL.
-- AlterTable
ALTER TABLE "TokenTransferCursor" ADD COLUMN     "historyComplete" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "indexedBlockHash" TEXT;
