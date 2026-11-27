/**
 * Read-only view of a PairFi Discovery market.
 * Field names follow lib/api/types.ts Market and lib/data/types.ts LivePool
 * where the main DApp already publishes them.
 */
export type DiscoveryMarket = {
  pairId: string;
  symbol: string;
  chainId: number;
  base: { address: string; symbol: string; name?: string; decimals: number };
  quote: {
    address: string;
    symbol: string;
    name?: string;
    decimals: number;
    priceUsd: string | null;
    type?: string;
  };
  priceUsd: string | null;
  priceQuote: string | null;
  volume24hUsd: string | null;
  liquidityUsd: string | null;
  change24h: number | null;
  volume15mUsd: string | null;
  volumePrev15mUsd: string | null;
  observedAt: string | null;
  status: string;
  dataSource: "indexer" | "live" | "fixture";
  dex: string | null;
  sourceLabel: string;
  fixtureLabel: string | null;
};

export type DiscoveryCandle = {
  t: string;
  c: string;
  v: string;
  liq: string;
};

export type DiscoveryStatus = {
  source: "fixture" | "http";
  mode: string;
  chainId: number;
  fixtureLabel: string | null;
  warnings: string[];
  raw?: unknown;
};

export interface DiscoveryClient {
  readonly source: "fixture" | "http";
  readonly fixtureLabel: string | null;
  listMarkets(): Promise<DiscoveryMarket[]>;
  getMarket(pairId: string): Promise<DiscoveryMarket | null>;
  getChart(pairId: string, bucket?: string): Promise<DiscoveryCandle[]>;
  getTrades(pairId: string): Promise<unknown[]>;
  status(): Promise<DiscoveryStatus>;
}
