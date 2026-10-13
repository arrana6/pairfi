-- Discovery /home: exact per-pair counts and canonical pool selection.
-- No partial predicate: both All and protocol-filtered reads need every peer.
-- Apply only to the Discovery database after explicit deployment authorization.
-- CONCURRENTLY must run outside a transaction. Verify indisvalid after applying;
-- if an interrupted build leaves an invalid index, remove it before retrying.
CREATE INDEX CONCURRENTLY "DiscoveredMarket_pair_lookup_idx"
ON "DiscoveredMarket" ("chainId", "baseAssetId", "quoteAssetId", "venueId");
