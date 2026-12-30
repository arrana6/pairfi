/**
 * EXAMPLE ONLY — intentionally not wired into a live PairFi Prisma schema.
 * Cursor should inspect the actual existing models and map the fields.
 * No writes, RPC signers, or indexer state changes belong here.
 */
import type { MarketEvidenceSource, MarketKey, ActivitySnapshot } from '../src/types.js';

export function createPairFiEvidenceAdapter(deps: {
  readMarketSnapshot: (market: MarketKey, nowMs: number) => Promise<ActivitySnapshot>;
}): MarketEvidenceSource {
  return {
    getActivitySnapshot: (market, nowMs) => deps.readMarketSnapshot(market, nowMs),
  };
}
