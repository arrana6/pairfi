import type { MetricCoverage } from "@/lib/analytics/coverage";
import type { Asset, Candle, Market, Narrative, RelativePerformance, Stats, Trade } from "@/lib/api/types";
import type { HealthScore } from "@/lib/analytics/health";

export type DataMeta = {
  mode: "demo" | "live";
  sources: string[];
  generatedAt: string;
  warnings: string[];
  chainId: number;
  coverage?: MetricCoverage;
};

export type MarketListResult = { markets: Market[]; count: number; totalMatching?: number; meta: DataMeta };

export type MarketDetailResult = {
  market: Market;
  sinceLaunch: RelativePerformance;
  correlation: { value: number; samples: number; label: string } | null;
  health: HealthScore;
  quoteAsset: Record<string, unknown>;
  meta: DataMeta;
};

export type ChartResult = {
  bucket: string;
  candles: Candle[];
  tradeCandles: Candle[];
  history: "empty" | "partial" | "complete" | "incomplete";
  meta: DataMeta;
};
export type TradesResult = { trades: Trade[]; history?: "incomplete"; meta: DataMeta };
export type HoldersResult = {
  totalSupply: string;
  holders: { wallet: string; balance: string; share: string; label: string | null; isProtocol: boolean }[];
  meta: DataMeta;
  available: boolean;
};

export type AssetListResult = { assets: Asset[]; meta: DataMeta };
export type AssetDetailResult = {
  asset: Asset;
  stats: { markets: number; volume24hUsd: number | null; liquidityUsd: number | null; volumeTotalUsd: string | null };
  markets: Market[];
  oracleHistory: { timestamp: string; priceUsd: string; status: string }[];
  meta: DataMeta;
};

export type SearchPayload = {
  markets: {
    pairId: string;
    symbol: string;
    name: string;
    status: string;
    graduationKind?: string;
    ammPool?: string | null;
    v4?: { poolId?: string | null; locker?: string | null; hook?: string | null } | null;
    priceUsd: string | null;
    volume24hUsd: string | null;
    href?: string;
    venueLabel?: string;
    source?: "pairfi" | "discovery";
    liquidityUsd?: string | null;
    primary?: boolean;
    resultKind?: "pair" | "pool";
    poolCount?: number;
    poolCountLowerBound?: boolean;
    baseAddress?: string;
    quoteAddress?: string;
  }[];
  assets: { address: string; symbol: string; name: string; type: string; status: string; marketCount: number }[];
  tokens?: {
    address: string;
    symbol: string;
    name: string;
    creator: string;
    marketCount: number;
    source?: "pairfi" | "discovery";
    href?: string;
    markets?: SearchPayload["markets"];
  }[];
  narratives: { slug: string; name: string }[];
  creators: { wallet: string; markets: number }[];
  meta: DataMeta;
  queryStatus?: "invalid_address";
  identity?: import("@/lib/discovery/ca-search-integration").SearchIdentityResult | null;
};

export type StatsResult = Stats & { meta: DataMeta };
export type NarrativeListResult = { narratives: Narrative[]; meta: DataMeta };

export type LiveToken = {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  imageUrl: string | null;
  coingeckoId: string | null;
  categories: string[];
  description: string | null;
  website: string | null;
  twitter: string | null;
  telegram: string | null;
  discord: string | null;
  priceUsd: number | null;
  change24h: number | null;
  totalSupply: string | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
};

export type LivePool = {
  pairId: string;
  address: string;
  dex: string | null;
  dexId: string | null;
  createdAt: string | null;
  base: LiveToken;
  quote: LiveToken;
  priceQuote: number | null;
  priceUsd: number | null;
  quotePriceUsd: number | null;
  change24h: number | null;
  quoteChange24h: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  tx24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  buyers24h: number | null;
  sellers24h: number | null;
  lastTradeAt: string | null;
  source: string;
};
