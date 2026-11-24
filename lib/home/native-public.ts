import { parseNativeFilters, nativeFilterQuery, nativeMarketPredicate, nativeMarketOrder, type NativeFilters } from "@/lib/home/filters";
import { relativePerformance } from "@/lib/analytics/relative";
import { ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { CLASSIFICATION } from "@/lib/discovery/constants";
import { prisma } from "@/lib/db";
import { PUBLIC_COPY, publicMarketStatusLabel } from "@/lib/home/public-copy";
import { isQuarantineStorageError, publicNativePairWhere, QUARANTINE_PUBLIC_UNAVAILABLE } from "@/lib/indexer/public-quarantine";
import { indexerFollowsLiveFactory } from "@/lib/indexer/live-factory";
import { overviewLiquidityUsd } from "@/lib/markets/stats";

export { PUBLIC_COPY, publicMarketStatusLabel };

export type NativeHomeDisplaySource = {
  status?: string | null;
  statusLabel?: string | null;
  change24hPct?: string | null;
  metricsAsOf?: string | null;
};

/** Use a market summary only when the home row never carried the field. A resolved null stays null. */
export function nativeHomeRowNeedsSummary(row: NativeHomeDisplaySource): boolean {
  const statusMissing = !row.status && !row.statusLabel;
  const changeDropped = row.change24hPct == null && row.metricsAsOf == null;
  return statusMissing || changeDropped;
}

/** Keep a real zero. Reject blanks and non-numeric values instead of inventing a return. */
export function numericMarketChange(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Copy status and 24h from the authoritative market summary.
 * Does not invent a percent when that summary has no numeric return.
 */
export function mergeNativeHomeDisplay<T extends NativeHomeDisplaySource>(
  row: T,
  summary: { status?: string | null; change24h?: unknown } | null,
): T & { status?: string; statusLabel?: string; change24hPct: string | null } {
  const status = row.status || (typeof summary?.status === "string" && summary.status ? summary.status : "");
  const statusLabel = row.statusLabel || (status ? publicMarketStatusLabel(status) : "");
  let change24hPct = row.change24hPct ?? null;
  const change = numericMarketChange(summary?.change24h);
  if (change24hPct == null && row.metricsAsOf == null && change != null) {
    change24hPct = String(change);
  }
  return { ...row, ...(status ? { status } : {}), ...(statusLabel ? { statusLabel } : {}), change24hPct };
}

export type PublicNativeMarketRow = {
  id: string;
  source: "pairfi";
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
  native: true;
  tradingEnabled: boolean;
  status: string;
  statusLabel: string;
};

export type PublicNativeMarketsResult = {
  markets: PublicNativeMarketRow[];
  count: number | null;
  nextOffset: number | null;
  pairFiCount: number | null;
  discoveryCount: number | null;
  discoveryError: null;
  nativeError: string | null;
  filters?: NativeFilters;
  publicData?: { available: boolean; source: string; coverage: "complete"; scope: string; asOf: null };
  board: "pairfi";
  venue: "pairfi";
};

const DAY_MS = 86_400_000;

function empty(nativeError: string | null, count = 0): PublicNativeMarketsResult {
  return {
    markets: [],
    count: nativeError ? null : count,
    nextOffset: null,
    pairFiCount: nativeError ? null : count,
    discoveryCount: 0,
    discoveryError: null,
    nativeError,
    board: "pairfi",
    venue: "pairfi",
  };
}

/**
 * Public V1 market list. PairFi-launched rows only.
 * Does not read the external discovery catalog or the discovery oracle.
 */
export async function listPublicNativeMarkets(params: Partial<NativeFilters> = {}): Promise<PublicNativeMarketsResult> {
  const filters = parseNativeFilters(new URLSearchParams(Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])));
  const { limit, offset } = filters;
  const finish = (result: PublicNativeMarketsResult): PublicNativeMarketsResult => ({
    ...result, filters,
    publicData: { available: !result.nativeError, source: "PairFi Native · 46630", coverage: "complete", scope: `Native markets page · ${nativeFilterQuery(filters)}`, asOf: null },
  });
  try {
    const follows = await indexerFollowsLiveFactory({ throwOnError: true });
    if (!follows) {
      return finish(empty(PUBLIC_COPY.nativeUnavailable));
    }
    const where = publicNativePairWhere(nativeMarketPredicate(filters));
    const [count, pairs] = await Promise.all([
      prisma.pair.count({ where }),
      prisma.pair.findMany({
        where,
        include: { base: true, quote: true },
        orderBy: nativeMarketOrder,
        skip: offset,
        take: limit,
      }),
    ]);
    if (pairs.length === 0) return finish(empty(null, count));
    const since = new Date(Date.now() - DAY_MS);
    const ids = pairs.map((p) => p.pairId);
    const [tradeCounts, changes] = await Promise.all([
      prisma.trade.groupBy({
        by: ["pairId"],
        where: { pairId: { in: ids }, timestamp: { gte: since } },
        _count: { _all: true },
      }),
      Promise.all(ids.map((id) => relativePerformance(id, "24h").catch(() => null))),
    ]);
    const trades24h = new Map(tradeCounts.map((row) => [row.pairId, row._count._all]));
    const markets: PublicNativeMarketRow[] = pairs.map((p, index) => {
      const rel = changes[index];
      const change = rel && !rel.insufficientData && rel.tokenReturn != null ? String(rel.tokenReturn) : null;
      const olderThanDay = Date.now() - p.createdAt.getTime() >= DAY_MS;
      const liquidityUsd = overviewLiquidityUsd({
        status: p.status,
        storedLiquidityUsd: p.liquidityUsd.toFixed(),
        realQuoteReserve: p.realQuoteReserve.toFixed(),
        quoteDecimals: p.quote.decimals,
        quoteUsd: p.quote.priceUsd?.toFixed() ?? null,
      });
      return {
        id: `pairfi:${p.pairId}`,
        source: "pairfi",
        href: `/pairs/${p.pairId}`,
        pair: `${p.base.symbol}/${p.quote.symbol}`,
        base: { address: p.base.address, symbol: p.base.symbol, name: p.base.name },
        quote: { address: p.quote.address, symbol: p.quote.symbol, name: p.quote.name },
        priceUsd: p.priceUsd.toFixed(),
        priceQuote: p.priceQuote.toFixed(),
        change24hPct: change,
        liquidityUsd,
        volume24hUsd: p.volume24hUsd.toFixed(),
        trades: p.tradeCount,
        trades24h: trades24h.get(p.pairId) ?? 0,
        metricsCoverage: change == null && olderThanDay && p.tradeCount > 0 ? "incomplete" : "complete",
        metricsAsOf: null, // Fetch time is not indexer observation time.
        createdAt: p.createdAt.toISOString(),
        lastTradeAt: p.lastTradeAt?.toISOString() ?? null,
        venueId: "pairfi-native",
        venueLabel: "PairFi",
        classification: CLASSIFICATION.PAIRFI_NATIVE,
        chainId: ROBINHOOD_TESTNET_CHAIN_ID,
        chainLabel: "Robinhood Chain Testnet · 46630",
        native: true,
        tradingEnabled: p.status === "ACTIVE_CURVE" || p.status === "GRADUATED",
        status: p.status,
        statusLabel: publicMarketStatusLabel(p.status),
      };
    });
    const nextOffset = offset + markets.length < count ? offset + markets.length : null;
    return finish({
      markets,
      count,
      nextOffset,
      pairFiCount: count,
      discoveryCount: 0,
      discoveryError: null,
      nativeError: null,
      board: "pairfi",
      venue: "pairfi",
    });
  } catch (err) {
    if (isQuarantineStorageError(err)) return finish(empty(QUARANTINE_PUBLIC_UNAVAILABLE));
    return finish(empty(PUBLIC_COPY.nativeUnavailable));
  }
}
