-- Additive indexes for homepage ranking and search. No table resets.

CREATE INDEX IF NOT EXISTS "DiscoveredMarket_chainId_lastSwapAt_idx" ON "DiscoveredMarket"("chainId", "lastSwapAt" DESC);
CREATE INDEX IF NOT EXISTS "DiscoveredMarket_chainId_liquidityUsd_idx" ON "DiscoveredMarket"("chainId", "liquidityUsd" DESC);
CREATE INDEX IF NOT EXISTS "DiscoveredMarket_chainId_tradeCount_idx" ON "DiscoveredMarket"("chainId", "tradeCount" DESC);
