import type { Log } from "viem";
import { MemoryDiscoveryStore } from "./engine";
import { assetId, marketKey } from "./identity";
import { decodeV2PairCreated, decodeV4Initialize } from "./events";
import { BoundedLru, CacheCapacityError } from "./lru";
import { seedVenueRecords } from "./venues";
import type { DiscoveryAssetRecord, DiscoveryCheckpoint, DiscoveryMarketRecord } from "./types";

export const LIVE_CACHE_LIMITS = Object.freeze({ markets: 2_048, assets: 4_096, metadata: 1_024, timestamps: 4_096, logs: 5_000, query: 250 });
export type LiveVenue = "uniswap-v4" | "uniswap-v2";
export interface LiveCatalogReader {
  markets(ids: string[]): Promise<DiscoveryMarketRecord[]>;
  assets(ids: string[]): Promise<DiscoveryAssetRecord[]>;
  /** An indexed, bounded canonical ETH/USD reference lookup, not a catalog scan. */
  quoteReference(): Promise<DiscoveryMarketRecord[]>;
  checkpoint(venue: LiveVenue): Promise<DiscoveryCheckpoint | undefined>;
  /**
   * Previously indexed V2 pair contracts, one page at a time.
   * The live store does not hydrate the whole catalog into RAM.
   */
  v2PairAddresses(): AsyncIterable<string>;
}

/** Live keeps only identities needed by recent batches. History retains its own store. */
export class LiveCatalogStore extends MemoryDiscoveryStore {
  override markets: BoundedLru<string, DiscoveryMarketRecord>;
  override assets: BoundedLru<string, DiscoveryAssetRecord>;
  private assetRefreshAt = 0;
  constructor(readonly chainId: number, readonly venue: LiveVenue, readonly reader: LiveCatalogReader,
    limits: { markets: number; assets: number } = LIVE_CACHE_LIMITS) {
    super();
    this.markets = new BoundedLru(limits.markets);
    this.assets = new BoundedLru(limits.assets);
  }
  override upsertMarket(row: DiscoveryMarketRecord) {
    this.markets.pin(row.id);
    return super.upsertMarket(row);
  }
  override upsertAsset(row: DiscoveryAssetRecord) {
    this.assets.pin(row.id);
    return super.upsertAsset(row);
  }
  async start() {
    // No market/asset hydration, metadata priming, pair map or rolling metrics load.
    for (const row of seedVenueRecords()) this.upsertVenue(row);
    this.clearDirty();
    const checkpoint = await this.reader.checkpoint(this.venue);
    if (checkpoint) this.checkpoints.set(checkpoint.id, checkpoint);
  }
  /**
   * Pair contracts already stored for this venue, then any V2 rows pinned in RAM.
   * Pages stay at the reader so a catalog larger than one query chunk is not dropped.
   */
  async *knownV2PairAddresses(): AsyncGenerator<string> {
    if (this.venue === "uniswap-v2") {
      yield* this.reader.v2PairAddresses();
      for (const market of this.listMarkets()) {
        if (market.venueId === "uniswap-v2" && market.poolAddress != null) yield market.poolAddress;
      }
    }
  }
  /** Prefetch may read identities, but must never mutate the current batch's cache. */
  async filterV2Logs(created: Log[], logs: Log[]): Promise<Log[]> {
    const known = new Set<string>();
    for (const log of created) {
      const event = decodeV2PairCreated(log);
      if (event) known.add(event.pair.toLowerCase());
    }
    const addresses = [...new Set(logs.map(log => log.address.toLowerCase()))];
    for (let i = 0; i < addresses.length; i += LIVE_CACHE_LIMITS.query) {
      const ids = addresses.slice(i, i + LIVE_CACHE_LIMITS.query).map(pool => marketKey(this.chainId, this.venue, pool));
      for (const market of await this.reader.markets(ids)) known.add(market.poolId);
    }
    return logs.filter(log => known.has(log.address.toLowerCase()));
  }
  async prepare(logs: Log[], pairLogs: Log[] = []) {
    if (logs.length + pairLogs.length > LIVE_CACHE_LIMITS.logs) throw new CacheCapacityError();
    const marketIds = new Set(this.dirtyMarkets), assetIds = new Set(this.dirtyAssets);
    for (const log of logs) {
      if (this.venue === "uniswap-v4") {
        const pool = log.topics[1];
        if (pool) marketIds.add(marketKey(this.chainId, this.venue, pool));
        const init = decodeV4Initialize(log);
        if (init) for (const address of [init.currency0, init.currency1]) assetIds.add(assetId(this.chainId, address));
      } else {
        const init = decodeV2PairCreated(log);
        if (init) {
          marketIds.add(marketKey(this.chainId, this.venue, init.pair));
          for (const address of [init.token0, init.token1]) assetIds.add(assetId(this.chainId, address));
        }
      }
    }
    for (const log of pairLogs) marketIds.add(marketKey(this.chainId, this.venue, log.address));
    const references = await this.reader.quoteReference();
    for (const row of references) marketIds.add(row.id);
    this.markets.reserve(marketIds);
    for (const row of references) if (!this.dirtyMarkets.has(row.id)) this.markets.set(row.id, row);
    const missing = [...marketIds].filter(id => !this.markets.has(id));
    for (let i = 0; i < missing.length; i += LIVE_CACHE_LIMITS.query) {
      for (const row of await this.reader.markets(missing.slice(i, i + LIVE_CACHE_LIMITS.query))) this.markets.set(row.id, row);
    }
    for (const id of marketIds) {
      const row = this.markets.get(id);
      if (row) { assetIds.add(row.baseAssetId); assetIds.add(row.quoteAssetId); }
    }
    this.assets.reserve(assetIds);
    // Refresh touched clean assets periodically so historical enrichment becomes visible.
    const refresh = Date.now() >= this.assetRefreshAt;
    const wanted = [...assetIds].filter(id => !this.dirtyAssets.has(id) && (refresh || !this.assets.has(id)));
    for (let i = 0; i < wanted.length; i += LIVE_CACHE_LIMITS.query) {
      for (const row of await this.reader.assets(wanted.slice(i, i + LIVE_CACHE_LIMITS.query))) this.assets.set(row.id, row);
    }
    if (refresh) this.assetRefreshAt = Date.now() + 300_000;
  }
  override clearVolatile() {
    super.clearVolatile();
    if (this.dirtyMarkets.size || this.dirtyAssets.size) throw new Error("Cannot release an uncommitted live batch");
    this.markets.release();
    this.assets.release();
  }
}

export async function startLiveStores(chainId: number, reader: LiveCatalogReader) {
  const stores = {
    "uniswap-v4": new LiveCatalogStore(chainId, "uniswap-v4", reader),
    "uniswap-v2": new LiveCatalogStore(chainId, "uniswap-v2", reader),
  };
  for (const store of Object.values(stores)) await store.start();
  return stores;
}
