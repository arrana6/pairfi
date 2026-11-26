-- pairfi_discovery raw-swap identity.
-- Run as pairfi_app after pairfi_discovery_canonical.sql. Do not run on native.
-- DiscoveredSwap.id has no foreign keys. Public swap reads use marketId, txHash,
-- and logIndex. Rewriting id invalidates any client cursor that stored the old
-- txHash:logIndex value; clients refetch. Rollback is the commented block at
-- the bottom and is valid only before a second chain inserts the same tx+log.
--
-- The old unique is dropped only after this transaction proves every row has a
-- market chain, no mismatch, and no duplicate (chainId, txHash, logIndex).
-- prisma/schema.prisma already describes that end state and does not drop the
-- index itself. Run this script before any schema sync. Until it commits, the
-- live database is intentionally stricter than the Prisma schema.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public."DiscoveredSwap"') IS NULL OR to_regclass('public."DiscoveredMarket"') IS NULL THEN
    RAISE EXCEPTION 'Discovery swap tables are absent. Refusing to rewrite identity.';
  END IF;

  UPDATE "DiscoveredSwap" AS swap
  SET "chainId" = market."chainId"
  FROM "DiscoveredMarket" AS market
  WHERE swap."marketId" = market.id
    AND swap."chainId" IS NULL;

  IF EXISTS (
    SELECT 1
    FROM "DiscoveredSwap" AS swap
    LEFT JOIN "DiscoveredMarket" AS market ON market.id = swap."marketId"
    WHERE swap."chainId" IS NULL
       OR market.id IS NULL
       OR swap."chainId" <> market."chainId"
  ) THEN
    RAISE EXCEPTION 'DiscoveredSwap chain backfill is incomplete or inconsistent.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "DiscoveredSwap"
    GROUP BY "chainId", "txHash", "logIndex"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'DiscoveredSwap chain identity is not unique.';
  END IF;

  EXECUTE 'ALTER TABLE "DiscoveredSwap" ALTER COLUMN "chainId" SET NOT NULL';

  UPDATE "DiscoveredSwap"
  SET id = "chainId"::text || ':' || "txHash" || ':' || "logIndex"::text
  WHERE id IS DISTINCT FROM "chainId"::text || ':' || "txHash" || ':' || "logIndex"::text;

  IF EXISTS (
    SELECT 1
    FROM "DiscoveredSwap" AS swap
    JOIN "DiscoveredMarket" AS market ON market.id = swap."marketId"
    WHERE swap."chainId" <> market."chainId"
       OR swap.id IS DISTINCT FROM swap."chainId"::text || ':' || swap."txHash" || ':' || swap."logIndex"::text
  ) THEN
    RAISE EXCEPTION 'DiscoveredSwap replacement identity failed verification.';
  END IF;

  EXECUTE 'DROP INDEX IF EXISTS "DiscoveredSwap_txHash_logIndex_key"';
END $$;

COMMIT;

-- Rollback, only before any cross-chain row uses the same txHash and logIndex:
-- BEGIN;
-- CREATE UNIQUE INDEX "DiscoveredSwap_txHash_logIndex_key" ON "DiscoveredSwap"("txHash", "logIndex");
-- ALTER TABLE "DiscoveredSwap" ALTER COLUMN "chainId" DROP NOT NULL;
-- UPDATE "DiscoveredSwap" SET id = "txHash" || ':' || "logIndex"::text;
-- COMMIT;
