"use client";

import { activeChain } from "@/lib/chain/config";
import { useEffect, useState } from "react";
import { classifyRead, readFacts } from "@/lib/public-data/query-state";
import { publicJson } from "@/lib/public-data/transport";
import type { DataMeta, MarketDetailResult } from "@/lib/data/types";
import type { DiscoveryPriceProvenance } from "@/lib/discovery/price-provenance";

import { useQuery, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import type {
  AppConfig,
  Asset,
  Candle,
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

const publicKinds = new Set(["stats", "markets", "market", "home-markets", "assets", "narratives", "leaderboard", "chart", "holders"]);
function useApi<T>(key: unknown[], path: string | null, options?: Partial<UseQueryOptions<T>>) {
  const kind = String(key[0]);
  const managed = publicKinds.has(kind);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!managed) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [managed]);
  const interval = options?.refetchInterval;
  const query = useQuery<T>({
    queryKey: managed ? [...key, "public-api", activeChain.id] : key,
    queryFn: ({ signal }) => api<T>(path as string, { signal }),
    enabled: path !== null,
    ...options,
    ...(managed ? {
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const body = await publicJson<T>(path as string, signal);
        readFacts(kind, body); // Invalid / unavailable payloads must not replace a good snapshot.
        return body;
      },
      retry: false,
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchOnMount: (q: { state: { status: string } }) => q.state.status !== "error",
      refetchInterval: (q: { state: { status: string } }) => q.state.status === "error" ? false : typeof interval === "number" ? interval : false,
    } : {}),
  });
  let facts;
  let error: unknown = query.error;
  if (managed && query.data !== undefined) {
    try { facts = readFacts(kind, query.data); } catch (e) { error = e; }
  }
  const view = classifyRead({ data: query.data, facts, error, fetching: query.isFetching, receivedAt: query.dataUpdatedAt, now: Math.max(clock, query.dataUpdatedAt), identity: path?.split("?")[0] });
  const retry = () => {
    if (query.isFetching || !view.retryable || Date.now() < view.retryAt) return;
    return query.refetch({ cancelRefetch: false });
  };
  return { ...query, data: managed ? view.data : query.data, view, retry };
}

export const useConfig = () => useApi<AppConfig>(["config"], "/api/config", { staleTime: 60_000 });
// Managed as a "stats" public read (envelope, truthful 503, query state) under its own cache key.
export const useAnalytics = () => useApi<Stats>(["stats", "analytics"], "/api/stats?view=analytics", { refetchInterval: 15_000 });

export const useStats = (initial?: Stats) =>
  useApi<Stats>(["stats"], "/api/stats", { refetchInterval: 15_000, initialData: initial });

export function useMarkets(params: Record<string, string | undefined> = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
  return useApi<{ markets: Market[]; count: number; totalMatching?: number; meta?: DataMeta }>(["markets", qs], `/api/markets?${qs}`, { refetchInterval: 15_000 });
}

export const useMarket = (pairId: string | undefined) =>
  useApi<MarketDetailResult>(
    ["market", pairId],
    pairId ? `/api/markets/${pairId}` : null,
    { refetchInterval: 10_000 },
  );

export const useTrades = (pairId: string | undefined, limit = 50) =>
  useApi<{ trades: Trade[] }>(["trades", pairId, limit], pairId ? `/api/pairs/${pairId}/trades?limit=${limit}` : null, { refetchInterval: 8_000 });

export const useCompare = (search: string) =>
  useApi<{
    comparisons: {
      identity: {
        kind: "native" | "external";
        chainId: number;
        venueId: string;
        venueLabel: string;
        marketKey: string;
        pairId: string | null;
        poolId: string | null;
      };
      pairLabel: string;
      priceUsd: string | null;
      volume24hUsd: string | null;
      liquidityUsd: string | null;
      trades: number | null;
      lifetimeTrades: number | null;
      createdAt: string | null;
      liquidityBasis: string | null;
      coverage: string;
      freshness: string;
    }[];
    missing: string[];
  }>(["compare", search], search ? `/api/compare?${search}` : null, { retry: false });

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
  useApi<{ available?: boolean; reason?: string; totalSupply: string | null; holders: { wallet: string; balance: string; share: string | null; label: string | null; isProtocol: boolean }[] }>(
    ["holders", pairId],
    pairId ? `/api/pairs/${pairId}/holders` : null,
    { refetchInterval: 20_000 },
  );

export const useAssets = (status?: string, opts?: { source?: "registry" | "launch" }) => {
  const qs = new URLSearchParams();
  if (status) qs.set("status", status);
  if (opts?.source) qs.set("source", opts.source);
  const query = qs.toString();
  return useApi<{ assets: Asset[]; meta?: DataMeta }>(["assets", status, opts?.source], `/api/assets${query ? `?${query}` : ""}`, {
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
  queryStatus?: "invalid_address";
  identity?: import("@/lib/discovery/ca-search-integration").SearchIdentityResult | null;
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
  liquidityQuote?: string | null;
  volume24hUsd: string | null;
  volumeQuote?: string | null;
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

export type TerminalIndexerFreshness = "fresh" | "stale" | "unknown" | "unavailable";

export type TerminalMarketsResponse = {
  markets: HomeMarketRow[];
  count: number | null;
  nextOffset: number | null;
  pairFiCount: number | null;
  discoveryCount: number | null;
  discoveryError: string | null;
  nativeError: string | null;
  rankingError?: string | null;
  /** Set when the source cannot apply the requested liquidity/volume/activity filters; markets is then empty. */
  filterError?: string | null;
  board: string;
  venue: string;
  /** Indexer head status. Distinct from metricsCoverage, which only describes the 24h window. */
  indexer?: {
    freshness: TerminalIndexerFreshness;
    venues?: { venueId: string; lastBlock?: string | number | null; updatedAt?: string | null }[];
  } | null;
  warning?: string | string[] | null;
  warnings?: string[] | null;
  meta?: { warnings?: string[] | null; freshness?: string | null; coverage?: string | null } | null;
};

export const useHomeMarkets = (params: Record<string, string | number | undefined> = {}, enabled = true) => {
  const qs = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return useApi<{
    markets: HomeMarketRow[];
    count: number | null;
    nextOffset: number | null;
    pairFiCount: number | null;
    discoveryCount: number | null;
    discoveryError: string | null;
    nativeError: string | null;
    board: string;
    venue: string;
  }>(["home-markets", qs], enabled ? `/api/home/markets?${qs}` : null, { refetchInterval: 15_000 });
};

export const useTerminalMarkets = (params: Record<string, string | number | undefined> = {}) => {
  const qs = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return useApi<TerminalMarketsResponse>(["terminal-markets", qs], `/api/terminal/markets?${qs}`, {
    refetchInterval: 15_000, retry: false,
    queryFn: ({ signal }) => api(`/api/terminal/markets?${qs}`, { cache: "no-store", signal }),
  });
};

export const useSearch = (q: string, scope?: "terminal") =>
  useApi<SearchResult>(
    ["search", q, scope ?? "all"],
    q.length ? `/api/search?q=${encodeURIComponent(q)}${scope === "terminal" ? "&scope=terminal" : ""}` : null,
    { staleTime: 10_000 },
  );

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

import type {
  DiscoveryFreshness,
  DiscoveryTerminalWindows,
  LegacyChartInterval,
  TerminalChartInterval,
} from "@/lib/discovery/terminal-metrics";

/** Query string of `GET /api/discovery/markets`. */
export type DiscoveryMarketsParams = {
  venue?: string;
  base?: string;
  quote?: string;
  q?: string;
  cursor?: string;
  offset?: string;
  limit?: string;
  /** Ordering only: newest first, the sole supported order. It never filters. Any other value is a 400. */
  sort?: "new";
  /** "1" restricts the list to markets created in the last seven days. It is the only way to ask for that filter. */
  new?: "1";
  /** Discovery terminal board. Volume/Trending/Gainers/Losers rank on the local Discovery database. */
  board?: "new" | "volume" | "trending" | "gainers" | "losers";
  minLiq?: string;
  maxLiq?: string;
  minVol?: string;
  maxVol?: string;
  active?: "1h" | "24h" | "7d";
  maxAge?: string;
};

export type DiscoveryMarketsResponse = {
  markets: DiscoveryMarketRow[];
  count: number;
  nextCursor: string | null;
  nextOffset?: number | null;
  board?: "new" | "volume" | "trending" | "gainers" | "losers" | null;
  ranking?: "ranked" | "unavailable" | "unranked";
  rankingReason?: string | null;
  queryStatus?: "invalid_address";
};

export type DiscoveryMarketDetailResponse = {
  market: DiscoveryMarketRow;
  swaps: DiscoverySwapRow[];
  relatedMarkets?: DiscoveryMarketRow[];
  nextSwapCursor?: string | null;
  analyticsOnly?: boolean;
  chainLabel?: string;
  /** Present only on the local TEST ONLY visual fixture. Production responses omit it. */
  fixtureNotice?: string;
};

export type DiscoverySearchResponse = {
  markets: DiscoveryMarketRow[];
  assets: { address: string; symbol: string | null; name: string | null; metadataStatus?: string }[];
  /** Set by the route when the search itself failed (it still answers 200 with empty lists). */
  error?: string;
  /** Set when the query looks like an address or pool id but is not 20 or 32 bytes. */
  queryStatus?: "invalid_address";
};

/**
 * `GET /api/discovery/status`. Counts, block numbers and "complete" flags describe what DEXOMO
 * Discovery has indexed for the venues it supports; none is a claim that every market or swap on the
 * chain is covered. Typed from the local and hosted implementations, plus the two fields the route adds.
 */
export type DiscoveryStatus = {
  chainId: number;
  /** null from the hosted Discovery API, which does not count (see `countsUnavailable`). */
  markets: number | null;
  assets: number | null;
  swaps: number | null;
  countsUnavailable?: boolean;
  marketsByVenue: Record<string, number>;
  earliestCreatedBlock: string | null;
  latestCreatedBlock: string | null;
  /** Historical scan progress. "Complete" means the scan reached its frozen target block. */
  history: {
    targetEnd: string | null;
    v4Last: string | null;
    v2Last: string | null;
    v4Complete: boolean;
    v2Complete: boolean;
    /** Hosted Discovery API only. */
    v4CoveragePercent?: number;
  };
  checkpoints: { venueId: string; startBlock: string; lastBlock: string; safeBlock: string; updatedAt: string }[];
  readOnly: true;
  tradingEnabled: false;
  /** Added by the route from the venue table. */
  venues?: {
    venueId: string;
    name: string;
    protocol: string;
    version: string;
    classification: string;
    factory: string;
    enabled: boolean;
    poolCreationEvent: string;
    swapEvent: string;
    liquidityEvent: string;
    quoteBaseMethod: string;
    pricingMethod: string;
    notes: string;
  }[];
  /** Added by the route: venues that are documented but deliberately not indexed. */
  documented?: { venueId: string; name: string; factory: string; status: string; reason: string; source: string }[];
};

export const useDiscoveryMarkets = (params: DiscoveryMarketsParams = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
  return useApi<DiscoveryMarketsResponse>(
    ["discovery-markets", qs],
    `/api/discovery/markets?${qs}`,
    { refetchInterval: 45_000, retry: false },
  );
};

export const useDiscoveryMarket = (chainId: string | undefined, venueId: string | undefined, poolId: string | undefined) =>
  useApi<DiscoveryMarketDetailResponse>(
    ["discovery-market", chainId, venueId, poolId],
    chainId && venueId && poolId ? `/api/discovery/markets/${chainId}/${venueId}/${poolId}` : null,
    { refetchInterval: 10_000 },
  );

export type DiscoverySwapsResponse = {
  swaps: DiscoverySwapRow[];
  nextCursor: string | null;
};

/** Paginated retained swap history. Cursor pages only — never invents trades. */
export async function fetchDiscoverySwaps(input: {
  chainId: string;
  venueId: string;
  poolId: string;
  cursor?: string | null;
  limit?: number;
  minUsd?: number | null;
  signal?: AbortSignal;
}): Promise<DiscoverySwapsResponse> {
  const qs = new URLSearchParams();
  if (input.cursor) qs.set("cursor", input.cursor);
  if (input.limit != null) qs.set("limit", String(input.limit));
  if (input.minUsd != null) qs.set("minUsd", String(input.minUsd));
  const suffix = qs.toString() ? `?${qs}` : "";
  return api<DiscoverySwapsResponse>(
    `/api/discovery/markets/${encodeURIComponent(input.chainId)}/${encodeURIComponent(input.venueId)}/${encodeURIComponent(input.poolId)}/swaps${suffix}`,
    { signal: input.signal },
  );
}

export const useDiscoverySearch = (q: string) =>
  useApi<DiscoverySearchResponse>(
    ["discovery-search", q],
    q ? `/api/discovery/search?q=${encodeURIComponent(q)}` : null,
    { refetchInterval: 15_000 },
  );

export const useDiscoveryStatus = () =>
  useApi<DiscoveryStatus>(["discovery-status"], "/api/discovery/status", { staleTime: 30_000, retry: false });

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
    null, // Capability unavailable: never fetch or prefetch the unfinished backend.
    { refetchInterval: 20_000 },
  );

export const useDiscoveryMarketPassport = (
  chainId: string | undefined,
  venueId: string | undefined,
  poolId: string | undefined,
) =>
  useApi<import("@/lib/discovery/passport").MarketPassport>(
    ["discovery-market-passport", chainId, venueId, poolId],
    null, // Capability unavailable until the exact-market backend is accepted.
    { refetchInterval: 15_000 },
  );

export type DiscoveryCandleResponse = {
    interval: string;
    /** Present when the candle API reports coverage. Absent means the payload did not classify it. */
    completeness?: "canonical" | "incomplete" | "unverified" | "expired" | null;
    /** Present when the candle API reports indexer freshness. Absent is not treated as stale. */
    freshness?: "fresh" | "stale" | "unknown" | "unavailable" | null;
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
/** Terminal chart intervals are 5m and 1h; stored extras (6h/1d) come from the Discovery candle pipeline. */
export const useDiscoveryCandles = (
  chainId: string | undefined, venueId: string | undefined, poolId: string | undefined,
  interval: TerminalChartInterval | LegacyChartInterval | "6h" = "5m",
) => {
  const client = useQueryClient();
  const key = ["discovery-candles", chainId, venueId, poolId, interval];
  return useQuery<DiscoveryCandleResponse>({
    queryKey: key,
    enabled: Boolean(chainId && venueId && poolId),
    queryFn: async () => {
      const previous = client.getQueryData<DiscoveryCandleResponse>(key);
      // Fetch just a bounded tail after initial history. Widen it after a suspended tab.
      const seconds = interval === "1d" ? 86400 : interval === "6h" ? 21600 : interval === "1h" ? 3600 : 300;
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
  /** Discovery price provenance (list, search and detail rows; absent from /home rows and older APIs). Missing is never upgraded. */
  priceProvenance?: DiscoveryPriceProvenance | null;
  /**
   * Honest 5-minute and 1-hour metrics over closed, 5-minute-aligned windows, with coverage and
   * reasons (contract: lib/discovery/terminal-metrics.ts). Sent by the markets list, search and market
   * detail endpoints; absent from other payloads and from an older hosted Discovery API: treat a
   * missing `windows` as unavailable. Unlike `change5mPct` / `change1hPct` (current price against an
   * earlier candle), `windows.*.priceChangePct` is measured over the same closed window as its volume.
   */
  windows?: DiscoveryTerminalWindows;
  /** `lastSwapAt` and `metricsAsOf` for this market (see terminal-metrics.ts). Same presence rules as `windows`. */
  freshness?: DiscoveryFreshness;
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
