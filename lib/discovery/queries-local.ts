import { Prisma } from "@/lib/generated/prisma/client";
import { prisma as nativePrisma } from "@/lib/db";
import { prisma } from "@/lib/discovery/db";
import { invalidHexMarketQuery, normalizeDiscoveryAddress, parseMarketKey } from "./identity";
import { indexedActivityRange, type CatalogBounds } from "@/lib/home/ranking";
import { isUsdPegQuote } from "./pricing";
import { CLASSIFICATION } from "./constants";
import { buildMarketPassport, type PairFiNativePassport } from "./passport";
import { clampLimit, marketView, pairGraph, pairPassport, poolAddressForms, searchDiscovery, serializeCandle, serializeSwap } from "./view";
import { readTerminalWindows, type TerminalWindowsRow } from "./terminal-metrics-sql";
import { discoveryChainId } from "./venues";
import { CATALOG_TARGET_VENUE, historyScanComplete } from "./history-status";
import { formatPlain, parsePlain, divPlain } from "@/lib/decimal-plain";
import { readRollingMetrics } from "./rolling-metrics";
import { isWindowAnchor, percentChange } from "@/lib/home/change";
import { filterLargeTrades } from "./terminal-trades";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord, DiscoveryVenueRecord } from "./types";
import { configuredContractSearchReader, identifySearchQuery } from "./ca-search-integration";
import { annotateIndexedSearch, discoverySearchShortCircuit } from "./ca-search-plan";
import type { LookupEnv, ReadOnlyChainProvider } from "./ca-chain-lookup";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED, contractPollerReads } from "./contract-creation";
import { readContractCoverage } from "./read-api";
import { freshnessFromCheckpoints } from "./chain-freshness";
import { rollupHourlyCandles, sixHourOpenMs, type HourlyCandleInput } from "./chart-data";

const NEW_MARKET_MS = 7 * 24 * 60 * 60 * 1000;

function dec(value: { toFixed(): string } | null | undefined): string | null {
  return value ? value.toFixed() : null;
}

function asAsset(row: {
  id: string;
  chainId: number;
  address: string;
  normalizedAddress: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: { toFixed(): string } | null;
  firstSeenBlock: bigint;
  firstSeenAt: Date;
  source: string;
  metadataStatus: string;
  metadataError: string | null;
}): DiscoveryAssetRecord {
  return {
    id: row.id,
    chainId: row.chainId,
    address: row.address,
    normalizedAddress: row.normalizedAddress,
    name: row.name,
    symbol: row.symbol,
    decimals: row.decimals,
    totalSupply: dec(row.totalSupply),
    firstSeenBlock: row.firstSeenBlock,
    firstSeenAt: row.firstSeenAt,
    source: row.source,
    metadataStatus: row.metadataStatus as DiscoveryAssetRecord["metadataStatus"],
    metadataError: row.metadataError,
  };
}

export function asMarket(row: Awaited<ReturnType<typeof prisma.discoveredMarket.findFirst>>): DiscoveryMarketRecord | null {
  if (!row) return null;
  return {
    id: row.id,
    chainId: row.chainId,
    marketKey: row.marketKey,
    venueRowId: row.venueRowId,
    venueId: row.venueId,
    poolId: row.poolId,
    poolAddress: row.poolAddress,
    baseAssetId: row.baseAssetId,
    quoteAssetId: row.quoteAssetId,
    currency0: row.currency0,
    currency1: row.currency1,
    feeTier: row.feeTier,
    tickSpacing: row.tickSpacing,
    hooks: row.hooks,
    createdBlock: row.createdBlock,
    createdAt: row.createdAt,
    discoveredAt: row.discoveredAt,
    status: row.status as DiscoveryMarketRecord["status"],
    classification: row.classification as DiscoveryMarketRecord["classification"],
    sqrtPriceX96: row.sqrtPriceX96,
    tick: row.tick,
    liquidity: row.liquidity,
    priceQuote: dec(row.priceQuote),
    priceUsd: dec(row.priceUsd),
    liquidityUsd: dec(row.liquidityUsd),
    tradeCount: row.tradeCount,
    buyCount: row.buyCount,
    sellCount: row.sellCount,
    lastSwapAt: row.lastSwapAt,
    lastSwapBlock: row.lastSwapBlock,
    createdTxHash: row.createdTxHash,
    createdLogIndex: row.createdLogIndex,
  };
}

function asVenue(row: { id: string; venueId: string; name: string; protocol: string; chainId: number; factory: string; version: string; enabled: boolean }): DiscoveryVenueRecord {
  return row;
}

export async function maps(chainId: number, marketRows: DiscoveryMarketRecord[], db: Prisma.TransactionClient = prisma) {
  const ids = [...new Set(marketRows.flatMap((m) => [m.baseAssetId, m.quoteAssetId]))];
  const venueIds = [...new Set(marketRows.map((m) => m.venueRowId))];
  const assets = ids.length ? await db.discoveredAsset.findMany({ where: { id: { in: ids } } }) : [];
  const venues = venueIds.length
    ? await db.marketVenue.findMany({ where: { id: { in: venueIds } } })
    : await db.marketVenue.findMany({ where: { chainId } });
  return {
    assets: new Map(assets.map((a) => [a.id, asAsset(a)])),
    venues: new Map(venues.map((v) => [v.id, asVenue(v)])),
  };
}

export async function volume24h(markets: DiscoveryMarketRecord[], assets: Map<string, DiscoveryAssetRecord>, db: Prisma.TransactionClient = prisma, now = new Date()) {
  const result = await readRollingMetrics(db, markets.map(m => m.id), now);
  for (const market of markets) {
    const metric = result.get(market.id);
    const quote = assets.get(market.quoteAssetId);
    if (metric && quote && isUsdPegQuote(quote.normalizedAddress)) metric.usd = metric.quote;
  }
  return result;
}

/**
 * Layer 1 window metrics (`windows` + `freshness`) for every market on a page: ONE grouped read,
 * shared with the hosted Discovery API through terminal-metrics-sql.ts. Pass the same `now` as the
 * 24h metrics so both describe the same instant.
 */
export async function terminalWindows(markets: DiscoveryMarketRecord[], assets: Map<string, DiscoveryAssetRecord>, db: Prisma.TransactionClient = prisma, now = new Date()) {
  return readTerminalWindows((sql) => db.$queryRaw<TerminalWindowsRow[]>(sql), markets, assets, now);
}

export type DiscoveryListFilter = {
  venue?: string | null;
  base?: string | null;
  quote?: string | null;
  q?: string | null;
  /** The explicit `new=1` filter (created in the last seven days). Ordering is always newest first. */
  neu?: boolean;
  limit?: number;
  cursor?: string | null;
  offset?: number | null;
  chainId?: number;
  /** Ranked terminal board. The list query ignores it; the dispatcher ranks locally. */
  board?: "new" | "volume" | "trending" | "gainers" | "losers" | null;
  /** Known USD liquidity only. Null liquidity does not pass. */
  minLiquidityUsd?: string | null;
  /** Maximum age in hours, from createdAt. */
  maxAgeHours?: number | null;
  /** Post-catalog bounds. Null liquidity, volume, and last swap fail the comparison. */
  bounds?: CatalogBounds;
};

/** Shared Discovery list predicate. Null liquidity never satisfies `minLiquidityUsd`. */
export async function discoveryListWhere(params: DiscoveryListFilter): Promise<Prisma.DiscoveredMarketWhereInput> {
  const chainId = params.chainId ?? discoveryChainId();
  const where: Prisma.DiscoveredMarketWhereInput = { chainId };
  if (params.venue) where.venueId = params.venue;
  let createdGte: Date | undefined;
  if (params.neu) createdGte = new Date(Date.now() - NEW_MARKET_MS);
  if (params.maxAgeHours != null && params.maxAgeHours > 0) {
    const age = new Date(Date.now() - params.maxAgeHours * 60 * 60 * 1000);
    createdGte = createdGte && createdGte > age ? createdGte : age;
  }
  if (createdGte) where.createdAt = { gte: createdGte };
  if (params.minLiquidityUsd) where.liquidityUsd = { not: null, gte: params.minLiquidityUsd };
  if (params.bounds?.active) {
    const now = new Date();
    const range = indexedActivityRange(now, params.bounds.active);
    // gte/lte excludes null lastSwapAt. Pool existence alone is not activity.
    where.lastSwapAt = { gte: range.since, lte: range.until };
  }
  if (params.base) {
    const addr = normalizeDiscoveryAddress(params.base);
    if (addr) where.baseAssetId = `${chainId}:${addr}`;
  }
  if (params.quote) {
    const addr = normalizeDiscoveryAddress(params.quote);
    if (addr) where.quoteAssetId = `${chainId}:${addr}`;
  }
  if (params.q) {
    const q = params.q.trim();
    const addr = normalizeDiscoveryAddress(q);
    const parsed = parseMarketKey(q);
    const textHits = addr
      ? []
      : await prisma.discoveredAsset.findMany({
          where: {
            chainId,
            OR: [
              { symbol: { contains: q, mode: "insensitive" } },
              { name: { contains: q, mode: "insensitive" } },
            ],
          },
          take: 40,
          select: { id: true },
        });
    const assetIds = textHits.map((a) => a.id);
    where.OR = [
      { poolId: q.toLowerCase() },
      { marketKey: { contains: q.toLowerCase() } },
      ...(addr
        ? [
            // poolAddress is stored checksummed; a lowercase equality never matched.
            { poolAddress: { in: poolAddressForms(q) } },
            { baseAssetId: `${chainId}:${addr}` },
            { quoteAssetId: `${chainId}:${addr}` },
          ]
        : []),
      ...(parsed ? [{ marketKey: `${parsed.chainId}:${parsed.venueId}:${parsed.poolId}` }] : []),
      ...(assetIds.length ? [{ baseAssetId: { in: assetIds } }, { quoteAssetId: { in: assetIds } }] : []),
    ];
  }
  return where;
}

export async function findDiscoveryMarketIds(params: DiscoveryListFilter, take = 5001): Promise<string[]> {
  const where = await discoveryListWhere(params);
  const rows = await prisma.discoveredMarket.findMany({ where, select: { id: true }, take });
  return rows.map((row) => row.id);
}

export async function listDiscoveryMarkets(params: DiscoveryListFilter) {
  if (params.q && invalidHexMarketQuery(params.q)) {
    return { markets: [], nextCursor: null, count: 0, queryStatus: "invalid_address" as const };
  }
  const chainId = params.chainId ?? discoveryChainId();
  const take = clampLimit(String(params.limit ?? 50));
  const where = await discoveryListWhere(params);
  const rows = await prisma.discoveredMarket.findMany({
    where,
    orderBy: [{ createdBlock: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(params.cursor
      ? {
          cursor: { id: params.cursor },
          skip: 1,
        }
      : {}),
  });
  const page = rows.slice(0, take);
  const markets = page.map((r) => asMarket(r)!);
  const { assets, venues } = await maps(chainId, markets);
  const now = new Date();
  const [vols, terminal] = await Promise.all([
    volume24h(markets, assets, prisma, now),
    terminalWindows(markets, assets, prisma, now),
  ]);
  return {
    markets: markets.map((m) =>
      marketView(m, assets, venues, {
        volume24hQuote: vols.get(m.id)?.quote ?? null,
        volume24hUsd: vols.get(m.id)?.usd ?? null,
        trades24h: vols.get(m.id)?.trades ?? null,
        metricsComplete: vols.get(m.id)?.complete ?? false,
        metricsAsOf: vols.get(m.id)?.asOf ?? null,
        buys24h: vols.get(m.id)?.buys ?? null,
        sells24h: vols.get(m.id)?.sells ?? null,
        ...terminal.get(m.id),
      }),
    ),
    nextCursor: rows.length > take ? page[page.length - 1]?.id ?? null : null,
    count: page.length,
  };
}

export async function getDiscoveryMarket(chainId: number, venueId: string, poolId: string) {
  const key = `${chainId}:${venueId}:${poolId.toLowerCase()}`;
  // Read indexed data only. Ingestion belongs to explicitly started workers.
  const row = await prisma.discoveredMarket.findUnique({ where: { id: key } });
  const market = asMarket(row);
  if (!market) return null;
  const relatedRows = await prisma.discoveredMarket.findMany({
    where: {
      chainId,
      OR: [{ baseAssetId: market.baseAssetId }, { quoteAssetId: market.baseAssetId }],
    },
    orderBy: [{ lastSwapAt: "desc" }, { createdAt: "desc" }],
    take: 20,
  });
  const related = relatedRows.map((r) => asMarket(r)!).filter(Boolean);
  const metricMarkets = [market, ...related.filter(m => m.id !== market.id)];
  const { assets, venues } = await maps(chainId, metricMarkets);
  const now = new Date();
  const vols = await volume24h(metricMarkets, assets, prisma, now);
  const terminal = await terminalWindows(metricMarkets, assets, prisma, now);
  const since = new Date(Date.now() - 86_400_000);
  const [swaps, priceAnchor] = await Promise.all([
    prisma.discoveredSwap.findMany({
      where: { marketId: market.id },
      orderBy: { timestamp: "desc" },
      take: 25,
    }),
    prisma.discoveredSwap.findFirst({
      where: { marketId: market.id, timestamp: { lte: since } },
      orderBy: { timestamp: "desc" },
      select: { priceQuote: true, timestamp: true },
    }),
  ]);
  const view = marketView(market, assets, venues, {
    volume24hQuote: vols.get(market.id)?.quote ?? null,
    volume24hUsd: vols.get(market.id)?.usd ?? null,
    trades24h: vols.get(market.id)?.trades ?? null,
    metricsComplete: vols.get(market.id)?.complete ?? false,
    metricsAsOf: vols.get(market.id)?.asOf ?? null,
    buys24h: vols.get(market.id)?.buys ?? null,
    sells24h: vols.get(market.id)?.sells ?? null,
    ...terminal.get(market.id),
  });
  const change24hPct = priceAnchor && isWindowAnchor(priceAnchor.timestamp.getTime(), now.getTime())
    ? percentChange(priceAnchor.priceQuote.toFixed(), market.priceQuote)
    : null;
  const swapPage = swaps.map((s) =>
    serializeSwap({
      id: s.id,
      marketId: s.marketId,
      txHash: s.txHash,
      logIndex: s.logIndex,
      blockNumber: s.blockNumber,
      timestamp: s.timestamp,
      trader: s.trader,
      sender: s.sender,
      amount0: s.amount0.toFixed(),
      amount1: s.amount1.toFixed(),
      baseAmount: s.baseAmount.toFixed(),
      quoteAmount: s.quoteAmount.toFixed(),
      priceQuote: s.priceQuote.toFixed(),
      priceUsd: s.priceUsd?.toFixed() ?? null,
      side: s.side as never,
      sqrtPriceX96: s.sqrtPriceX96,
      liquidity: s.liquidity,
    }),
  );
  return {
    market: { ...view, change24hPct },
    swaps: swapPage,
    nextSwapCursor: swaps.length === 25 ? swaps[swaps.length - 1]?.id ?? null : null,
    relatedMarkets: related
      .filter((m) => m.id !== market.id)
      .map((m) =>
        marketView(m, assets, venues, {
          volume24hQuote: vols.get(m.id)?.quote ?? null,
          volume24hUsd: vols.get(m.id)?.usd ?? null,
          trades24h: vols.get(m.id)?.trades ?? null,
          metricsComplete: vols.get(m.id)?.complete ?? false,
          metricsAsOf: vols.get(m.id)?.asOf ?? null,
          buys24h: vols.get(m.id)?.buys ?? null,
          sells24h: vols.get(m.id)?.sells ?? null,
          ...terminal.get(m.id),
        }),
      ),
    analyticsOnly: market.classification !== CLASSIFICATION.PAIRFI_NATIVE,
    chainLabel: "Robinhood Chain Mainnet · 4663",
  };
}

export async function getDiscoverySwaps(
  chainId: number,
  venueId: string,
  poolId: string,
  cursor?: string | null,
  limit = 25,
  minUsd?: number | null,
) {
  const key = `${chainId}:${venueId}:${poolId.toLowerCase()}`;
  // Read indexed data only. Ingestion belongs to explicitly started workers.
  // A missing market is not an empty trade history.
  const marketExists = await prisma.discoveredMarket.findUnique({ where: { id: key }, select: { id: true } });
  if (!marketExists) return null;
  const take = Math.min(Math.max(limit, 1), 50);
  const threshold =
    minUsd != null && Number.isFinite(minUsd) && minUsd > 0 ? minUsd : null;
  // When filtering by USD size, scan a wider retained window then trim — never invent rows.
  const scan = threshold != null ? Math.min(Math.max(take * 4, take), 200) : take;
  const swaps = await prisma.discoveredSwap.findMany({
    where: { marketId: key },
    orderBy: { timestamp: "desc" },
    take: scan + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const scanned = swaps.slice(0, scan);
  const mapped = scanned.map((s) =>
    serializeSwap({
      id: s.id,
      marketId: s.marketId,
      txHash: s.txHash,
      logIndex: s.logIndex,
      blockNumber: s.blockNumber,
      timestamp: s.timestamp,
      trader: s.trader,
      sender: s.sender,
      amount0: s.amount0.toFixed(),
      amount1: s.amount1.toFixed(),
      baseAmount: s.baseAmount.toFixed(),
      quoteAmount: s.quoteAmount.toFixed(),
      priceQuote: s.priceQuote.toFixed(),
      priceUsd: s.priceUsd?.toFixed() ?? null,
      side: s.side as never,
      sqrtPriceX96: s.sqrtPriceX96,
      liquidity: s.liquidity,
    }),
  );

  if (threshold == null) {
    const page = mapped.slice(0, take);
    return {
      swaps: page,
      nextCursor: swaps.length > take ? page[page.length - 1]?.id ?? null : null,
    };
  }

  const market = await prisma.discoveredMarket.findUnique({ where: { id: key }, select: { baseAssetId: true } });
  const base = market
    ? await prisma.discoveredAsset.findUnique({ where: { id: market.baseAssetId }, select: { decimals: true } })
    : null;
  const large = filterLargeTrades(mapped, base?.decimals ?? null, threshold);
  const page = large.trades.slice(0, take);
  return {
    swaps: page,
    nextCursor: large.trades.length > take || swaps.length > scan ? page[page.length - 1]?.id ?? null : null,
    minUsd: threshold,
    largeTradeUnavailableReason: large.unavailableReason,
  };
}


async function readStoredDiscoveryCandles(marketId: string, interval: string, take: number) {
  const newest = await prisma.discoveredCandle.findMany({
    where: { marketId, interval },
    orderBy: { openTime: "desc" },
    take,
  });
  return newest.reverse();
}

function serializeStoredCandle(c: Awaited<ReturnType<typeof readStoredDiscoveryCandles>>[number]) {
  return serializeCandle({
    marketId: c.marketId,
    interval: c.interval,
    openTime: c.openTime,
    open: c.open.toFixed(),
    high: c.high.toFixed(),
    low: c.low.toFixed(),
    close: c.close.toFixed(),
    openUsd: c.openUsd?.toFixed() ?? null,
    highUsd: c.highUsd?.toFixed() ?? null,
    lowUsd: c.lowUsd?.toFixed() ?? null,
    closeUsd: c.closeUsd?.toFixed() ?? null,
    volumeBase: c.volumeBase.toFixed(),
    volumeQuote: c.volumeQuote.toFixed(),
    volumeUsd: c.volumeUsd?.toFixed() ?? null,
    txCount: c.txCount,
    buyCount: c.buyCount,
    sellCount: c.sellCount,
  });
}

/** 6h is not stored. Roll retained 1h rows the same way the hosted dApp does. */
async function localSixHourCandles(marketId: string, limit: number) {
  const take = Math.min(Math.max(limit, 1), 1000);
  const hourlyLimit = Math.min(1000, take * 6);
  const hourlyRows = await readStoredDiscoveryCandles(marketId, "1h", hourlyLimit);
  const rows = hourlyRows.map(serializeStoredCandle) as HourlyCandleInput[];
  const oldest = rows.reduce<number | null>((min, candle) => {
    const time = Date.parse(candle.t);
    if (!Number.isFinite(time)) return min;
    return min == null || time < min ? time : min;
  }, null);
  const omitBucket = rows.length >= hourlyLimit && oldest != null ? sixHourOpenMs(oldest) : null;
  const candles = rollupHourlyCandles(rows, { omitBucket }).slice(-take);
  return {
    interval: "6h",
    history: "partial-indexed" as const,
    completeness: "unverified" as const,
    firstOpenTime: candles[0]?.t ?? null,
    lastOpenTime: candles.at(-1)?.t ?? null,
    retentionHours: null as number | null,
    candles,
  };
}

export async function getDiscoveryCandles(chainId: number, venueId: string, poolId: string, interval: string, limit = 400) {
  // Read indexed data only. Ingestion belongs to explicitly started workers.
  const key = `${chainId}:${venueId}:${poolId.toLowerCase()}`;
  // A missing market is not an empty candle history.
  const marketExists = await prisma.discoveredMarket.findUnique({ where: { id: key }, select: { id: true } });
  if (!marketExists) return null;
  // Hosted Discovery candles label retained history as partial-indexed.
  // Local reads use the same honest label: indexed rows only, never full-chain coverage.
  if (interval === "6h") return localSixHourCandles(key, limit);
  const take = Math.min(Math.max(limit, 1), 1000);
  const rows = await readStoredDiscoveryCandles(key, interval, take);
  return {
    interval,
    history: "partial-indexed" as const,
    completeness: undefined as undefined | "canonical" | "incomplete" | "unverified" | "expired",
    firstOpenTime: rows[0]?.openTime.toISOString() ?? null,
    lastOpenTime: rows.at(-1)?.openTime.toISOString() ?? null,
    retentionHours: null as number | null,
    candles: rows.map(serializeStoredCandle),
  };
}

export async function getDiscoveryAsset(chainId: number, address: string) {
  const addr = normalizeDiscoveryAddress(address);
  if (!addr) return null;
  const row = await prisma.discoveredAsset.findUnique({ where: { id: `${chainId}:${addr}` } });
  if (!row) return null;
  const asset = asAsset(row);
  const related = await prisma.discoveredMarket.findMany({
    where: { chainId, OR: [{ baseAssetId: asset.id }, { quoteAssetId: asset.id }] },
    orderBy: { createdAt: "desc" },
  });
  const markets = related.map((r) => asMarket(r)!);
  const { assets, venues } = await maps(chainId, markets);
  assets.set(asset.id, asset);
  const vols = await volume24h(markets, assets);
  return {
    asset: asset,
    marketCount: markets.length,
    markets: markets.map((m) =>
      marketView(m, assets, venues, {
        trades24h: vols.get(m.id)?.trades ?? null,
        metricsComplete: vols.get(m.id)?.complete ?? false,
        metricsAsOf: vols.get(m.id)?.asOf ?? null,
        buys24h: vols.get(m.id)?.buys ?? null,
        sells24h: vols.get(m.id)?.sells ?? null,
        volume24hQuote: vols.get(m.id)?.quote ?? null,
      }),
    ),
  };
}

export type DiscoverySearchOptions = {
  env?: LookupEnv;
  /** Omit to use the unconfigured reader. Null is an explicit missing reader. */
  reader?: ReadOnlyChainProvider | null;
  now?: () => string;
  clock?: () => number;
  clientId?: string;
  nowMs?: () => number;
  admissionStore?: import("./ca-rpc-admission").RpcAdmissionStore | null;
  /** Offline tests supply rows. Production omits this and reads the index. */
  index?: {
    assets: DiscoveryAssetRecord[];
    markets: DiscoveryMarketRecord[];
    venues?: DiscoveryVenueRecord[];
  };
};

function searchReader(options: DiscoverySearchOptions | undefined, env: LookupEnv): ReadOnlyChainProvider | null {
  if (options && Object.prototype.hasOwnProperty.call(options, "reader")) return options.reader ?? null;
  return configuredContractSearchReader(env);
}

async function finishDiscoverySearch(input: {
  q: string;
  chainId: number;
  assets: Array<{ address: string; symbol: string | null; name: string | null; metadataStatus: string }>;
  markets: ReturnType<typeof marketView>[];
  indexedMarkets: Array<{ venueId: string; poolId: string }>;
  queryStatus?: "invalid_address";
  env: LookupEnv;
  reader: ReadOnlyChainProvider | null;
  now?: () => string;
  clock?: () => number;
  clientId?: string;
  nowMs?: () => number;
  admissionStore?: DiscoverySearchOptions["admissionStore"];
}) {
  const annotated = annotateIndexedSearch(
    { assets: input.assets, markets: input.markets, ...(input.queryStatus ? { queryStatus: input.queryStatus } : {}) },
    { q: input.q, chainId: input.chainId },
  );
  const identity = await identifySearchQuery({
    q: input.q,
    chainId: input.chainId,
    indexedMarkets: input.indexedMarkets.map((market) => ({ venue: market.venueId, poolId: market.poolId })),
    env: input.env,
    reader: input.reader,
    now: input.now,
    clock: input.clock,
    clientId: input.clientId,
    nowMs: input.nowMs,
    admissionStore: input.admissionStore,
  });
  return {
    assets: input.assets,
    markets: input.markets,
    caSearch: annotated.caSearch,
    ...(input.queryStatus ? { queryStatus: input.queryStatus } : {}),
    identity,
  };
}

export async function searchDiscoveryApi(q: string, chainId = discoveryChainId(), options?: DiscoverySearchOptions) {
  const query = q.trim();
  const env: LookupEnv = options?.env ?? process.env;
  const reader = searchReader(options, env);
  if (invalidHexMarketQuery(query)) {
    return finishDiscoverySearch({
      q: query,
      chainId,
      assets: [],
      markets: [],
      indexedMarkets: [],
      queryStatus: "invalid_address",
      env,
      reader,
      now: options?.now,
      clock: options?.clock,
      clientId: options?.clientId,
      nowMs: options?.nowMs,
      admissionStore: options?.admissionStore,
    });
  }
  const blocked = discoverySearchShortCircuit({ q: query, chainId });
  if (blocked) {
    return finishDiscoverySearch({
      q: query,
      chainId,
      assets: [],
      markets: [],
      indexedMarkets: [],
      queryStatus: blocked.queryStatus,
      env,
      reader,
      now: options?.now,
      clock: options?.clock,
      clientId: options?.clientId,
      nowMs: options?.nowMs,
      admissionStore: options?.admissionStore,
    });
  }
  if (!query || (!normalizeDiscoveryAddress(query) && !/^0x[a-fA-F0-9]{64}$/.test(query) && query.length < 2)) {
    return finishDiscoverySearch({
      q: query,
      chainId,
      assets: [],
      markets: [],
      indexedMarkets: [],
      env,
      reader,
      now: options?.now,
      clock: options?.clock,
      clientId: options?.clientId,
      nowMs: options?.nowMs,
      admissionStore: options?.admissionStore,
    });
  }
  const addr = normalizeDiscoveryAddress(query);
  const poolId = /^0x[a-fA-F0-9]{64}$/.test(query) ? query.toLowerCase() : null;
  if (options?.index) {
    const found = searchDiscovery({
      q: query,
      assets: options.index.assets,
      markets: options.index.markets,
    });
    const assetMap = new Map(options.index.assets.map((asset) => [asset.id, asset]));
    for (const asset of found.assets) assetMap.set(asset.id, asset);
    const venues = new Map((options.index.venues ?? []).map((venue) => [venue.id, venue]));
    return finishDiscoverySearch({
      q: query,
      chainId,
      assets: found.assets.map((asset) => ({
        address: asset.address,
        symbol: asset.symbol,
        name: asset.name,
        metadataStatus: asset.metadataStatus,
      })),
      markets: found.markets.map((market) => marketView(market, assetMap, venues)),
      indexedMarkets: found.markets,
      env,
      reader,
      now: options.now,
      clock: options.clock,
      clientId: options.clientId,
      nowMs: options.nowMs,
      admissionStore: options.admissionStore,
    });
  }
  const pairParts = query
    .split(/[/\s]+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2 && p !== query);
  const assets = addr
    ? await prisma.discoveredAsset.findMany({
        where: { chainId, normalizedAddress: addr },
        take: 8,
      })
    : poolId
      ? []
      : await prisma.discoveredAsset.findMany({
          where: {
            chainId,
            OR: [
              { symbol: { equals: query, mode: "insensitive" } },
              { symbol: { startsWith: query, mode: "insensitive" } },
              { name: { startsWith: query, mode: "insensitive" } },
              ...pairParts.flatMap((p) => [
                { symbol: { equals: p, mode: "insensitive" as const } },
                { symbol: { startsWith: p, mode: "insensitive" as const } },
              ]),
            ],
          },
          take: 40,
        });
  const assetIds = assets.map((a) => a.id);
  const marketOr = [
    ...(poolId ? [{ poolId }] : []),
    // poolAddress is stored checksummed; a lowercase equality never matched, so compare every spelling.
    ...(addr ? [{ poolAddress: { in: poolAddressForms(query) } }, { poolId: addr }, { baseAssetId: `${chainId}:${addr}` }, { quoteAssetId: `${chainId}:${addr}` }] : []),
    ...(assetIds.length ? [{ baseAssetId: { in: assetIds } }, { quoteAssetId: { in: assetIds } }] : []),
  ];
  const markets = marketOr.length
    ? await prisma.discoveredMarket.findMany({
        where: { chainId, OR: marketOr },
        orderBy: [{ lastSwapAt: "desc" }, { createdBlock: "desc" }],
        take: 50,
      })
    : [];
  const found = searchDiscovery({
    q: query,
    assets: assets.map(asAsset),
    markets: markets.map((m) => asMarket(m)!),
  });
  const { assets: assetMap, venues } = await maps(chainId, found.markets);
  for (const a of found.assets) assetMap.set(a.id, a);
  const terminal = await terminalWindows(found.markets, assetMap);
  return finishDiscoverySearch({
    q: query,
    chainId,
    assets: found.assets.map((a) => ({
      address: a.address,
      symbol: a.symbol,
      name: a.name,
      metadataStatus: a.metadataStatus,
    })),
    markets: found.markets.map((m) => marketView(m, assetMap, venues, { ...terminal.get(m.id) })),
    indexedMarkets: found.markets,
    env,
    reader,
    now: options?.now,
    clock: options?.clock,
    clientId: options?.clientId,
    nowMs: options?.nowMs,
    admissionStore: options?.admissionStore,
  });
}

export async function getPairGraph(chainId: number, address: string) {
  const addr = normalizeDiscoveryAddress(address);
  if (!addr) return null;
  const row = await prisma.discoveredAsset.findUnique({ where: { id: `${chainId}:${addr}` } });
  if (!row) return null;
  const asset = asAsset(row);
  const related = await prisma.discoveredMarket.findMany({
    where: { chainId, OR: [{ baseAssetId: asset.id }, { quoteAssetId: asset.id }] },
  });
  const markets = related.map((r) => asMarket(r)!);
  const { assets, venues } = await maps(chainId, markets);
  assets.set(asset.id, asset);
  const volumes = await volume24h(markets, assets);
  return pairGraph({ asset, markets, assets, venues, volumes });
}

export async function getPairPassport(chainId: number, address: string) {
  const addr = normalizeDiscoveryAddress(address);
  if (!addr) return null;
  const row = await prisma.discoveredAsset.findUnique({ where: { id: `${chainId}:${addr}` } });
  if (!row) return null;
  const asset = asAsset(row);
  const related = await prisma.discoveredMarket.findMany({
    where: { chainId, OR: [{ baseAssetId: asset.id }, { quoteAssetId: asset.id }] },
  });
  const markets = related.map((r) => asMarket(r)!);
  const { assets, venues } = await maps(chainId, markets);
  assets.set(asset.id, asset);
  let pairFi: Parameters<typeof pairPassport>[0]["pairFi"] = null;
  try {
    const token = await nativePrisma.token.findUnique({
      where: { address: addr },
      include: { pairs: { select: { pairId: true, quoteAsset: true, status: true, bondingCurve: true, creator: true } } },
    });
    if (token) {
      pairFi = {
        applicable: true,
        creator: token.creator,
        pairs: token.pairs.map((p) => ({
          pairId: p.pairId,
          quoteAsset: p.quoteAsset,
          status: p.status,
          bondingCurve: p.bondingCurve,
          graduationState: p.status,
        })),
      };
    } else {
      pairFi = { applicable: false, creator: null, pairs: [] };
    }
  } catch {
    pairFi = null;
  }
  return pairPassport({ asset, markets, assets, venues, pairFi });
}

function bondingCurveProgress(realQuoteReserve: string | null | undefined, graduationTarget: string | null | undefined): string | null {
  const real = parsePlain(realQuoteReserve);
  const target = parsePlain(graduationTarget);
  if (!real || !target || target.unscaled === 0n) return null;
  const ratio = divPlain(real, target, 8);
  if (!ratio) return null;
  return formatPlain(ratio, { maxFrac: 6, minFrac: 0, grouping: false, stripTrailing: true });
}

async function pairFiNativeExtras(
  market: DiscoveryMarketRecord,
  baseAddress: string,
): Promise<PairFiNativePassport | null> {
  if (market.classification !== CLASSIFICATION.PAIRFI_NATIVE) return null;
  try {
    const [token, protocol] = await Promise.all([
      nativePrisma.token.findUnique({
        where: { address: baseAddress },
        include: {
          pairs: {
            include: { v4Graduation: true },
          },
        },
      }),
      nativePrisma.protocolState.findUnique({ where: { id: 1 } }),
    ]);
    const pair =
      token?.pairs.find((p) => p.pairId.toLowerCase() === market.poolId.toLowerCase()) ??
      token?.pairs.find((p) => p.quoteAsset.toLowerCase() === market.quoteAssetId.slice(market.quoteAssetId.indexOf(":") + 1)) ??
      token?.pairs[0] ??
      null;
    let postGradVenue: string | null = null;
    if (pair?.v4Graduation) postGradVenue = "Uniswap V4";
    else if (pair?.ammPool) postGradVenue = "Uniswap V2";
    return {
      applicable: true,
      creator: token?.creator ?? pair?.creator ?? null,
      pairId: pair?.pairId ?? market.poolId,
      role: pair ? (pair.isPrimary ? "primary" : "secondary") : null,
      bondingCurve: pair?.bondingCurve ?? null,
      bondingCurveProgress: pair
        ? bondingCurveProgress(pair.realQuoteReserve.toFixed(), pair.graduationTarget.toFixed())
        : null,
      graduationTarget: pair ? pair.graduationTarget.toFixed() : null,
      graduationStatus: pair?.status ?? null,
      creatorFeeBps: protocol?.creatorFeeBps ?? null,
      protocolFeeBps: protocol?.protocolFeeBps ?? null,
      postGradVenue,
    };
  } catch {
    return {
      applicable: true,
      creator: null,
      pairId: market.poolId,
      role: null,
      bondingCurve: null,
      bondingCurveProgress: null,
      graduationTarget: null,
      graduationStatus: null,
      creatorFeeBps: null,
      protocolFeeBps: null,
      postGradVenue: null,
    };
  }
}

export async function getMarketPassport(chainId: number, venueId: string, poolId: string) {
  const key = `${chainId}:${venueId}:${poolId.toLowerCase()}`;
  const row = await prisma.discoveredMarket.findUnique({ where: { id: key } });
  const market = asMarket(row);
  if (!market) return null;
  const relatedRows = await prisma.discoveredMarket.findMany({
    where: {
      chainId,
      OR: [{ baseAssetId: market.baseAssetId }, { quoteAssetId: market.baseAssetId }],
    },
    orderBy: { createdAt: "desc" },
  });
  const related = relatedRows.map((r) => asMarket(r)!);
  const metricMarkets = [market, ...related.filter(m => m.id !== market.id)];
  const { assets, venues } = await maps(chainId, metricMarkets);
  const vols = await volume24h(metricMarkets, assets);
  const since = new Date(Date.now() - 86_400_000);
  const [traderGroups, candleCount, priceAnchor, baseAsset] = await Promise.all([
    prisma.discoveredSwap.groupBy({
      by: ["trader"],
      where: { marketId: market.id, trader: { not: null } },
    }),
    prisma.discoveredCandle.count({ where: { marketId: market.id } }),
    prisma.discoveredSwap.findFirst({
      where: { marketId: market.id, timestamp: { lte: since } },
      orderBy: { timestamp: "desc" },
      select: { priceQuote: true, timestamp: true },
    }),
    Promise.resolve(assets.get(market.baseAssetId) ?? null),
  ]);
  const uniqueFromGroup = traderGroups.filter((g) => g.trader).length;
  const uniqueTraders = uniqueFromGroup > 0 ? uniqueFromGroup : market.tradeCount > 0 ? null : 0;
  const pairFi = await pairFiNativeExtras(market, baseAsset?.normalizedAddress ?? market.baseAssetId.split(":")[1] ?? "");
  return buildMarketPassport({
    market,
    assets,
    venues,
    relatedMarkets: related,
    volumes: vols,
    uniqueTraders,
    candleCount,
    price24hAgoQuote: priceAnchor && isWindowAnchor(priceAnchor.timestamp.getTime(), since.getTime() + 86_400_000)
      ? priceAnchor.priceQuote.toFixed()
      : null,
    pairFi,
  });
}

export async function discoveryStatus() {
  const chainId = discoveryChainId();
  // One connection for the whole status read. Six parallel counts were starving the
  // two-slot pool and turning a healthy catalog into HTTP 503 checkout timeouts.
  const [markets, assets, swaps, checkpoints, venueGroups, bounds] = await prisma.$transaction(async (tx) => {
    const markets = await tx.discoveredMarket.count({ where: { chainId } });
    const assets = await tx.discoveredAsset.count({ where: { chainId } });
    const swaps = await tx.discoveredSwap.count({ where: { market: { chainId } } });
    const checkpoints = await tx.discoveryIndexerState.findMany({ where: { chainId } });
    const venueGroups = await tx.discoveredMarket.groupBy({
      by: ["venueId"],
      where: { chainId },
      _count: { id: true },
    });
    const bounds = await tx.discoveredMarket.aggregate({
      where: { chainId },
      _min: { createdBlock: true },
      _max: { createdBlock: true },
    });
    return [markets, assets, swaps, checkpoints, venueGroups, bounds] as const;
  }, { maxWait: 3_000, timeout: 8_000 });
  const marketsByVenue = Object.fromEntries(venueGroups.map((g) => [g.venueId, g._count.id]));
  const target = checkpoints.find((c) => c.venueId === CATALOG_TARGET_VENUE);
  const v4History = checkpoints.find((c) => c.venueId === "uniswap-v4-history");
  const v2History = checkpoints.find((c) => c.venueId === "uniswap-v2-history");
  const cap = target?.lastBlock ?? 0n;
  return {
    chainId,
    markets,
    assets,
    swaps,
    marketsByVenue,
    earliestCreatedBlock: bounds._min.createdBlock?.toString() ?? null,
    latestCreatedBlock: bounds._max.createdBlock?.toString() ?? null,
    history: {
      targetEnd: cap > 0n ? cap.toString() : null,
      v4Last: v4History?.lastBlock.toString() ?? null,
      v2Last: v2History?.lastBlock.toString() ?? null,
      v4Complete: cap > 0n && historyScanComplete(v4History, cap),
      v2Complete: cap > 0n && historyScanComplete(v2History, cap),
    },
    checkpoints: checkpoints.map((c) => ({
      venueId: c.venueId,
      lastBlock: c.lastBlock.toString(),
      safeBlock: c.safeBlock.toString(),
      startBlock: c.startBlock.toString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
    freshness: freshnessFromCheckpoints(checkpoints.map((c) => ({
      venueId: c.venueId,
      lastBlock: c.lastBlock,
      safeBlock: c.safeBlock,
      updatedAt: c.updatedAt,
    }))),
    readOnly: true,
    tradingEnabled: false,
    liquidityEvidence: "historical" as const,
    contractDiscovery: {
      indexerEnabled: CONTRACT_DISCOVERY_INDEXER_ENABLED,
      pollerReads: contractPollerReads(),
      coverage: (
        await readContractCoverage({
          async query<T>(text: string, params: readonly unknown[] = []) {
            const rows = await prisma.$queryRawUnsafe<T[]>(text, ...params);
            return { rows };
          },
        })
      ).coverage,
    },
  };
}
