-- Additive index for new-market ordering by on-chain creation block.

CREATE INDEX "DiscoveredMarket_chainId_createdBlock_idx" ON "DiscoveredMarket"("chainId", "createdBlock" DESC);
