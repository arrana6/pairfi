import { DISCOVERY_DEFAULT_LIMIT, DISCOVERY_MAX_LIMIT } from "./constants";
import { displayName, displaySymbol } from "./metadata";
import { checksumOrRaw, normalizeDiscoveryAddress, parseMarketKey } from "./identity";
import { sourceVerificationWording } from "./passport";
import type { DiscoveryFreshness, DiscoveryTerminalWindows } from "./terminal-metrics";
import type { DiscoveryPriceProvenance } from "./price-provenance";
import type {
  DiscoveryAssetRecord,
  DiscoveryCandleRecord,
  DiscoveryMarketRecord,
  DiscoverySwapRecord,
  DiscoveryVenueRecord,
} from "./types";

export type DiscoveryMarketView = {
  marketKey: string;
  chainId: number;
  venueId: string;
  venueName: string;
  protocol: string;
  classification: string;
  pair: string;
  poolId: string;
  poolAddress: string | null;
  poolManager?: string | null;
  currency0?: string;
  currency1?: string;
  sqrtPriceX96?: string | null;
  tick?: number | null;
  base: DiscoveryAssetView;
  quote: DiscoveryAssetView;
  feeTier: number | null;
  hooks: string | null;
  tickSpacing: number | null;
  createdBlock: string;
  createdAt: string;
  discoveredAt: string;
  discoveryLagMs: number;
  status: string;
  priceQuote: string | null;
  priceUsd: string | null;
  liquidity: string | null;
  liquidityUsd: string | null;
  liquidityEvidence: "historical";
  volume24hUsd: string | null;
  volume24hQuote: string | null;
  tradeCount: number;
  trades24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  metricsCoverage: "complete" | "incomplete";
  metricsAsOf: string | null;
  buyCount: number;
  sellCount: number;
  lastSwapAt: string | null;
  /** Discovery price provenance (list, search and detail rows; absent from /home rows and older APIs). Missing is never upgraded. */
  priceProvenance?: DiscoveryPriceProvenance | null;
  /**
   * Honest 5-minute and 1-hour metrics over closed, 5-minute-aligned windows (contract and coverage
   * rules: lib/discovery/terminal-metrics.ts). Present on the markets list, search results and the
   * market detail response; absent from the home board, asset and graph payloads, and from an older
   * hosted Discovery API. A consumer that finds `windows` missing must treat it as unavailable.
   */
  windows?: DiscoveryTerminalWindows;
  /** `lastSwapAt` / `metricsAsOf` for this market, see terminal-metrics.ts. Same presence rules as `windows`. */
  freshness?: DiscoveryFreshness;
};

export type DiscoveryAssetView = {
  address: string;
  normalizedAddress: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: string | null;
  metadataStatus: string;
  chainId: number;
};

export type PairGraphRelationship = {
  quoteAsset: DiscoveryAssetView;
  marketKey: string;
  chainId: number;
  poolId: string;
  poolAddress: string | null;
  pair: string;
  venueId: string;
  venueName: string;
  classification: string;
  status: string;
  feeTier: number | null;
  priceQuote: string | null;
  priceUsd: string | null;
  liquidity: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  tradeCount: number;
  createdAt: string;
};

export type PairGraphResponse = {
  asset: DiscoveryAssetView;
  marketCount: number;
  relationships: PairGraphRelationship[];
};

export type PairPassportResponse = {
  token: DiscoveryAssetView & {
    firstSeenBlock: string;
    firstSeenAt: string;
    source: string;
    verificationState: string;
    verificationLabel: string;
  };
  markets: Array<{
    marketKey: string;
    venueId: string;
    venueName: string;
    classification: string;
    poolId: string;
    poolAddress: string | null;
    quoteAsset: DiscoveryAssetView;
    ageSeconds: number;
    priceQuote: string | null;
    priceUsd: string | null;
    liquidity: string | null;
    liquidityUsd: string | null;
    volume24hUsd: string | null;
    transactions: number;
    createdAt: string;
  }>;
  relationships: PairGraphResponse["relationships"];
  pairFi: {
    applicable: boolean;
    creator: string | null;
    pairs: Array<{
      pairId: string;
      quoteAsset: string;
      status: string;
      bondingCurve: string | null;
      graduationState: string | null;
    }>;
  } | null;
};

export function orderMarketsNewestFirst<T extends { createdBlock: bigint; createdAt: Date }>(markets: T[]): T[] {
  return [...markets].sort((a, b) => {
    if (a.createdBlock !== b.createdBlock) return a.createdBlock < b.createdBlock ? 1 : -1;
    const byTime = b.createdAt.getTime() - a.createdAt.getTime();
    if (byTime !== 0) return byTime;
    return a.createdBlock === b.createdBlock ? 0 : -1;
  });
}

export function clampLimit(raw: string | null | undefined, fallback = DISCOVERY_DEFAULT_LIMIT): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), DISCOVERY_MAX_LIMIT);
}

export function assetView(asset: DiscoveryAssetRecord): DiscoveryAssetView {
  return {
    address: asset.address,
    normalizedAddress: asset.normalizedAddress,
    name: asset.metadataStatus === "FAILED" || asset.metadataStatus === "UNSAFE" ? null : asset.name,
    symbol: asset.metadataStatus === "FAILED" || asset.metadataStatus === "UNSAFE" ? null : asset.symbol,
    decimals: asset.decimals,
    totalSupply: asset.totalSupply,
    metadataStatus: asset.metadataStatus,
    chainId: asset.chainId,
  };
}

export function marketView(
  market: DiscoveryMarketRecord,
  assets: Map<string, DiscoveryAssetRecord>,
  venues: Map<string, DiscoveryVenueRecord>,
  extras: {
    volume24hUsd?: string | null;
    volume24hQuote?: string | null;
    trades24h?: number | null;
    buys24h?: number | null;
    sells24h?: number | null;
    metricsComplete?: boolean;
    metricsAsOf?: string | null;
    windows?: DiscoveryTerminalWindows;
    freshness?: DiscoveryFreshness;
  } = {},
): DiscoveryMarketView {
  const base = assets.get(market.baseAssetId);
  const quote = assets.get(market.quoteAssetId);
  const venue = venues.get(market.venueRowId);
  const baseView = base
    ? assetView(base)
    : {
        address: market.baseAssetId,
        normalizedAddress: market.baseAssetId,
        name: null,
        symbol: null,
        decimals: null,
        totalSupply: null,
        metadataStatus: "FAILED",
        chainId: market.chainId,
      };
  const quoteView = quote
    ? assetView(quote)
    : {
        address: market.quoteAssetId,
        normalizedAddress: market.quoteAssetId,
        name: null,
        symbol: null,
        decimals: null,
        totalSupply: null,
        metadataStatus: "FAILED",
        chainId: market.chainId,
      };
  return {
    marketKey: market.marketKey,
    chainId: market.chainId,
    venueId: market.venueId,
    venueName: venue?.name ?? market.venueId,
    protocol: venue?.protocol ?? market.venueId,
    classification: market.classification,
    pair: `${displaySymbol(baseView)}/${displaySymbol(quoteView)}`,
    poolId: market.poolId,
    poolAddress: market.poolAddress,
    poolManager: market.venueId === "uniswap-v4" ? venue?.factory ?? null : null,
    currency0: market.currency0,
    currency1: market.currency1,
    sqrtPriceX96: market.sqrtPriceX96,
    tick: market.tick,
    base: baseView,
    quote: quoteView,
    feeTier: market.feeTier,
    hooks: market.hooks,
    tickSpacing: market.tickSpacing,
    createdBlock: market.createdBlock.toString(),
    createdAt: market.createdAt.toISOString(),
    discoveredAt: market.discoveredAt.toISOString(),
    discoveryLagMs: Math.max(0, market.discoveredAt.getTime() - market.createdAt.getTime()),
    status: market.status,
    priceQuote: market.priceQuote,
    priceUsd: market.priceUsd,
    // V4 L and V2 summed raw reserves are not token-denominated liquidity.
    liquidity: null,
    liquidityUsd: market.liquidityUsd,
    liquidityEvidence: "historical" as const,
    volume24hUsd: extras.volume24hUsd ?? null,
    volume24hQuote: extras.volume24hQuote ?? null,
    tradeCount: market.tradeCount,
    trades24h: extras.trades24h ?? null,
    buys24h: extras.buys24h ?? null,
    sells24h: extras.sells24h ?? null,
    metricsCoverage: extras.metricsComplete ? "complete" : "incomplete",
    metricsAsOf: extras.metricsAsOf ?? null,
    buyCount: market.buyCount,
    sellCount: market.sellCount,
    lastSwapAt: market.lastSwapAt?.toISOString() ?? null,
    ...(extras.windows ? { windows: extras.windows } : {}),
    ...(extras.freshness ? { freshness: extras.freshness } : {}),
  };
}

/**
 * Orders the markets list supports. `new` is the default and the only one: createdBlock desc,
 * createdAt desc, id desc (`orderMarketsNewestFirst`). It is ORDER only, never a filter.
 */
export const DISCOVERY_LIST_SORTS = ["new"] as const;
export type DiscoveryListSort = (typeof DISCOVERY_LIST_SORTS)[number];
export function isDiscoveryListSort(value: unknown): value is DiscoveryListSort {
  return typeof value === "string" && (DISCOVERY_LIST_SORTS as readonly string[]).includes(value);
}

/**
 * The "new markets" filter (created within the last seven days) is requested by `new=1` and by
 * nothing else. Both read paths and the route use this single definition; `sort=new` only orders.
 */
export function wantsNewMarketsFilter(params: { get(name: string): string | null }): boolean {
  return params.get("new") === "1";
}

/**
 * Every stored spelling of a pool-address query. A V2 market stores `poolAddress` EIP-55 checksummed
 * and `poolId` lowercase, so an equality test of `poolAddress` against the lowercase query never
 * matches; compare against both forms. Empty unless `query` is a 20-byte address (a V4 PoolId is a
 * 64-hex `poolId`, and its `poolAddress` is null).
 */
export function poolAddressForms(query: string): string[] {
  const lower = normalizeDiscoveryAddress(query);
  return lower ? [...new Set([lower, checksumOrRaw(lower)])] : [];
}

export function searchDiscovery(input: {
  q: string;
  assets: DiscoveryAssetRecord[];
  markets: DiscoveryMarketRecord[];
}): { assets: DiscoveryAssetRecord[]; markets: DiscoveryMarketRecord[] } {
  const q = input.q.trim().toLowerCase();
  if (!q) return { assets: [], markets: [] };
  const parts = q.split(/[/\s]+/).filter((p) => p.length > 0);
  const pairQuery = parts.length >= 2 && q.includes("/");
  const assets = input.assets.filter((a) => {
    if (a.normalizedAddress === q || a.address.toLowerCase() === q) return true;
    const symbol = a.symbol?.toLowerCase() ?? "";
    const name = a.name?.toLowerCase() ?? "";
    if (symbol && (symbol.includes(q) || parts.some((p) => symbol === p || symbol.includes(p)))) return true;
    if (name && (name.includes(q) || parts.some((p) => name.includes(p)))) return true;
    return false;
  });
  const assetIds = new Set(assets.map((a) => a.id));
  const partAssets = pairQuery
    ? parts.map((p) => new Set(input.assets.filter((a) => a.symbol?.toLowerCase() === p || a.symbol?.toLowerCase().includes(p)).map((a) => a.id)))
    : [];
  const markets = input.markets.filter((m) => {
    if (m.poolId.toLowerCase() === q) return true;
    if (m.poolAddress && m.poolAddress.toLowerCase() === q) return true;
    if (m.marketKey.toLowerCase() === q) return true;
    if (m.id.toLowerCase() === q) return true;
    if (pairQuery && partAssets.length >= 2) {
      const [left, right] = partAssets;
      const both =
        (left.has(m.baseAssetId) && right.has(m.quoteAssetId)) ||
        (right.has(m.baseAssetId) && left.has(m.quoteAssetId));
      if (both) return true;
    } else if (assetIds.has(m.baseAssetId) || assetIds.has(m.quoteAssetId)) {
      return true;
    }
    const parsed = parseMarketKey(q);
    if (parsed && parsed.poolId === m.poolId && parsed.venueId === m.venueId) return true;
    return false;
  });
  return { assets, markets };
}

export function pairGraph(input: {
  asset: DiscoveryAssetRecord;
  markets: DiscoveryMarketRecord[];
  assets: Map<string, DiscoveryAssetRecord>;
  venues: Map<string, DiscoveryVenueRecord>;
  volumes?: Map<string, { usd: string | null; quote?: string | null; trades?: number | null }>;
  now?: Date;
}): PairGraphResponse {
  const related = input.markets.filter(
    (m) => m.baseAssetId === input.asset.id || m.quoteAssetId === input.asset.id,
  );
  return {
    asset: assetView(input.asset),
    marketCount: related.length,
    relationships: related.map((m) => {
      const extras = input.volumes
        ? {
            volume24hUsd: input.volumes.get(m.id)?.usd ?? null,
            volume24hQuote: input.volumes.get(m.id)?.quote ?? null,
            trades24h: input.volumes.get(m.id)?.trades ?? null,
          }
        : {};
      const view = marketView(m, input.assets, input.venues, extras);
      const other = m.baseAssetId === input.asset.id ? view.quote : view.base;
      return {
        quoteAsset: other,
        marketKey: view.marketKey,
        chainId: view.chainId,
        poolId: view.poolId,
        poolAddress: view.poolAddress,
        pair: view.pair,
        venueId: view.venueId,
        venueName: view.venueName,
        classification: view.classification,
        status: view.status,
        feeTier: view.feeTier,
        priceQuote: view.priceQuote,
        priceUsd: view.priceUsd,
        liquidity: view.liquidity,
        liquidityUsd: view.liquidityUsd,
        volume24hUsd: view.volume24hUsd,
        tradeCount: view.tradeCount,
        createdAt: view.createdAt,
      };
    }),
  };
}

export function pairPassport(input: {
  asset: DiscoveryAssetRecord;
  markets: DiscoveryMarketRecord[];
  assets: Map<string, DiscoveryAssetRecord>;
  venues: Map<string, DiscoveryVenueRecord>;
  pairFi?: PairPassportResponse["pairFi"];
  now?: Date;
}): PairPassportResponse {
  const now = input.now ?? new Date();
  const graph = pairGraph(input);
  return {
    token: {
      ...assetView(input.asset),
      firstSeenBlock: input.asset.firstSeenBlock.toString(),
      firstSeenAt: input.asset.firstSeenAt.toISOString(),
      source: input.asset.source,
      verificationState: input.asset.metadataStatus,
      verificationLabel: sourceVerificationWording({ metadataStatus: input.asset.metadataStatus }),
    },
    markets: input.markets
      .filter((m) => m.baseAssetId === input.asset.id || m.quoteAssetId === input.asset.id)
      .map((m) => {
        const quoteId = m.baseAssetId === input.asset.id ? m.quoteAssetId : m.baseAssetId;
        const quote = input.assets.get(quoteId);
        const venue = input.venues.get(m.venueRowId);
        return {
          marketKey: m.marketKey,
          venueId: m.venueId,
          venueName: venue?.name ?? m.venueId,
          classification: m.classification,
          poolId: m.poolId,
          poolAddress: m.poolAddress,
          quoteAsset: quote ? assetView(quote) : graph.asset,
          ageSeconds: Math.max(0, Math.floor((now.getTime() - m.createdAt.getTime()) / 1000)),
          priceQuote: m.priceQuote,
          priceUsd: m.priceUsd,
          liquidity: m.liquidity,
          liquidityUsd: m.liquidityUsd,
          volume24hUsd: null,
          transactions: m.tradeCount,
          createdAt: m.createdAt.toISOString(),
        };
      }),
    relationships: graph.relationships,
    pairFi: input.pairFi ?? null,
  };
}

export function serializeSwap(swap: DiscoverySwapRecord) {
  return {
    id: swap.id,
    marketId: swap.marketId,
    txHash: swap.txHash,
    logIndex: swap.logIndex,
    blockNumber: swap.blockNumber.toString(),
    timestamp: swap.timestamp.toISOString(),
    trader: swap.trader,
    sender: swap.sender,
    baseAmount: swap.baseAmount,
    quoteAmount: swap.quoteAmount,
    priceQuote: swap.priceQuote,
    priceUsd: swap.priceUsd,
    side: swap.side,
  };
}

export function serializeCandle(c: DiscoveryCandleRecord) {
  return {
    t: c.openTime.toISOString(),
    o: c.open,
    h: c.high,
    l: c.low,
    c: c.close,
    oUsd: c.openUsd,
    hUsd: c.highUsd,
    lUsd: c.lowUsd,
    cUsd: c.closeUsd,
    volumeBase: c.volumeBase,
    volumeQuote: c.volumeQuote,
    v: c.volumeUsd ?? c.volumeQuote,
    n: c.txCount,
    buyCount: c.buyCount,
    sellCount: c.sellCount,
  };
}

export { displayName, displaySymbol };

/** A known zero in the recent window must not fall back to lifetime trades. */
export function discoveryTradeCount(recent: number | null | undefined, lifetime: number | null | undefined): string {
  return String(recent ?? lifetime ?? "—");
}
