-- Additive: record which PairFiFactory the indexer is following so a 46630 redeploy
-- cannot mix legacy PFTL rows with the new protocol. No DROP of application tables.

ALTER TABLE "IndexerState" ADD COLUMN "factory" TEXT NOT NULL DEFAULT '';
