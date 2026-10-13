"use client";

import { useQuery, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import type {
  AppConfig,
  Asset,
  Candle,
  HealthScore,
  Market,
  Narrative,
  PairWalletPosition,
  Portfolio,
  RelativePerformance,
  Stats,
  Trade,
} from "@/lib/api/types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let message = res.statusText;
    let code: string | undefined;
    try {
      const body = (await res.json()) as { error?: string; code?: string };
      message = body.error ?? message;
      code = body.code;
    } catch {}
    throw new ApiError(message, res.status, code);
  }
  return (await res.json()) as T;
}

function useApi<T>(key: unknown[], path: string | null, options?: Partial<UseQueryOptions<T>>) {
  return useQuery<T>({
    queryKey: key,
    queryFn: () => api<T>(path as string),
    enabled: path !== null,
    ...options,
  });
}

export const useConfig = () => useApi<AppConfig>(["config"], "/api/config", { staleTime: 60_000 });
export const useStats = (initial?: Stats) =>
  useApi<Stats>(["stats"], "/api/stats", { refetchInterval: 15_000, initialData: initial, placeholderData: initial });

export function useMarkets(params: Record<string, string | undefined> = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
  return useApi<{ markets: Market[]; count: number }>(["markets", qs], `/api/markets?${qs}`, { refetchInterval: 15_000 });
}

export const useMarket = (pairId: string | undefined) =>
  useApi<{ market: Market; sinceLaunch: RelativePerformance; correlation: { value: number; samples: number; label: string } | null; health: HealthScore }>(
    ["market", pairId],
    pairId ? `/api/markets/${pairId}` : null,
    { refetchInterval: 10_000 },
  );

export const useTrades = (pairId: string | undefined, limit = 50) =>
  useApi<{ trades: Trade[] }>(["trades", pairId, limit], pairId ? `/api/pairs/${pairId}/trades?limit=${limit}` : null, { refetchInterval: 8_000 });

export const useChart = (pairId: string | undefined, bucket: string) =>
  useApi<{ bucket: string; candles: Candle[]; tradeCandles: Candle[]; history?: "empty" | "partial" | "complete" }>(
    ["chart", pairId, bucket],
    pairId ? `/api/pairs/${pairId}/chart?bucket=${bucket}&limit=400` : null,
    {
      refetchInterval: 15_000,
    },
  );

export const useRelative = (pairId: string | undefined, period: string) =>
  useApi<{ performance: RelativePerformance; series: { bucket: string; points: { t: string; token: number; quote: number }[] }; periods: RelativePerformance[] }>(
    ["relative", pairId, period],
    pairId ? `/api/pairs/${pairId}/relative-performance?period=${period}` : null,
    { refetchInterval: 20_000 },
  );

export const usePairPosition = (pairId: string | undefined, wallet: string | undefined) =>
  useApi<PairWalletPosition>(
    ["pair-position", pairId, wallet?.toLowerCase()],
    pairId && wallet ? `/api/pairs/${pairId}/position/${wallet}` : null,
    { refetchInterval: 8_000 },
  );

export const useHolders = (pairId: string | undefined) =>
  useApi<{ totalSupply: string; holders: { wallet: string; balance: string; share: string; label: string | null; isProtocol: boolean }[] }>(
    ["holders", pairId],
    pairId ? `/api/pairs/${pairId}/holders` : null,
    { refetchInterval: 20_000 },
  );

export const useAssets = (status?: string, opts?: { source?: "registry" | "launch" }) => {
  const qs = new URLSearchParams();
  if (status) qs.set("status", status);
  if (opts?.source) qs.set("source", opts.source);
  const query = qs.toString();
  return useApi<{ assets: Asset[] }>(["assets", status, opts?.source], `/api/assets${query ? `?${query}` : ""}`, {
    refetchInterval: 30_000,
  });
};

export const useAsset = (address: string | undefined) =>
  useApi<{ asset: Asset; stats: { markets: number; volume24hUsd: number; liquidityUsd: number; volumeTotalUsd: string }; markets: Market[]; oracleHistory: { timestamp: string; priceUsd: string; status: string }[] }>(
    ["asset", address],
    address ? `/api/assets/${address}` : null,
  );

export const useNarratives = () => useApi<{ narratives: Narrative[] }>(["narratives"], "/api/narratives", { refetchInterval: 30_000 });

export const usePortfolio = (wallet: string | undefined) =>
  useApi<Portfolio>(["portfolio", wallet?.toLowerCase()], wallet ? `/api/portfolio/${wallet}` : null, { refetchInterval: 10_000 });

export type Leaderboard = {
  topTraders: { wallet: string; totalPnlUsd: number; realizedPnlUsd: number; unrealizedPnlUsd: number; volumeUsd: number; trades: number; markets: number; roi: number | null }[];
  highestVolume: Leaderboard["topTraders"];
  bestRoi: Leaderboard["topTraders"];
  topCreators: { wallet: string; markets: number; volumeUsd: number; liquidityUsd: number; holders: number }[];
  topRelative: { wallet: string; pair: string; pairId: string; relative24h: number | null }[];
  methodology: { roi: string; relative: string };
};
export const useLeaderboard = () => useApi<Leaderboard>(["leaderboard"], "/api/leaderboard", { refetchInterval: 30_000 });

export type SearchResult = {
  warning?: string;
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
    markets?: SearchResult["markets"];
  }[];
  narratives: { slug: string; name: string }[];
  creators: { wallet: string; markets: number }[];
};

export type HomeMarketRow = {
  poolCount?: number;
  id: string;
  source: "pairfi" | "discovery";
  href: string;
  pair: string;
  base: { address: string; symbol: string; name: string | null };
  quote: { address: string; symbol: string; name: string | null };
  priceUsd: string | null;
  priceQuote: string | null;
  change24hPct: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  trades: number | null;
  trades24h: number | null;
  metricsCoverage: "complete" | "incomplete";
  metricsAsOf: string | null;
  createdAt: string;
  lastTradeAt: string | null;
  venueId: string;
  venueLabel: string;
  classification: string;
  chainId: number;
  chainLabel: string;
  native: boolean;
  tradingEnabled: boolean;
  status?: string;
  statusLabel?: string;
};

export const useHomeMarkets = (params: Record<string, string | number | undefined> = {}) => {
  const qs = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return useApi<{
    markets: HomeMarketRow[];
    count: number;
    nextOffset: number | null;
    pairFiCount: number;
    discoveryCount: number;
    discoveryError: string | null;
    nativeError: string | null;
    board: string;
    venue: string;
  }>(["home-markets", qs], `/api/home/markets?${qs}`, { refetchInterval: 15_000 });
};

export const useTerminalMarkets = (params: Record<string, string | number | undefined> = {}) => {
  const qs = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return useApi<{
    markets: HomeMarketRow[];
    count: number | null;
    nextOffset: number | null;
    pairFiCount: number;
    discoveryCount: number | null;
    discoveryError: string | null;
    nativeError: string | null;
    rankingError?: string | null;
    board: string;
    venue: string;
  }>(["terminal-markets", qs], `/api/terminal/markets?${qs}`, {
    refetchInterval: 15_000, retry: false,
    queryFn: ({ signal }) => api(`/api/terminal/markets?${qs}`, { cache: "no-store", signal }),
  });
};

export const useSearch = (q: string) => useApi<SearchResult>(["search", q], q.length ? `/api/search?q=${encodeURIComponent(q)}` : null, { staleTime: 10_000 });

export const useToken = (address: string | undefined) =>
  useApi<{
    token: {
      address: string;
      name: string;
      symbol: string;
      totalSupply: string;
      creator: string;
      createdAt: string;
      txHash: string;
      logoUrl: string | null;
      description: string | null;
      website: string | null;
      x: string | null;
      telegram: string | null;
      discord: string | null;
      github: string | null;
    };
    markets: Market[];
    discoveredMarkets?: DiscoveryMarketRow[];
    pairFiNative?: boolean;
    stats: { markets: number; volume24hUsd: number; liquidityUsd: number };
  }>(["token", address], address ? `/api/tokens/${address}` : null, {
    refetchInterval: (query) => (query.state.status === "error" ? 3_000 : 15_000),
    retry: (count, err) => {
      if (err instanceof ApiError && err.code === "TOKEN_NOT_INDEXED") return count < 40;
      return count < 2;
    },
  });

export const useTokens = () =>
  useApi<{
    tokens: { address: string; name: string; symbol: string; creator: string; createdAt: string; logoUrl: string | null; marketCount: number; markets: { pairId: string; quote: string; isPrimary: boolean }[] }[];
  }>(["tokens"], "/api/tokens", { refetchInterval: 20_000 });

export const useDiscoveryMarkets = (params: Record<string, string | undefined> = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
  return useApi<{ markets: DiscoveryMarketRow[]; count: number; nextCursor: string | null }>(
    ["discovery-markets", qs],
    `/api/discovery/markets?${qs}`,
    { refetchInterval: 15_000 },
  );
};

export const useDiscoveryMarket = (chainId: string | undefined, venueId: string | undefined, poolId: string | undefined) =>
  useApi<{
    market: DiscoveryMarketRow;
    swaps: DiscoverySwapRow[];
    relatedMarkets?: DiscoveryMarketRow[];
    nextSwapCursor?: string | null;
    analyticsOnly?: boolean;
    chainLabel?: string;
  }>(
    ["discovery-market", chainId, venueId, poolId],
    chainId && venueId && poolId ? `/api/discovery/markets/${chainId}/${venueId}/${poolId}` : null,
    { refetchInterval: 10_000 },
  );

export const useDiscoverySearch = (q: string) =>
  useApi<{ markets: DiscoveryMarketRow[]; assets: { address: string; symbol: string | null; name: string | null }[] }>(
    ["discovery-search", q],
    q ? `/api/discovery/search?q=${encodeURIComponent(q)}` : null,
    { refetchInterval: 15_000 },
  );

export const useDiscoveryStatus = () =>
  useApi<Record<string, unknown>>(["discovery-status"], "/api/discovery/status", { staleTime: 30_000 });

export type PairGraphApiResponse = {
  asset: { address: string; normalizedAddress: string; name: string | null; symbol: string | null; chainId: number };
  marketCount: number;
  relationships: Array<{
    quoteAsset: { address: string; normalizedAddress: string; name: string | null; symbol: string | null };
    marketKey: string;
    chainId?: number;
    poolId?: string;
    poolAddress?: string | null;
    pair?: string;
    venueId: string;
    venueName: string;
    classification: string;
    status?: string;
    feeTier?: number | null;
    priceQuote: string | null;
    priceUsd: string | null;
    liquidity: string | null;
    liquidityUsd: string | null;
    volume24hUsd: string | null;
    tradeCount: number;
    createdAt: string;
  }>;
};

export const usePairGraph = (address: string | undefined) =>
  useApi<PairGraphApiResponse>(
    ["discovery-pair-graph", address],
    address ? `/api/discovery/graph/${address}` : null,
    { refetchInterval: 20_000 },
  );

export const useDiscoveryMarketPassport = (
  chainId: string | undefined,
  venueId: string | undefined,
  poolId: string | undefined,
) =>
  useApi<import("@/lib/discovery/passport").MarketPassport>(
    ["discovery-market-passport", chainId, venueId, poolId],
    chainId && venueId && poolId ? `/api/discovery/markets/${chainId}/${venueId}/${poolId}/passport` : null,
    { refetchInterval: 15_000 },
  );

export type DiscoveryCandleResponse = {
    interval: string;
    candles: {
      t: string;
      o: string;
      h: string;
      l: string;
      c: string;
      oUsd: string | null;
      hUsd: string | null;
      lUsd: string | null;
      cUsd: string | null;
      volumeBase: string;
      volumeQuote: string;
      v: string;
      n: number;
    }[];
  };
export const useDiscoveryCandles = (
  chainId: string | undefined, venueId: string | undefined, poolId: string | undefined, interval = "5m",
) => {
  const client = useQueryClient();
  const key = ["discovery-candles", chainId, venueId, poolId, interval];
  return useQuery<DiscoveryCandleResponse>({
    queryKey: key,
    enabled: Boolean(chainId && venueId && poolId),
    queryFn: async () => {
      const previous = client.getQueryData<DiscoveryCandleResponse>(key);
      // Fetch just a bounded tail after initial history. Widen it after a suspended tab.
      const seconds = interval === "1d" ? 86400 : interval === "1h" ? 3600 : 300;
      const last = previous?.candles.at(-1);
      const limit = last ? Math.min(400, Math.max(2, Math.ceil((Date.now()-Date.parse(last.t))/1000/seconds)+2)) : 400;
      const next = await api<DiscoveryCandleResponse>(`/api/discovery/markets/${chainId}/${venueId}/${poolId}/candles?interval=${interval}&limit=${limit}`);
      if (!previous || !last) return next;
      const merged = new Map(previous.candles.map(c => [c.t,c]));
      for (const candle of next.candles) merged.set(candle.t,candle);
      return {...next, candles:[...merged.values()].sort((a,b)=>Date.parse(a.t)-Date.parse(b.t)).slice(-400)};
    },
    refetchInterval: 15000,
  });
};

export type DiscoveryMarketRow = {
  marketKey: string;
  chainId: number;
  venueId: string;
  venueName: string;
  classification: string;
  pair: string;
  poolId: string;
  poolAddress: string | null;
  poolManager?: string | null;
  currency0?: string;
  currency1?: string;
  hooks?: string | null;
  tickSpacing?: number | null;
  createdBlock?: string;
  volume24hQuote?: string | null;
  liquidityBase?: string | null;
  liquidityQuote?: string | null;
  change5mPct?: string | null;
  change1hPct?: string | null;
  change6hPct?: string | null;
  base: { address: string; symbol: string | null; name: string | null; decimals?: number | null; totalSupply?: string | null };
  quote: { address: string; symbol: string | null; name: string | null; decimals?: number | null; totalSupply?: string | null };
  priceQuote: string | null;
  priceUsd: string | null;
  liquidity: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  tradeCount: number;
  trades24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  metricsCoverage: "complete" | "incomplete";
  metricsAsOf: string | null;
  createdAt: string;
  discoveredAt: string;
  status: string;
  change24hPct?: string | null;
  feeTier?: number | null;
  buyCount?: number;
  sellCount?: number;
  lastSwapAt?: string | null;
};

export type DiscoverySwapRow = {
  id: string;
  baseAmount: string;
  quoteAmount: string;
  priceUsd: string | null;
  txHash: string;
  timestamp: string;
  side: string;
  priceQuote: string;
  trader: string | null;
};

export type Creator = {
  wallet: string;
  tokens: {
    address: string;
    name: string;
    symbol: string;
    createdAt: string;
    logoUrl: string | null;
    markets: { pairId: string; quote: string; quoteAddress: string; quoteDecimals: number; status: string; isPrimary: boolean; bondingCurve: string }[];
  }[];
  markets: Market[];
};

export const useCreator = (wallet: string | undefined) =>
  useApi<Creator>(["creator", wallet?.toLowerCase()], wallet ? `/api/creator/${wallet}` : null, { refetchInterval: 15_000 });
