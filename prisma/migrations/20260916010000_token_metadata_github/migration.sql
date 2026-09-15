-- Additive optional GitHub URL on existing TokenMetadata. No DROP / rewrite.

-- AlterTable
ALTER TABLE "TokenMetadata" ADD COLUMN "github" TEXT;
