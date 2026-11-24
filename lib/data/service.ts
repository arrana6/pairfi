import { getIndexedAnalytics, indexedScope } from "@/lib/analytics/indexed";
import { scope, observedSum, weightedReturn, type MetricCoverage } from "@/lib/analytics/coverage";
import { prisma } from "@/lib/db";
import { serializeTrade } from "@/lib/api/serialize";
import { classifyGraduationKind, holderProtocolLabel, matchesGraduationSearch, protocolExcludedWallets } from "@/lib/graduation";
import { listMarkets as listIndexerMarkets, marketWhere, marketQueryPlan, pairInclude, sortMarkets, summarize, type MarketSort } from "@/lib/api/markets";
import { getHomeStats as getIndexerStats } from "@/lib/api/stats";
import { correlation, normalizedSeries, relativePerformance } from "@/lib/analytics/relative";
import { marketHealth } from "@/lib/analytics/health";
import { BUCKETS, PERIOD_SECONDS, toNumber } from "@/lib/analytics/math";
import type { Asset, Market, Narrative, RelativePerformance } from "@/lib/api/types";
import { LOCAL_CHAIN_ID } from "@/lib/chain/config";
import { readOnchainRegistryAssets } from "@/lib/chain/registry-assets.server";
import { liveChainId, liveExplorerUrl, WETH_ROBINHOOD } from "@/lib/data/config";
import { dataMode, isLiveData, previewLockTrading, v4TradingEnabled } from "@/lib/data/mode";
import { indexerFollowsLiveFactory } from "@/lib/indexer/live-factory";
import {
  chartHistoryAfterSuppression,
  combinedRecoveryView,
  recoveryHidesPostAncestor,
  recoveryViewFromRow,
  suppressGappedCandles,
  tradeFallsInGap,
  tradeIsCanonical,
  type HistoryGapStamp,
  type RecoveryView,
} from "@/lib/indexer/chart-gaps";
import {
  activeTokenQuarantineExclusion,
  isQuarantineStorageError,
  publicNativePairWhere,
  QUARANTINE_PUBLIC_UNAVAILABLE,
  quarantineHidesMarket,
  QuarantineUnavailableError,
} from "@/lib/indexer/public-quarantine";
import { findLaunchedToken, normalizeTokenAddress, TOKEN_NOT_FOUND_MESSAGE } from "@/lib/indexer/launched-token";
import { cached, cacheKey } from "@/lib/data/cache";
import { geckoListPools, geckoOhlcv, geckoPool, geckoSearchPools, geckoToken, geckoTrades, coingeckoTokenPrices, coingeckoSimplePrice } from "@/lib/data/providers/coingecko";
import { uniswapFactoryPairCount, uniswapRecentPools } from "@/lib/data/providers/uniswap";
import { cmcSpotPairs, cmcRobinhoodSupported } from "@/lib/data/providers/cmc";
import { blockscoutTokenHolders } from "@/lib/data/providers/blockscout";
import { CHART_CANDLE_LIMIT, CHART_TRADE_FETCH_LIMIT } from "@/lib/chart/config";
import { chartHistory } from "@/lib/chart/history";
import { aggregateOhlcv, ohlcvToApiCandle } from "@/lib/chart/ohlcv";
import { NARRATIVE_DEFS } from "@/lib/data/classify";
import { gtTradesToTrades, livePoolToMarket, liveTokenToAsset, mergePools, ohlcvToCandles, relativeFromChanges } from "@/lib/data/normalize";
import type {
  AssetDetailResult,
  AssetListResult,
  ChartResult,
  DataMeta,
  HoldersResult,
  MarketDetailResult,
  MarketListResult,
  NarrativeListResult,
  SearchPayload,
  StatsResult,
  TradesResult,
} from "@/lib/data/types";
import type { LivePool } from "@/lib/data/types";
import { mergeDiscoverySearch } from "@/lib/home/search";
import { getDiscoveryAsset } from "@/lib/discovery/queries";
import { discoveryChainId } from "@/lib/discovery/venues";

const ZERO = "0x0000000000000000000000000000000000000000";

function meta(sources: string[], warnings: string[] = []): DataMeta {
  return { mode: dataMode(), sources, generatedAt: new Date().toISOString(), warnings, chainId: isLiveData() ? liveChainId() : Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? LOCAL_CHAIN_ID) };
}


async function nativeVisibility(pairId: string): Promise<"visible" | "hidden" | "absent" | "unavailable"> {
  try {
    const pair = await prisma.pair.findUnique({
      where: { pairId },
      select: {
        quarantine: { select: { releasedAt: true } },
        base: { select: { quarantine: { select: { releasedAt: true } } } },
      },
    });
    if (!pair) return "absent";
    return quarantineHidesMarket(pair.quarantine, pair.base.quarantine) ? "hidden" : "visible";
  } catch (err) {
    if (isQuarantineStorageError(err)) return "unavailable";
    throw err;
  }
}

function demoMeta(): DataMeta {
  return meta(["indexer"], []);
}

function withSource(markets: Market[]): Market[] {
  return markets.map((m) => ({ ...m, dataSource: "indexer" as const, dex: m.dex ?? null }));
}

export function dataFlags() {
  return {
    dataMode: dataMode(),
    previewLockTrading: previewLockTrading(),
    v4TradingEnabled: v4TradingEnabled(),
    liveExplorer: isLiveData() ? liveExplorerUrl() : null,
    liveChainId: liveChainId(),
  };
}

async function loadLiveCatalog(): Promise<{ pools: LivePool[]; sources: string[]; warnings: string[] }> {
  return cached(cacheKey(["live", "catalog", "v2"]), 45_000, async () => {
    const sources: string[] = [];
    const warnings: string[] = [];
    const groups: LivePool[][] = [];

    const gt = await geckoListPools().then(
      (pools) => {
        sources.push("geckoterminal");
        return pools;
      },
      (err: Error) => {
        warnings.push(`GeckoTerminal: ${err.message}`);
        return [] as LivePool[];
      },
    );
    if (gt.length) groups.push(gt);

    const cmc = await cmcSpotPairs().then(
      (pools) => {
        if (pools.length) sources.push("cmc");
        return pools;
      },
      (err: Error) => {
        warnings.push(`CoinMarketCap: ${err.message}`);
        return [] as LivePool[];
      },
    );
    if (cmc.length) groups.push(cmc);

    if (!groups.length) {
      const uni = await uniswapRecentPools(48).then(
        (pools) => {
          sources.push("uniswap-v2");
          return pools;
        },
        (err: Error) => {
          warnings.push(`Uniswap V2: ${err.message}`);
          return [] as LivePool[];
        },
      );
      if (uni.length) groups.push(uni);
    } else {
      // Enrichment only — do not replace GT/CMC with a thin V2 sample.
      const uni = await uniswapRecentPools(24).catch(() => [] as LivePool[]);
      if (uni.length) {
        sources.push("uniswap-v2");
        groups.push(uni);
      }
    }

    const pools = mergePools(groups);
    await enrichQuoteMetrics(pools, sources);

    const supported = await cmcRobinhoodSupported().catch(() => ({ id: null, name: null }));
    if (!cmcApiNote() && supported.id) warnings.push("CMC_API_KEY not set — CoinMarketCap DEX quotes skipped.");
    return { pools, sources: sources.length ? sources : ["none"], warnings };
  });
}

function isWethAddress(addr: string): boolean {
  return addr.toLowerCase() === WETH_ROBINHOOD.toLowerCase();
}

type CgPrice = { usd: number; usd_24h_change?: number };

/** Fill missing USD / 24h quote returns. Never invents numbers; skips if providers have nothing. */
async function enrichQuoteMetrics(pools: LivePool[], sources: string[]): Promise<void> {
  const needTokenPrice = pools
    .filter((p) => p.priceUsd === null || p.quotePriceUsd === null || p.change24h === null || p.quoteChange24h === null)
    .flatMap((p) => [p.base.address, p.quote.address]);
  const needEth = pools.some((p) => isWethAddress(p.quote.address));

  const [prices, eth] = await Promise.all([
    needTokenPrice.length
      ? coingeckoTokenPrices(needTokenPrice).catch((): Record<string, CgPrice> => ({}))
      : Promise.resolve({} as Record<string, CgPrice>),
    needEth
      ? coingeckoSimplePrice(["ethereum"]).catch((): Record<string, CgPrice> => ({}))
      : Promise.resolve({} as Record<string, CgPrice>),
  ]);

  if (Object.keys(prices).length && !sources.includes("coingecko")) sources.push("coingecko");
  const ethRow = eth.ethereum;
  if (ethRow && !sources.includes("coingecko")) sources.push("coingecko");

  for (const p of pools) {
    const bp = prices[p.base.address];
    const qp = prices[p.quote.address];
    if (p.priceUsd === null && bp) p.priceUsd = bp.usd;
    if (p.change24h === null && bp?.usd_24h_change !== undefined) p.change24h = bp.usd_24h_change;
    if (p.quotePriceUsd === null && qp) p.quotePriceUsd = qp.usd;
    if (p.quoteChange24h === null && qp?.usd_24h_change !== undefined) p.quoteChange24h = qp.usd_24h_change;
    if (isWethAddress(p.quote.address) && ethRow) {
      if (p.quoteChange24h === null && ethRow.usd_24h_change !== undefined) p.quoteChange24h = ethRow.usd_24h_change;
      if (p.quotePriceUsd === null && Number.isFinite(ethRow.usd)) p.quotePriceUsd = ethRow.usd;
    }
  }
}

function cmcApiNote(): boolean {
  return Boolean(process.env.CMC_API_KEY?.trim());
}

async function liveMarkets(): Promise<{ markets: Market[]; sources: string[]; warnings: string[] }> {
  const { pools, sources, warnings } = await loadLiveCatalog();
  if (!pools.length && (warnings.length || sources.includes("none"))) throw new Error("Live market data is unavailable");
  return { markets: pools.map(livePoolToMarket), sources, warnings };
}

function filterSort(list: Market[], opts: {
  quote?: string;
  type?: string;
  status?: string;
  narrative?: string;
  creator?: string;
  q?: string;
  sort?: MarketSort;
  limit?: number;
}): Market[] {
  let next = list;
  if (opts.quote) next = next.filter((m) => m.quote.address.toLowerCase() === opts.quote!.toLowerCase());
  if (opts.type) next = next.filter((m) => m.quote.type === opts.type);
  if (opts.status) next = next.filter((m) => m.status === opts.status);
  if (opts.narrative) next = next.filter((m) => m.narratives.includes(opts.narrative!));
  if (opts.creator) next = next.filter((m) => m.creator.toLowerCase() === opts.creator!.toLowerCase());
  if (opts.q) {
    const q = opts.q.trim().toLowerCase();
    next = next.filter(
      (m) =>
        m.base.symbol.toLowerCase().includes(q) ||
        m.base.name.toLowerCase().includes(q) ||
        m.quote.symbol.toLowerCase().includes(q) ||
        m.base.address.toLowerCase() === q ||
        matchesGraduationSearch(q, {
          pairId: m.pairId,
          ammPool: m.ammPool,
          bondingCurve: m.bondingCurve,
          v4: m.v4,
        }),
    );
  }
  const sorted = sortMarkets([...next], opts.sort ?? "trending");
  return opts.limit ? sorted.slice(0, opts.limit) : sorted;
}

export async function serviceListMarkets(opts: {
  quote?: string;
  type?: string;
  status?: string;
  narrative?: string;
  creator?: string;
  q?: string;
  sort?: MarketSort;
  limit?: number;
}): Promise<MarketListResult> {
  if (!isLiveData()) {
    const markets = withSource(await listIndexerMarkets(opts));
    const totalMatching = await prisma.pair.count({ where: marketWhere(opts) });
    const plan = marketQueryPlan(opts);
    const coverage = indexedScope("Current state / 24h", markets.length, totalMatching, "SAMPLED",
      plan.databaseOrder ? "Display page ordered across all matching indexed markets; count is returned rows, totalMatching is the denominator."
        : `Ranked within at most ${plan.take} highest-volume candidates; not a global ranking.`);
    return { markets, count: markets.length, totalMatching, meta: { ...demoMeta(), coverage } };
  }
  const { markets, sources, warnings } = await liveMarkets();
  if (!markets.length && sources.includes("none")) {
    throw new Error("Live market data is unavailable. Robinhood providers returned no pairs.");
  }
  const filtered = filterSort(markets, opts);
  return { markets: filtered, count: filtered.length, meta: { ...meta(sources, warnings),
    coverage: scope("SOURCE_LIMITED", sources.join(", "), "Returned provider catalog", "Provider observation", filtered.length, null, "Bounded provider catalog; protocol-wide coverage is unknown.") } };
}

async function findLivePool(pairId: string): Promise<LivePool | null> {
  const id = pairId.toLowerCase();
  const catalog = await loadLiveCatalog();
  const hit = catalog.pools.find((p) => p.pairId === id || p.address === id);
  if (hit) return hit;
  const fresh = await geckoPool(id);
  if (!fresh) throw new Error("Market lookup is unavailable");
  const sources = [...catalog.sources];
  await enrichQuoteMetrics([fresh], sources);
  return fresh;
}

export async function serviceGetMarket(pairId: string): Promise<MarketDetailResult | null> {
  const id = pairId.toLowerCase();
  if (!isLiveData()) {
    const visibility = await nativeVisibility(id);
    if (visibility === "unavailable") throw new QuarantineUnavailableError();
    if (visibility !== "visible") return null;
    const pair = await prisma.pair.findUnique({ where: { pairId: id }, include: pairInclude });
    if (!pair) return null;
    const [summary, sinceLaunch, corr, tradesLast24h] = await Promise.all([
      summarize(pair),
      relativePerformance(id, "launch"),
      correlation(id),
      prisma.trade.count({ where: { pairId: id, timestamp: { gte: new Date(Date.now() - 86_400_000) } } }),
    ]);
    const health = marketHealth({
      liquidityUsd: toNumber(pair.liquidityUsd),
      volume24hUsd: toNumber(pair.volume24hUsd),
      holderCount: pair.holderCount,
      ageSeconds: (Date.now() - pair.createdAt.getTime()) / 1000,
      oracleHealthy: pair.quote.oracleStatus === "HEALTHY",
      tradesLast24h,
      status: pair.status,
    });
    return {
      market: { ...summary, dataSource: "indexer", dex: null },
      sinceLaunch,
      correlation: corr,
      health,
      quoteAsset: { ...pair.quote, oracleUpdatedAt: pair.quote.oracleUpdatedAt },
      meta: demoMeta(),
    };
  }

  const pool = await findLivePool(id);
  if (!pool) return null;
  const [baseInfo, quoteInfo] = await Promise.all([geckoToken(pool.base.address), geckoToken(pool.quote.address)]);
  if (baseInfo) pool.base = { ...pool.base, ...baseInfo };
  if (quoteInfo) pool.quote = { ...pool.quote, ...quoteInfo };
  const market = livePoolToMarket(pool);
  const health = marketHealth({
    liquidityUsd: Number(market.liquidityUsd ?? 0),
    volume24hUsd: Number(market.volume24hUsd ?? 0),
    holderCount: market.holderCount ?? 0,
    ageSeconds: (Date.now() - new Date(market.createdAt).getTime()) / 1000,
    oracleHealthy: market.quote.oracleStatus === "HEALTHY",
    tradesLast24h: market.tradeCount,
    status: market.status,
  });
  const sinceLaunch = relativeFromChanges("launch", market.change24h, market.quoteChange24h);
  return {
    market,
    sinceLaunch,
    correlation: null,
    health,
    quoteAsset: { ...market.quote, oracleUpdatedAt: market.quote.priceUsd ? new Date().toISOString() : null },
    meta: meta(["geckoterminal"], []),
  };
}

export async function serviceChart(pairId: string, bucket: string, limit: number): Promise<ChartResult | { error: string; status?: number }> {
  if (!BUCKETS[bucket]) return { error: `Unsupported bucket. Use one of ${Object.keys(BUCKETS).join(", ")}` };
  const id = pairId.toLowerCase();
  const cap = Math.min(Math.max(limit, 1), CHART_CANDLE_LIMIT * 5);
  if (!isLiveData()) {
    const visibility = await nativeVisibility(id);
    if (visibility === "unavailable") return { error: QUARANTINE_PUBLIC_UNAVAILABLE, status: 503 };
    if (visibility === "hidden") return { error: "This market is not on the canonical chain." };
    const [rows, trades, pair, gapRows, recoveryRows] = await Promise.all([
      prisma.priceSnapshot.findMany({
        where: { pairId: id, bucket },
        orderBy: { timestamp: "desc" },
        take: cap,
      }),
      prisma.trade.findMany({
        where: { pairId: id },
        orderBy: [{ timestamp: "desc" }, { logIndex: "desc" }],
        take: CHART_TRADE_FETCH_LIMIT,
        select: { timestamp: true, priceQuote: true, priceUsd: true, valueUsd: true, venue: true, blockNumber: true },
      }),
      prisma.pair.findUnique({ where: { pairId: id }, select: { tradeCount: true } }),
      prisma.priceHistoryGap.findMany({ where: { pairId: id, bucket } }),
      prisma.canonicalRecovery.findMany({
        where: { projector: "native", chainId: LOCAL_CHAIN_ID, status: { not: "refused" } },
        orderBy: { recordedAt: "desc" },
      }),
    ]);
    if (!pair) return { error: "Market lookup is unavailable" };
    rows.reverse();
    const recovery: RecoveryView | null = combinedRecoveryView(recoveryRows.map(recoveryViewFromRow));
    const gaps: HistoryGapStamp[] = gapRows.map((gap) => ({ bucket: gap.bucket, openTime: gap.openTime }));
    const canonicalTrades = trades.filter((trade) => tradeIsCanonical(trade.blockNumber, recovery) && !tradeFallsInGap(trade.timestamp, gaps));
    const chronological = canonicalTrades.slice().reverse();
    // Curve fills and later V4/V2 swaps share this pair id. Later venues extend the same series.
    const aggregated = aggregateOhlcv(chronological, bucket).slice(-cap).map(ohlcvToApiCandle);
    const tradeCandles = suppressGappedCandles(bucket, aggregated, gaps);
    const hidden = new Set(gaps.map((gap) => gap.openTime.getTime()));
    const visibleRows = rows.filter((row) => !hidden.has(row.timestamp.getTime()));
    const suppressed = chartHistoryAfterSuppression({
      gaps: gaps.length,
      recoveryOpen: recoveryHidesPostAncestor(recovery),
      dropped: canonicalTrades.length !== trades.length || tradeCandles.length !== aggregated.length,
    });
    const history = suppressed === "incomplete"
      ? "incomplete"
      : chartHistory({
          candleCount: tradeCandles.length,
          indexedTrades: pair?.tradeCount ?? chronological.length,
          fetchedTrades: chronological.length,
        });
    return {
      bucket,
      candles: visibleRows.map((r) => ({
        t: r.timestamp.toISOString(),
        o: r.open.toString(),
        h: r.high.toString(),
        l: r.low.toString(),
        c: r.close.toString(),
        cUsd: r.closeUsd.toString(),
        quoteUsd: r.quoteUsd.toString(),
        v: r.volumeUsd.toString(),
        mcap: r.marketCapUsd.toString(),
        liq: r.liquidityUsd.toString(),
        n: r.trades,
      })),
      tradeCandles,
      history,
      meta: demoMeta(),
    };
  }

  const map: Record<string, { tf: "minute" | "hour" | "day"; agg: number } | null> = {
    "1m": { tf: "minute", agg: 1 },
    "5m": { tf: "minute", agg: 5 },
    "15m": { tf: "minute", agg: 15 },
    "1h": { tf: "hour", agg: 1 },
    "4h": { tf: "hour", agg: 4 },
    "1d": { tf: "day", agg: 1 },
    "1w": null,
  };
  const spec = map[bucket];
  if (!spec) {
    return { bucket, candles: [], tradeCandles: [], history: "empty", meta: meta(["geckoterminal"], [`No OHLCV mapping for interval ${bucket}`]) };
  }
  const rows = await geckoOhlcv(id, spec.tf, spec.agg, Math.min(cap, 1000));
  const pool = await findLivePool(id);
  const candles = ohlcvToCandles(rows, pool?.quotePriceUsd ?? null);
  return { bucket, candles, tradeCandles: candles, history: candles.length ? "complete" : "empty", meta: meta(["geckoterminal"]) };
}

export async function serviceRelative(pairId: string, period: string): Promise<{
  performance: RelativePerformance;
  series: { bucket: string; points: { t: string; token: number; quote: number }[] };
  periods: RelativePerformance[];
} | { error: string }> {
  const PERIODS = [...Object.keys(PERIOD_SECONDS), "launch"];
  if (!PERIODS.includes(period)) return { error: `Unsupported period. Use one of ${PERIODS.join(", ")}` };
  const id = pairId.toLowerCase();
  if (!isLiveData()) {
    const [performance, series, all] = await Promise.all([
      relativePerformance(id, period),
      normalizedSeries(id, period),
      Promise.all(PERIODS.map((p) => relativePerformance(id, p))),
    ]);
    return { performance, series, periods: all };
  }

  const pool = await findLivePool(id);
  const token24 = pool?.change24h ?? null;
  const quote24 = pool?.quoteChange24h ?? null;
  const bucket = period === "1h" || period === "4h" ? "1h" : period === "24h" ? "1h" : "1d";
  const spec = bucket === "1h" ? ({ tf: "hour" as const, agg: 1 }) : ({ tf: "day" as const, agg: 1 });
  const rows = await geckoOhlcv(id, spec.tf, spec.agg, 400);
  const from = period === "launch" ? 0 : Date.now() / 1000 - (PERIOD_SECONDS[period] ?? 86400);
  const window = rows.filter((r) => r.t >= from);
  const points =
    window.length >= 2 && window[0].c > 0
      ? window.map((r) => ({
          t: new Date(r.t * 1000).toISOString(),
          token: (r.c / window[0].c) * 100,
          quote: quote24 === 0 ? 100 : 100,
        }))
      : [];
  const tokenReturn =
    window.length >= 2 && window[0].c > 0 ? ((window.at(-1)!.c / window[0].c) - 1) * 100 : period === "24h" ? token24 : null;
  const performance = relativeFromChanges(period, tokenReturn, period === "24h" || period === "launch" ? quote24 : quote24 === 0 ? 0 : null);
  const periods = PERIODS.map((p) => (p === period ? performance : relativeFromChanges(p, p === "24h" ? token24 : null, quote24)));
  return { performance, series: { bucket, points }, periods };
}

export async function serviceTrades(pairId: string, limit: number): Promise<TradesResult> {
  const id = pairId.toLowerCase();
  if (!isLiveData()) {
    const visibility = await nativeVisibility(id);
    if (visibility === "unavailable") throw new QuarantineUnavailableError();
    if (visibility === "hidden") return { trades: [], history: "incomplete", meta: demoMeta() };
    const [trades, gapRows, recoveryRows] = await Promise.all([
      prisma.trade.findMany({
        where: { pairId: id },
        orderBy: [{ timestamp: "desc" }, { logIndex: "desc" }],
        take: limit,
      }),
      prisma.priceHistoryGap.findMany({ where: { pairId: id } }),
      prisma.canonicalRecovery.findMany({
        where: { projector: "native", chainId: LOCAL_CHAIN_ID, status: { not: "refused" } },
        orderBy: { recordedAt: "desc" },
      }),
    ]);
    const recovery: RecoveryView | null = combinedRecoveryView(recoveryRows.map(recoveryViewFromRow));
    const gaps: HistoryGapStamp[] = gapRows.map((gap) => ({ bucket: gap.bucket, openTime: gap.openTime }));
    const visible = trades.filter((trade) => tradeIsCanonical(trade.blockNumber, recovery) && !tradeFallsInGap(trade.timestamp, gaps));
    const suppressed = chartHistoryAfterSuppression({
      gaps: gaps.length,
      recoveryOpen: recoveryHidesPostAncestor(recovery),
      dropped: visible.length !== trades.length,
    });
    return {
      trades: visible.map(serializeTrade),
      ...(suppressed === "incomplete" ? { history: "incomplete" as const } : {}),
      meta: demoMeta(),
    };
  }
  const pool = await findLivePool(id);
  const rows = await geckoTrades(id);
  const mapped = pool ? gtTradesToTrades(id, rows, pool.base, pool.quote) : [];
  return { trades: mapped.slice(0, limit), meta: meta(["geckoterminal"]) };
}

export async function serviceHolders(pairId: string, limit: number): Promise<HoldersResult | { error: string; status: number }> {
  const id = pairId.toLowerCase();
  if (!isLiveData()) {
    const visibility = await nativeVisibility(id);
    if (visibility === "unavailable") return { error: QUARANTINE_PUBLIC_UNAVAILABLE, status: 503 };
    if (visibility === "hidden") return { error: "This market is not on the canonical chain.", status: 404 };
    const pair = await prisma.pair.findUnique({
      where: { pairId: id },
      select: { baseToken: true, bondingCurve: true, ammPool: true, totalSupply: true, v4Graduation: { select: { locker: true } } },
    });
    if (!pair) return { error: "Market not found", status: 404 };
    const holders = await prisma.holder.findMany({
      where: { tokenAddress: pair.baseToken, balance: { gt: 0 } },
      orderBy: { balance: "desc" },
      take: limit,
    });
    const protocol = {
      bondingCurve: pair.bondingCurve,
      ammPool: pair.ammPool,
      locker: pair.v4Graduation?.locker,
    };
    const protocolAddresses = protocolExcludedWallets(protocol);
    return {
      totalSupply: pair.totalSupply.toString(),
      available: true,
      holders: holders.map((h) => ({
        wallet: h.wallet,
        balance: h.balance.toString(),
        share: pair.totalSupply.gt(0) ? h.balance.div(pair.totalSupply).mul(100).toFixed(4) : "0",
        label: holderProtocolLabel(h.wallet, protocol),
        isProtocol: protocolAddresses.includes(h.wallet),
      })),
      meta: demoMeta(),
    };
  }
  const pool = await findLivePool(id);
  if (!pool) return { error: "Market not found", status: 404 };
  const bs = await blockscoutTokenHolders(pool.base.address, limit);
  if (!bs) {
    return { totalSupply: pool.base.totalSupply ?? "0", holders: [], available: false, meta: meta(["geckoterminal"], ["Holder list requires BLOCKSCOUT_API_KEY"]) };
  }
  const supply = Number(bs.totalSupply ?? pool.base.totalSupply ?? 0);
  return {
    totalSupply: bs.totalSupply ?? pool.base.totalSupply ?? "0",
    available: true,
    holders: bs.holders.map((h) => ({
      wallet: h.address,
      balance: h.value,
      share: supply > 0 ? ((Number(h.value) / supply) * 100).toFixed(4) : "0",
      label: h.address === pool.address ? "AMM pool" : null,
      isProtocol: h.address === pool.address,
    })),
    meta: meta(["blockscout"]),
  };
}

function fromIndexedAsset(a: {
  address: string;
  chainId: number;
  symbol: string;
  name: string;
  type: Asset["type"];
  decimals: number;
  oracle: string | null;
  status: Asset["status"];
  verificationLevel: Asset["verificationLevel"];
  addedAt: Date;
  priceUsd: { toString(): string } | null;
  oracleUpdatedAt: Date | null;
  oracleStatus: Asset["oracleStatus"];
  marketCount: number;
  volumeTotalUsd: { toString(): string };
  liquidityTotalUsd: { toString(): string };
}): Asset {
  return {
    address: a.address,
    chainId: a.chainId,
    symbol: a.symbol,
    name: a.name,
    type: a.type,
    decimals: a.decimals,
    oracle: a.oracle,
    status: a.status,
    verificationLevel: a.verificationLevel,
    addedAt: a.addedAt.toISOString(),
    priceUsd: a.priceUsd?.toString() ?? null,
    oracleUpdatedAt: a.oracleUpdatedAt?.toISOString() ?? null,
    oracleStatus: a.oracleStatus,
    marketCount: a.marketCount,
    volumeTotalUsd: a.volumeTotalUsd.toString(),
    liquidityTotalUsd: a.liquidityTotalUsd.toString(),
  };
}

function filterAssets(assets: Asset[], status?: string | null, type?: string | null): Asset[] {
  let next = assets;
  if (status) next = next.filter((a) => a.status === status);
  if (type) next = next.filter((a) => a.type === type);
  return next.sort((a, b) => Number(b.volumeTotalUsd) - Number(a.volumeTotalUsd) || a.symbol.localeCompare(b.symbol));
}

/**
 * PairFi quote assets from the on-chain Asset Registry, enriched with indexer aggregates.
 * Used for Launch and for demo/testnet `/api/assets`. Never invents ticker cards.
 */
async function serviceRegistryAssets(status?: string | null, type?: string | null): Promise<AssetListResult> {
  const sources: string[] = [];
  const warnings: string[] = [];
  let onchain: Asset[] = [];
  try {
    onchain = await readOnchainRegistryAssets();
    sources.push("asset-registry");
  } catch {
    console.error("quote_registry_unavailable");
    warnings.push("Quote registry temporarily unavailable.");
  }

  let indexed: Asset[] = [];
  try {
    const rows = await prisma.asset.findMany();
    indexed = rows.map(fromIndexedAsset);
    sources.push("indexer");
  } catch {
    console.error("native_quote_enrichment_unavailable");
    warnings.push("Market totals temporarily unavailable.");
  }

  const byAddress = new Map<string, Asset>();
  if (onchain.length > 0) {
    for (const asset of onchain) byAddress.set(asset.address, { ...asset });
    for (const extra of indexed) {
      const current = byAddress.get(extra.address);
      if (!current) continue;
      current.marketCount = extra.marketCount;
      current.volumeTotalUsd = extra.volumeTotalUsd;
      current.liquidityTotalUsd = extra.liquidityTotalUsd;
      if (current.priceUsd == null) {
        current.priceUsd = extra.priceUsd;
        current.oracleUpdatedAt = extra.oracleUpdatedAt;
        current.oracleStatus = extra.oracleStatus;
      }
    }
  } else {
    for (const extra of indexed) byAddress.set(extra.address, extra);
    if (!onchain.length && !indexed.length && warnings.length) {
      throw new Error(warnings.join(" "));
    }
  }

  const assets = filterAssets([...byAddress.values()], status, type);
  return {
    assets,
    meta: { ...meta(sources.length ? sources : ["none"], warnings),
      coverage: scope("SOURCE_LIMITED", sources.join(", "), "Returned registry assets", "Latest registry/oracle observation",
        assets.filter((a) => a.priceUsd !== null).length, assets.length, `Priced assets in this response. ${warnings.join(" ")}`) },
  };
}

export async function serviceAssets(
  status?: string | null,
  type?: string | null,
  source?: string | null,
): Promise<AssetListResult> {
  const registrySource = source === "registry" || source === "launch";
  if (registrySource || !isLiveData()) {
    return serviceRegistryAssets(status, type);
  }
  const { markets, sources, warnings } = await liveMarkets();
  const byQuote = new Map<string, { asset: Asset; volume: number; liq: number; count: number }>();
  for (const m of markets) {
    const key = m.quote.address;
    const cur = byQuote.get(key);
    const vol = Number(m.volume24hUsd ?? 0);
    const liq = Number(m.liquidityUsd ?? 0);
    if (!cur) {
      byQuote.set(key, {
        asset: {
          address: m.quote.address,
          chainId: liveChainId(),
          symbol: m.quote.symbol,
          name: m.quote.name,
          type: m.quote.type,
          decimals: m.quote.decimals,
          oracle: null,
          status: m.quote.status,
          verificationLevel: m.quote.verificationLevel,
          addedAt: new Date(0).toISOString(),
          priceUsd: m.quote.priceUsd,
          oracleUpdatedAt: m.quote.priceUsd ? new Date().toISOString() : null,
          oracleStatus: m.quote.oracleStatus,
          marketCount: 1,
          volumeTotalUsd: (Number.isFinite(vol) ? vol : 0).toString(),
          liquidityTotalUsd: (Number.isFinite(liq) ? liq : 0).toString(),
        },
        volume: vol,
        liq,
        count: 1,
      });
    } else {
      cur.count += 1;
      cur.volume += Number.isFinite(vol) ? vol : 0;
      cur.liq += Number.isFinite(liq) ? liq : 0;
      cur.asset.marketCount = cur.count;
      cur.asset.volumeTotalUsd = cur.volume.toString();
      cur.asset.liquidityTotalUsd = cur.liq.toString();
    }
  }
  let assets = [...byQuote.values()].map((x) => x.asset);
  if (status) assets = assets.filter((a) => a.status === status);
  if (type) assets = assets.filter((a) => a.type === type);
  assets.sort((a, b) => Number(b.volumeTotalUsd) - Number(a.volumeTotalUsd));
  return { assets, meta: { ...meta(sources, warnings), coverage: scope("SOURCE_LIMITED", sources.join(", "),
    "Quote assets in the returned provider catalog", "Latest provider observation", assets.filter((a) => a.priceUsd !== null).length, null,
    `Priced assets out of ${assets.length} returned quotes; full registry coverage unknown. ${warnings.join(" ")}`) } };
}

export async function serviceAsset(address: string): Promise<AssetDetailResult | { error: string; status: number }> {
  const addr = address.toLowerCase();
  if (!isLiveData()) {
    const asset = await prisma.asset.findUnique({ where: { address: addr } });
    if (!asset) return { error: "Asset not found", status: 404 };
    const [markets, snapshots] = await Promise.all([
      listIndexerMarkets({ quote: address, sort: "volume" }),
      prisma.oracleSnapshot.findMany({ where: { asset: addr }, orderBy: { timestamp: "desc" }, take: 288 }),
    ]);
    const volume24h = markets.reduce((s, m) => s + Number(m.volume24hUsd), 0);
    const liquidity = markets.reduce((s, m) => s + Number(m.liquidityUsd), 0);
    return {
      asset: asset as never,
      stats: { markets: markets.length, volume24hUsd: volume24h, liquidityUsd: liquidity, volumeTotalUsd: asset.volumeTotalUsd.toString() },
      markets: withSource(markets),
      oracleHistory: snapshots.reverse().map((s) => ({ timestamp: s.timestamp.toISOString(), priceUsd: s.priceUsd.toString(), status: s.status })),
      meta: demoMeta(),
    };
  }

  const { markets, sources, warnings } = await liveMarkets();
  const related = markets.filter((m) => m.quote.address === addr || m.base.address === addr);
  let token = await geckoToken(addr);
  if (!token && related[0]) {
    const m = related[0];
    const asQuote = m.quote.address === addr;
    token = {
      address: addr,
      symbol: asQuote ? m.quote.symbol : m.base.symbol,
      name: asQuote ? m.quote.name : m.base.name,
      decimals: asQuote ? m.quote.decimals : 18,
      imageUrl: asQuote ? null : m.base.logoUrl,
      coingeckoId: null,
      categories: [],
      description: asQuote ? null : m.base.description,
      website: asQuote ? null : m.base.website,
      twitter: asQuote ? null : m.base.x,
      telegram: asQuote ? null : m.base.telegram,
      discord: asQuote ? null : m.base.discord,
      priceUsd: asQuote ? (m.quote.priceUsd ? Number(m.quote.priceUsd) : null) : m.priceUsd ? Number(m.priceUsd) : null,
      change24h: asQuote ? m.quoteChange24h : m.change24h,
      totalSupply: asQuote ? null : m.base.totalSupply,
      fdvUsd: null,
      marketCapUsd: asQuote ? null : m.marketCapUsd ? Number(m.marketCapUsd) : null,
    };
  }
  if (!token) return { error: "Asset not found", status: 404 };
  const asQuote = related.filter((m) => m.quote.address === addr);
  const vol = asQuote.reduce((s, m) => s + Number(m.volume24hUsd ?? 0), 0);
  const liq = asQuote.reduce((s, m) => s + Number(m.liquidityUsd ?? 0), 0);
  const asset = liveTokenToAsset(token, asQuote.length, vol || null, liq || null);
  return {
    asset,
    stats: { markets: asQuote.length, volume24hUsd: vol || null, liquidityUsd: liq || null, volumeTotalUsd: vol ? String(vol) : null },
    markets: asQuote,
    oracleHistory: [],
    meta: meta(sources, warnings),
  };
}

export async function serviceToken(address: string) {
  let addr: string;
  try {
    addr = normalizeTokenAddress(address);
  } catch {
    return { error: "Invalid address", status: 400 } as const;
  }
  const token = await prisma.token.findUnique({
    where: { address: addr },
    include: { metadata: true, pairs: { include: pairInclude } },
  });
  let discovered: Awaited<ReturnType<typeof getDiscoveryAsset>> = null;
  try {
    discovered = await getDiscoveryAsset(discoveryChainId(), addr);
  } catch {
    discovered = null;
  }
  if (!token && !discovered) return { error: TOKEN_NOT_FOUND_MESSAGE, status: 404, code: "TOKEN_NOT_INDEXED" } as const;
  const markets = token ? withSource(await Promise.all(token.pairs.map((p) => summarize(p as never)))) : [];
  markets.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || Number(b.volume24hUsd ?? 0) - Number(a.volume24hUsd ?? 0));
  const discoveredMarkets = discovered?.markets ?? [];
  return {
    token: token
      ? {
          address: token.address,
          name: token.name,
          symbol: token.symbol,
          totalSupply: token.totalSupply.toFixed(),
          creator: token.creator,
          createdAt: token.createdAt.toISOString(),
          txHash: token.txHash,
          logoUrl: token.metadata?.logoUrl ?? null,
          description: token.metadata?.description ?? null,
          website: token.metadata?.website ?? null,
          x: token.metadata?.x ?? null,
          telegram: token.metadata?.telegram ?? null,
          discord: token.metadata?.discord ?? null,
          github: token.metadata?.github ?? null,
        }
      : {
          address: discovered!.asset.address,
          name: discovered!.asset.name ?? discovered!.asset.symbol ?? "Unknown",
          symbol: discovered!.asset.symbol ?? "UNKNOWN",
          totalSupply: discovered!.asset.totalSupply ?? "0",
          creator: "",
          createdAt: discovered!.asset.firstSeenAt.toISOString(),
          txHash: "",
          logoUrl: null,
          description: null,
          website: null,
          x: null,
          telegram: null,
          discord: null,
          github: null,
        },
    markets,
    discoveredMarkets,
    stats: {
      markets: markets.length + discoveredMarkets.length,
      volume24hUsd: markets.reduce((s, m) => s + Number(m.volume24hUsd ?? 0), 0),
      liquidityUsd: markets.reduce((s, m) => s + Number(m.liquidityUsd ?? 0), 0),
    },
    pairFiNative: Boolean(token),
    meta: demoMeta(),
  };
}

export async function serviceLaunchToken(address: string) {
  let addr: string;
  try {
    addr = normalizeTokenAddress(address);
  } catch {
    return { error: "Invalid address", status: 400 } as const;
  }
  const token = await findLaunchedToken(addr);
  if (!token) return { error: TOKEN_NOT_FOUND_MESSAGE, status: 404, code: "TOKEN_NOT_INDEXED" } as const;
  const quotes = await prisma.asset.findMany({
    where: { status: "ACTIVE" },
    orderBy: { symbol: "asc" },
    select: { address: true, symbol: true, name: true, status: true, oracleStatus: true },
  });
  const used = new Set(token.pairs.map((p) => p.quoteAsset.toLowerCase()));
  return {
    token: {
      address: token.address,
      name: token.name,
      symbol: token.symbol,
      creator: token.creator,
      createdAt: token.createdAt.toISOString(),
      logoUrl: token.metadata?.logoUrl ?? null,
      description: token.metadata?.description ?? null,
      website: token.metadata?.website ?? null,
      x: token.metadata?.x ?? null,
      telegram: token.metadata?.telegram ?? null,
      discord: token.metadata?.discord ?? null,
      github: token.metadata?.github ?? null,
    },
    pairCount: token.pairs.length,
    quotes: quotes.map((q) => ({
      address: q.address,
      symbol: q.symbol,
      name: q.name,
      status: q.status,
      oracleStatus: q.oracleStatus,
      available: !used.has(q.address.toLowerCase()),
    })),
  };
}

export async function serviceCreator(wallet: string) {
  const addr = wallet.toLowerCase();
  if (!(await indexerFollowsLiveFactory())) {
    return { wallet: addr, tokens: [], markets: [], meta: demoMeta() };
  }
  const tokens = await prisma.token.findMany({
    where: { creator: addr },
    include: { metadata: true, pairs: { include: { quote: true } } },
    orderBy: { createdAt: "desc" },
  });
  const markets = await listIndexerMarkets({ creator: addr, sort: "new" });
  return {
    wallet: addr,
    tokens: tokens.map((t) => ({
      address: t.address,
      name: t.name,
      symbol: t.symbol,
      createdAt: t.createdAt.toISOString(),
      logoUrl: t.metadata?.logoUrl ?? null,
        markets: t.pairs.map((p) => ({
        pairId: p.pairId,
        quote: p.quote.symbol,
        quoteAddress: p.quoteAsset,
        quoteDecimals: p.quote.decimals,
        status: p.status,
        isPrimary: p.isPrimary,
        bondingCurve: p.bondingCurve,
      })),
    })),
    markets: withSource(markets),
    meta: demoMeta(),
  };
}

function groupMetrics(group: string, count: number, liquidityCovered: number, volumeCovered: number, indexCovered?: number): Record<string, MetricCoverage> {
  const volume = indexedScope("24h retained trades", volumeCovered, count, "RETENTION_LIMITED", "Full retained window is not verified.");
  volume.completeness = volumeCovered === 0 && count > 0 ? "unavailable" : "unknown";
  const metrics = {
    marketCount: indexedScope("Current indexed state", count),
    volume24hUsd: volume,
    liquidityUsd: indexedScope("Latest indexed valuation", liquidityCovered, count, "SOURCE_LIMITED"),
    ...(indexCovered === undefined ? {} : { index24h: indexedScope("24h", indexCovered, count, "RETENTION_LIMITED", "Liquidity-weighted return of full-window members with positive known liquidity. Unknown returns are excluded from both numerator and denominator.") }),
    topMarkets: indexedScope("24h indexed volume counter", Math.min(count, 5), count, "SAMPLED", "Display list ordered across the full indexed group."),
  };
  for (const metric of Object.values(metrics)) metric.universe += `; ${group}`;
  return metrics;
}

function providerGroupMetrics(members: Market[], sources: string[], warnings: string[]) {
  const metrics: Record<string, MetricCoverage> = {};
  for (const key of ["marketCount", "assetCount", "volume24hUsd", "liquidityUsd", "index24h", "topMarkets"]) {
    const included = key === "volume24hUsd" || key === "liquidityUsd" ? members.filter((m) => m[key] !== null).length
      : key === "index24h" ? weightedReturn(members).included : members.length;
    metrics[key] = scope("SOURCE_LIMITED", sources.join(", "), "Returned provider catalog members", key === "volume24hUsd" || key === "index24h" ? "Provider 24h window" : "Latest provider observation", included, null,
      `${included}/${members.length} catalog members observed; protocol-wide coverage unknown. ${warnings.join(" ")}`);
    if (warnings.length || included < members.length) metrics[key].completeness = "partial";
    if (included === 0 && members.length > 0) metrics[key].completeness = "unavailable";
  }
  return metrics;
}

export async function serviceCategories() {
  if (!isLiveData()) {
    const raw = await getIndexedAnalytics();
    const categories = await Promise.all(raw.categories.map(async (c) => ({ ...c,
      topMarkets: withSource(await listIndexerMarkets({ type: c.type, sort: "volume", limit: 5 })),
      metrics: { ...groupMetrics(`Category ${c.type}`, c.marketCount, c.liquidityCovered, c.volumeCovered), assetCount: { ...indexedScope("Current indexed state", c.assetCount), universe: `Distinct quote assets used by visible markets in category ${c.type}` } },
    })));
    return { categories, meta: demoMeta() };
  }
  const { markets, sources, warnings } = await liveMarkets();
  const categories = [...new Set(markets.map((m) => m.quote.type))].map((type) => {
    const members = markets.filter((m) => m.quote.type === type);
    return { type, marketCount: members.length, assetCount: new Set(members.map((m) => m.quote.address)).size,
      volume24hUsd: observedSum(members.map((m) => m.volume24hUsd)), liquidityUsd: observedSum(members.map((m) => m.liquidityUsd)),
      topMarkets: sortMarkets([...members], "volume").slice(0, 5), metrics: providerGroupMetrics(members, sources, warnings) };
  });
  return { categories, meta: meta(sources, warnings) };
}

export async function serviceNarratives(): Promise<NarrativeListResult> {
  if (!isLiveData()) {
    const raw = await getIndexedAnalytics();
    const narratives: Narrative[] = await Promise.all(raw.narratives.map(async (n) => ({ ...n,
      topMarkets: withSource(await listIndexerMarkets({ narrative: n.slug, sort: "volume", limit: 4 })),
      metrics: { ...groupMetrics(`Narrative ${n.slug}`, n.marketCount, n.liquidityCovered, n.volumeCovered, n.indexCovered),
        topMarkets: indexedScope("24h volume", Math.min(n.marketCount, 4), n.marketCount, "SAMPLED", "Display list ordered across the full indexed narrative.") },
    })));
    return { narratives, meta: demoMeta() };
  }
  const { markets, sources, warnings } = await liveMarkets();
  // Public Data UX: partial provider catalogs are reported unavailable rather than served as narrative totals.
  if (sources.includes("none") || warnings.length) throw new Error("Narrative source data is unavailable");
  const narratives: Narrative[] = NARRATIVE_DEFS.map((n) => {
    const members = markets.filter((m) => m.narratives.includes(n.slug));
    return { slug: n.slug, name: n.name, description: n.description, marketCount: members.length,
      volume24hUsd: observedSum(members.map((m) => m.volume24hUsd)), liquidityUsd: observedSum(members.map((m) => m.liquidityUsd)),
      index24h: weightedReturn(members).value, topMarkets: sortMarkets([...members], "volume").slice(0, 4),
      metrics: providerGroupMetrics(members, sources, warnings) };
  });
  return { narratives, meta: meta(sources, warnings) };
}

export async function serviceStats(options: { analyticsOnly?: boolean } = {}): Promise<StatsResult> {
  if (!isLiveData()) {
    const stats = await getIndexerStats(options);
    return { ...stats, trending: withSource(stats.trending), newMarkets: withSource(stats.newMarkets), topVolume: withSource(stats.topVolume), relativeWinners: withSource(stats.relativeWinners), meta: demoMeta() };
  }
  const { markets, sources, warnings } = await liveMarkets();
  const byVolume = [...markets].sort((a, b) => Number(b.volume24hUsd ?? 0) - Number(a.volume24hUsd ?? 0));
  const byNew = [...markets].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const byRelative = [...markets].filter((m) => m.relative24h !== null).sort((a, b) => Number(b.relative24h) - Number(a.relative24h));
  const vol = observedSum(markets.map((m) => m.volume24hUsd));
  const tvl = observedSum(markets.map((m) => m.liquidityUsd));
  const quotes = new Set(markets.map((m) => m.quote.address));
  const tokens = new Set(markets.map((m) => m.base.address));
  const { assets } = await serviceAssets("ACTIVE");
  return {
    totals: {
      volume24hUsd: vol,
      volumeTotalUsd: null,
      tvlUsd: tvl,
      markets: markets.length,
      tokens: tokens.size,
      traders: null,
      quoteAssets: quotes.size,
    },
    analytics: {
      metrics: Object.fromEntries(["volume24hUsd", "volumeTotalUsd", "tvlUsd", "markets", "tokens", "traders", "quoteAssets", "lifecycle", "byQuote", "relative", "quoteHealth", "discoveryLists"].map((key) => {
        const field = key === "tvlUsd" ? "liquidityUsd" : key === "relative" ? "relative24h" : key === "volume24hUsd" ? key : null;
        const included = field ? markets.filter((m) => m[field] !== null).length : markets.length;
        const coverage = scope("SOURCE_LIMITED", sources.join(", "), "Returned provider catalog", key.includes("24h") || key === "relative" ? "Provider 24h window" : "Latest provider observation", included, null,
          `${included}/${markets.length} catalog markets observed; protocol-wide coverage unknown. ${warnings.join(" ")}`);
        if (warnings.length || included < markets.length) coverage.completeness = "partial";
        if ((field && included === 0 && markets.length > 0) || key === "volumeTotalUsd" || key === "traders") coverage.completeness = "unavailable";
        if (key === "lifecycle") coverage.note += " Provider DEX pools are mapped to GRADUATED; native lifecycle coverage is unavailable.";
        return [key, coverage];
      })),
      lifecycle: markets.reduce<Record<string, number>>((out, m) => { out[m.status] = (out[m.status] ?? 0) + 1; return out; }, {}),
      byQuote: [...quotes].map((address) => ({ address, symbol: markets.find((m) => m.quote.address === address)!.quote.symbol, markets: markets.filter((m) => m.quote.address === address).length })),
      relative: byRelative.slice(0, 8).map((m) => ({ pairId: m.pairId, baseSymbol: m.base.symbol, quoteSymbol: m.quote.symbol, change24h: m.change24h!, quoteChange24h: m.quoteChange24h!, relative24h: m.relative24h! })),
    },
    protocol: await prisma.protocolState
      .findUnique({ where: { id: 1 } })
      .catch(() => null)
      .then((state) =>
        state
          ? {
              creatorFeeBps: state.creatorFeeBps,
              protocolFeeBps: state.protocolFeeBps,
              launchFee: state.launchFee.toString(),
              secondaryPairActivationFeeUsd: state.secondaryPairActivationFeeUsd.toString(),
              launchesPaused: state.launchesPaused,
              tradingPaused: state.tradingPaused,
              assetRegistryPaused: state.assetRegistryPaused,
              updatedAt: state.updatedAt.toISOString(),
            }
          : null,
      ),
    trending: markets.slice(0, 6),
    newMarkets: byNew.slice(0, 6),
    topVolume: byVolume.slice(0, 6),
    relativeWinners: byRelative.slice(0, 6),
    popularQuotes: assets.slice(0, 8),
    meta: meta(sources, warnings),
  };
}

export async function serviceSearch(q: string, options: { discovery?: boolean; nativeOnly?: boolean } = {}): Promise<SearchPayload> {
  if (!q.trim()) return { markets: [], assets: [], tokens: [], narratives: [], creators: [], meta: meta([]) };
  if (options.nativeOnly || !isLiveData()) {
    const follow = await indexerFollowsLiveFactory();
    const lower = q.trim().toLowerCase();
    const isAddr = /^0x[0-9a-f]{40}$/.test(lower);
    const isBytes32 = /^0x[0-9a-f]{64}$/.test(lower);
    const slash = q.split("/").map((part) => part.trim()).filter(Boolean);
    const pairMatch = slash.length === 2
      ? [{
          AND: [
            { base: { symbol: { equals: slash[0], mode: "insensitive" as const } } },
            { quote: { symbol: { equals: slash[1], mode: "insensitive" as const } } },
          ],
        }]
      : [];
    const [markets, assets, tokens, narratives, creators] = await Promise.all([
      follow
        ? prisma.pair.findMany({
        where: publicNativePairWhere({
          hidden: false,
          OR: [
            ...pairMatch,
            { base: { symbol: { contains: q, mode: "insensitive" } } },
            { base: { name: { contains: q, mode: "insensitive" } } },
            { quote: { symbol: { contains: q, mode: "insensitive" } } },
            ...(isAddr
              ? [
                  { baseToken: lower },
                  { bondingCurve: lower },
                  { ammPool: lower },
                  { quoteAsset: lower },
                  { v4Graduation: { is: { locker: lower } } },
                  { v4Graduation: { is: { hook: lower } } },
                ]
              : []),
            ...(isBytes32 ? [{ pairId: lower }, { v4Graduation: { is: { poolId: lower } } }] : []),
          ],
        }),
        include: { base: true, quote: true, v4Graduation: true },
        orderBy: { volume24hUsd: "desc" },
        take: 10,
      })
        : Promise.resolve([]),
      prisma.asset.findMany({
        where: {
          OR: [
            { symbol: { contains: q, mode: "insensitive" } },
            { name: { contains: q, mode: "insensitive" } },
            ...(isAddr ? [{ address: lower }] : []),
          ],
        },
        take: 6,
      }),
      follow
        ? prisma.token.findMany({
        where: {
          AND: [
            activeTokenQuarantineExclusion(),
            {
              OR: [
                { symbol: { contains: q, mode: "insensitive" } },
                { name: { contains: q, mode: "insensitive" } },
                ...(isAddr ? [{ address: lower }] : []),
              ],
            },
          ],
        },
        include: { _count: { select: { pairs: true } } },
        take: 6,
      })
        : Promise.resolve([]),
      prisma.narrative.findMany({ where: { name: { contains: q, mode: "insensitive" } }, take: 4 }),
      follow && isAddr ? prisma.pair.groupBy({ by: ["creator"], where: publicNativePairWhere({ creator: lower, hidden: false }), _count: { _all: true } }) : Promise.resolve([]),
    ]);
    const payload = {
      markets: markets.map((m) => ({
        pairId: m.pairId,
        symbol: `${m.base.symbol} / ${m.quote.symbol}`,
        name: m.base.name,
        status: m.status,
        graduationKind: classifyGraduationKind({ ammPool: m.ammPool, v4: m.v4Graduation }),
        ammPool: m.ammPool,
        v4: m.v4Graduation
          ? { poolId: m.v4Graduation.poolId, locker: m.v4Graduation.locker, hook: m.v4Graduation.hook }
          : null,
        priceUsd: m.priceUsd.toString(),
        volume24hUsd: m.volume24hUsd.toString(),
        href: `/pairs/${m.pairId}`,
        venueLabel: "PairFi",
        source: "pairfi" as const,
        baseAddress: m.base.address,
        quoteAddress: m.quote.address,
      })),
      assets: assets.map((a) => ({ address: a.address, symbol: a.symbol, name: a.name, type: a.type, status: a.status, marketCount: a.marketCount })),
      tokens: tokens.map((t) => ({
        address: t.address,
        symbol: t.symbol,
        name: t.name,
        creator: t.creator,
        marketCount: t._count.pairs,
        href: `/tokens/${t.address}`,
        source: "pairfi" as const,
      })),
      narratives: options.discovery ? narratives : [],
      creators: creators.map((c) => ({ wallet: c.creator, markets: c._count._all })),
      meta: demoMeta(),
    };
    if (options.discovery) {
      try {
        return await mergeDiscoverySearch(payload, q);
      } catch {
        return payload;
      }
    }
    return payload;
  }

  const [gt, catalog] = await Promise.all([geckoSearchPools(q), liveMarkets()]);
  const mapped = mergePools([gt, catalog.markets.map((m) => ({
    pairId: m.pairId,
    address: m.ammPool ?? m.pairId,
    dex: m.dex ?? null,
    dexId: null,
    createdAt: m.createdAt,
    base: {
      address: m.base.address,
      symbol: m.base.symbol,
      name: m.base.name,
      decimals: 18,
      imageUrl: m.base.logoUrl,
      coingeckoId: null,
      categories: [],
      description: m.base.description,
      website: m.base.website,
      twitter: m.base.x,
      telegram: m.base.telegram,
      discord: m.base.discord,
      priceUsd: m.priceUsd ? Number(m.priceUsd) : null,
      change24h: m.change24h,
      totalSupply: m.base.totalSupply,
      fdvUsd: null,
      marketCapUsd: m.marketCapUsd ? Number(m.marketCapUsd) : null,
    },
    quote: {
      address: m.quote.address,
      symbol: m.quote.symbol,
      name: m.quote.name,
      decimals: m.quote.decimals,
      imageUrl: null,
      coingeckoId: null,
      categories: [],
      description: null,
      website: null,
      twitter: null,
      telegram: null,
      discord: null,
      priceUsd: m.quote.priceUsd ? Number(m.quote.priceUsd) : null,
      change24h: m.quoteChange24h,
      totalSupply: null,
      fdvUsd: null,
      marketCapUsd: null,
    },
    priceQuote: m.priceQuote ? Number(m.priceQuote) : null,
    priceUsd: m.priceUsd ? Number(m.priceUsd) : null,
    quotePriceUsd: m.quote.priceUsd ? Number(m.quote.priceUsd) : null,
    change24h: m.change24h,
    quoteChange24h: m.quoteChange24h,
    volume24hUsd: m.volume24hUsd ? Number(m.volume24hUsd) : null,
    liquidityUsd: m.liquidityUsd ? Number(m.liquidityUsd) : null,
    fdvUsd: null,
    marketCapUsd: m.marketCapUsd ? Number(m.marketCapUsd) : null,
    tx24h: m.tradeCount,
    buys24h: m.buyCount,
    sells24h: m.sellCount,
    buyers24h: null,
    sellers24h: null,
    lastTradeAt: m.lastTradeAt,
    source: "catalog",
  }))]);
  const qn = q.trim().toLowerCase();
  const filtered = mapped.filter(
    (p) =>
      p.base.symbol.toLowerCase().includes(qn) ||
      p.base.name.toLowerCase().includes(qn) ||
      p.quote.symbol.toLowerCase().includes(qn) ||
      p.address.includes(qn) ||
      p.base.address.includes(qn),
  );
  const markets = filtered.slice(0, 10).map(livePoolToMarket);
  const { assets } = await serviceAssets();
  const { narratives } = await serviceNarratives();
  const livePayload = {
    markets: markets.map((m) => ({
      pairId: m.pairId,
      symbol: m.symbol,
      name: m.base.name,
      status: m.status,
      graduationKind: m.graduationKind,
      ammPool: m.ammPool,
      v4: m.v4 ? { poolId: m.v4.poolId, locker: m.v4.locker, hook: m.v4.hook } : null,
      priceUsd: m.priceUsd,
      volume24hUsd: m.volume24hUsd,
    })),
    assets: assets
      .filter((a) => a.symbol.toLowerCase().includes(qn) || a.name.toLowerCase().includes(qn) || a.address === qn)
      .slice(0, 6)
      .map((a) => ({ address: a.address, symbol: a.symbol, name: a.name, type: a.type, status: a.status, marketCount: a.marketCount })),
    narratives: narratives.filter((n) => n.name.toLowerCase().includes(qn) || n.slug.includes(qn)).map((n) => ({ slug: n.slug, name: n.name })),
    tokens: [],
    creators: [],
    meta: meta(["geckoterminal", ...catalog.sources], catalog.warnings),
  };
  try {
    return await mergeDiscoverySearch(livePayload, q);
  } catch {
    return livePayload;
  }
}

export async function serviceCompare(ids: string[]): Promise<{ markets: MarketDetailResult[]; meta: DataMeta }> {
  const unique = [...new Set(ids.map((i) => i.toLowerCase()).filter(Boolean))].slice(0, 4);
  const markets: MarketDetailResult[] = [];
  for (const id of unique) {
    const m = await serviceGetMarket(id);
    if (m) markets.push(m);
  }
  return { markets, meta: meta(isLiveData() ? ["geckoterminal"] : ["indexer"]) };
}

export async function serviceLiveStatus() {
  const warnings: string[] = [];
  let gt = 0;
  let uni: number | null = null;
  let cmcPlatform: { id: number | null; name: string | null } = { id: null, name: null };
  try {
    const pools = await geckoListPools();
    gt = pools.length;
  } catch (e) {
    warnings.push(`GeckoTerminal: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    uni = await uniswapFactoryPairCount();
  } catch (e) {
    warnings.push(`Uniswap factory: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    cmcPlatform = await cmcRobinhoodSupported();
  } catch (e) {
    warnings.push(`CMC platforms: ${e instanceof Error ? e.message : String(e)}`);
  }
  return {
    mode: dataMode(),
    chainId: liveChainId(),
    geckoTerminalPools: gt,
    uniswapV2PairCount: uni,
    cmcRobinhood: cmcPlatform,
    keys: {
      cmc: Boolean(process.env.CMC_API_KEY?.trim()),
      coingecko: Boolean(process.env.COINGECKO_API_KEY?.trim()),
      blockscout: Boolean(process.env.BLOCKSCOUT_API_KEY?.trim()),
    },
    warnings,
  };
}

export { ZERO };
