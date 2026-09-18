-- Additive V4 trade venue + optional PoolManager metadata.
-- Does not rewrite CURVE/AMM rows, drop columns, or alter Pair / Holder / PFTL.

-- AlterEnum
ALTER TYPE "TradeVenue" ADD VALUE 'V4';

-- AlterTable
ALTER TABLE "Trade" ADD COLUMN "poolId" TEXT;
ALTER TABLE "Trade" ADD COLUMN "poolFeePips" INTEGER;
