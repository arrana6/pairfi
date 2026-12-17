import { prisma } from "@/lib/discovery/db";
import { catalogAsset, catalogMarket } from "./catalog-records";
import { NATIVE_ETH_ADDRESS, USDG_ADDRESS, WETH_ADDRESS } from "./constants";
import { withDbRetry } from "./db-retry";
import { assetId, checkpointId } from "./identity";
import { LIVE_CACHE_LIMITS, type LiveCatalogReader } from "./live-catalog";
import { V2PairAddressInvalid } from "./live";

export function liveCatalogReader(chainId: number): LiveCatalogReader {
  const check = (ids: string[]) => {
    if (ids.length > LIVE_CACHE_LIMITS.query) throw new Error("Live identity query exceeds batch limit");
  };
  return {
    async markets(ids) {
      check(ids);
      if (!ids.length) return [];
      const rows = await withDbRetry(() => prisma.discoveredMarket.findMany({
        where: { chainId, id: { in: ids } }, take: LIVE_CACHE_LIMITS.query,
      }));
      return rows.map(catalogMarket);
    },
    async assets(ids) {
      check(ids);
      if (!ids.length) return [];
      const rows = await withDbRetry(() => prisma.discoveredAsset.findMany({
        where: { chainId, id: { in: ids } }, take: LIVE_CACHE_LIMITS.query,
      }));
      return rows.map(catalogAsset);
    },
    async quoteReference() {
      const rows = await withDbRetry(() => prisma.discoveredMarket.findMany({
        where: { chainId, baseAssetId: { in: [assetId(chainId, WETH_ADDRESS), assetId(chainId, NATIVE_ETH_ADDRESS)] },
          quoteAssetId: assetId(chainId, USDG_ADDRESS), priceQuote: { not: null } },
        orderBy: { id: "asc" }, take: 1,
      }));
      return rows.map(catalogMarket);
    },
    async checkpoint(venue) {
      return (await withDbRetry(() => prisma.discoveryIndexerState.findUnique({ where: { id: checkpointId(chainId, venue) } }))) ?? undefined;
    },
    async *v2PairAddresses() {
      let after: string | undefined;
      for (;;) {
        const rows = await withDbRetry(() => prisma.discoveredMarket.findMany({
          where: { chainId, venueId: "uniswap-v2", poolAddress: { not: null } },
          select: { id: true, poolAddress: true },
          orderBy: { id: "asc" },
          take: LIVE_CACHE_LIMITS.query,
          ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        }));
        for (const row of rows) {
          if (row.poolAddress == null) throw new V2PairAddressInvalid(String(row.poolAddress));
          yield row.poolAddress;
        }
        if (rows.length < LIVE_CACHE_LIMITS.query) return;
        after = rows[rows.length - 1]!.id;
      }
    },
  };
}
