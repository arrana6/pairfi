import { oracleConfigured, oracleRead } from "@/lib/discovery/remote";
import { metricWindow } from "@/lib/discovery/rolling-metrics";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { prisma as discoveryPrisma } from "@/lib/discovery/db";
import { ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { overviewLiquidityUsd } from "@/lib/markets/stats";
import { indexerFollowsLiveFactory } from "@/lib/indexer/live-factory";
import { isQuarantineStorageError, nativeQuarantineSql, publicNativePairWhere, QUARANTINE_PUBLIC_UNAVAILABLE } from "@/lib/indexer/public-quarantine";
import { discoveryChainId } from "@/lib/discovery/venues";
import { asMarket, maps, volume24h } from "@/lib/discovery/queries";
import { marketView } from "@/lib/discovery/view";
import { discoveryRow } from "./discovery-row";
import { percentChange } from "@/lib/home/change";
import { homeCatalogQuery, nextCatalogOffset, type CatalogPage, type NativeRankRow } from "./catalog-query";
import { readHomeSources } from "./feed-errors";
import { CLASSIFICATION, USDG_ADDRESS } from "@/lib/discovery/constants";
import { publicMarketStatusLabel } from "@/lib/home/public-copy";
import { clampHomeLimit, parseHomeBoard, parseHomeVenue, type HomeBoard, type HomeVenue } from "@/lib/home/ranking";

export { HOME_BOARDS, HOME_VENUES, HOME_DEFAULT_LIMIT, HOME_MAX_LIMIT, clampHomeLimit, homeTrendingScore, parseHomeBoard, parseHomeVenue } from "@/lib/home/ranking";
export type { HomeBoard, HomeVenue } from "@/lib/home/ranking";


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
  /** Quote-denominated liquidity when USD is unavailable; null is not zero. */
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

export type HomeMarketsResult = {
  markets: HomeMarketRow[];
  count: number | null;
  nextOffset: number | null;
  pairFiCount: number | null;
  discoveryCount: number | null;
  discoveryError: string | null;
  nativeError: string | null;
  rankingError?: string | null;
  board: HomeBoard;
  venue: HomeVenue;
};

function wantPairFi(board: HomeBoard, venue: HomeVenue): boolean {
  if (venue === "uniswap-v4" || venue === "uniswap-v3" || venue === "uniswap-v2") return false;
  if (board === "pairfi") return true;
  return venue === "all" || venue === "pairfi";
}

function wantDiscovery(board: HomeBoard, venue: HomeVenue): boolean {
  if (board === "pairfi" || venue === "pairfi") return false;
  return true;
}

function pairFiRow(p: {
  pairId: string;
  createdAt: Date;
  lastTradeAt: Date | null;
  priceUsd: { toFixed(): string };
  priceQuote: { toFixed(): string };
  volume24hUsd: { toFixed(): string };
  liquidityUsd: { toFixed(): string };
  realQuoteReserve: { toFixed(): string };
  tradeCount: number;
  status: string;
  base: { address: string; symbol: string; name: string };
  quote: { address: string; symbol: string; name: string; decimals: number; priceUsd: { toFixed(): string } | null };
}): HomeMarketRow {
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
    change24hPct: null,
    liquidityUsd,
    volume24hUsd: p.volume24hUsd.toFixed(),
    trades: p.tradeCount,
    trades24h: null,
    metricsCoverage: "complete",
    metricsAsOf: null,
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
}


type CatalogInput = Parameters<typeof homeCatalogQuery>[0];

const catalogTransaction = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  timeout: 30_000,
} as const;

function emptyHomeMarkets(input: Pick<CatalogInput, "board" | "venue">): HomeMarketsResult {
  return { markets: [], count: 0, nextOffset: null, pairFiCount: 0, discoveryCount: 0,
    nativeError: null, discoveryError: null, board: input.board, venue: input.venue };
}

/** Native ranking keys for a discovery-database union. Pair tables are not queried on pairfi_discovery. */
async function nativeRankRows(): Promise<NativeRankRow[]> {
  const rows = await prisma.$queryRaw<Array<{
    id: string; volume: string; liquidity: string | null; created: Date; last: Date | null; trades: number;
  }>>`SELECT p."pairId" AS id, p."volume24hUsd"::text AS volume,
    (CASE WHEN p.status::text IN ('ACTIVE_CURVE', 'GRADUATING') THEN
      trunc(trunc(greatest(p."realQuoteReserve", 0) / power(10::numeric,
        greatest(0, least(36, a.decimals))), 18) * greatest(coalesce(a."priceUsd", 0), 0), 18)
      ELSE p."liquidityUsd" END)::text AS liquidity,
    p."createdAt" AS created, p."lastTradeAt" AS last, p."tradeCount" AS trades
    FROM "Pair" p JOIN "Asset" a ON a.address = p."quoteAsset" WHERE NOT p.hidden ${nativeQuarantineSql()}`;
  return rows.map((row) => ({
    id: row.id,
    volume: row.volume,
    liquidity: row.liquidity,
    created: row.created.toISOString(),
    last: row.last?.toISOString() ?? null,
    trades: row.trades,
  }));
}

async function hydrateCatalogPage(
  page: CatalogPage,
  input: CatalogInput,
  nativeDb: Prisma.TransactionClient | typeof prisma,
  discoveryDb: Prisma.TransactionClient,
): Promise<HomeMarketsResult> {
  const nativeIds = page.entries.filter((e) => e.source === "pairfi").map((e) => e.id);
  const discoveryIds = page.entries.filter((e) => e.source === "discovery").map((e) => e.id);
  const pairs = nativeIds.length
    ? await nativeDb.pair.findMany({ where: publicNativePairWhere({ pairId: { in: nativeIds } }), include: { base: true, quote: true } }) : [];
  const discovered = discoveryIds.length
    ? await discoveryDb.discoveredMarket.findMany({ where: { id: { in: discoveryIds } } }) : [];
    const markets = discovered.map((m) => asMarket(m)!).filter(Boolean);
    const { assets, venues } = markets.length
      ? await maps(input.chainId, markets, discoveryDb)
      : { assets: new Map(), venues: new Map() };
    const rankedMetrics = input.board === "volume" || input.board === "trending";
    const vols = rankedMetrics ? null : await volume24h(markets, assets, discoveryDb, input.now);
    const changes = await change24hForMarkets(discoveryIds, discoveryDb, input.now);
    const byId = new Map(pairs.map((p) => [`pairfi:${p.pairId}`, pairFiRow(p)]));
    const entries = new Map(page.entries.filter((e) => e.source === "discovery").map((e) => [e.id, e]));
    for (const market of markets) {
      const metric = entries.get(market.id)!;
      byId.set(`discovery:${market.id}`, discoveryRow(marketView(market, assets, venues, {
        volume24hQuote: rankedMetrics ? metric.quoteVolume : vols?.get(market.id)?.quote ?? null,
        volume24hUsd: rankedMetrics ? metric.volume : vols?.get(market.id)?.usd ?? null,
        trades24h: rankedMetrics ? metric.trades24h : vols?.get(market.id)?.trades ?? null,
        metricsComplete: rankedMetrics ? metric.metricsComplete : vols?.get(market.id)?.complete ?? false,
        metricsAsOf: metricWindow(input.now).end.toISOString(),
        buys24h: rankedMetrics ? metric.buys24h : vols?.get(market.id)?.buys ?? null,
        sells24h: rankedMetrics ? metric.sells24h : vols?.get(market.id)?.sells ?? null,
      }), { change24hPct: changes.get(market.id) ?? null }));
    }
    const rows = page.entries.map((entry) => {
      const row = byId.get(`${entry.source}:${entry.id}`);
      if (!row) throw new Error("Catalog row missing during hydration");
      return row;
    });
    const count = page.pairFiCount + page.discoveryCount;
    return { markets: rows, count,
      nextOffset: nextCatalogOffset(input.offset, page),
      pairFiCount: page.pairFiCount, discoveryCount: page.discoveryCount,
      nativeError: null, discoveryError: null, board: input.board, venue: input.venue };
}

function withSourceHonesty(page: HomeMarketsResult, nativeError: string | null, discoveryError: string | null): HomeMarketsResult {
  // A failed source is not an empty catalog. Zero is reserved for a read that succeeded and found nothing.
  return {
    ...page,
    nativeError,
    discoveryError,
    pairFiCount: nativeError && page.pairFiCount === 0 ? null : page.pairFiCount,
    discoveryCount: discoveryError ? null : page.discoveryCount,
    count: nativeError || discoveryError ? null : page.count,
  };
}

async function loadCatalogPage(input: CatalogInput): Promise<HomeMarketsResult> {
  if (input.discovery && process.env.VERCEL === "1") {
    throw new Error("Hosted Preview cannot open DISCOVERY_DATABASE_URL. Discovery data stays on the discovery API.");
  }
  if (!input.native && !input.discovery) return emptyHomeMarkets(input);
  // Pair and DiscoveredMarket live in different databases, so a combined page
  // ranks native keys inside the discovery query instead of joining Pair there.
  // A single-source page keeps one repeatable-read snapshot on that source's client.
  if (input.native && input.discovery) {
    const nativeRows = await nativeRankRows();
    return discoveryPrisma.$transaction(async (tx) => {
      const [page] = await tx.$queryRaw<CatalogPage[]>(homeCatalogQuery({ ...input, nativeRows }));
      return hydrateCatalogPage(page, input, prisma, tx);
    }, catalogTransaction);
  }
  const client = input.discovery ? discoveryPrisma : prisma;
  return client.$transaction(async (tx) => {
    const [page] = await tx.$queryRaw<CatalogPage[]>(homeCatalogQuery(input));
    return hydrateCatalogPage(page, input, tx, tx);
  }, catalogTransaction);
}

async function change24hForMarkets(marketIds: string[], db: Prisma.TransactionClient, now: Date): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (marketIds.length === 0) return out;
  const since = new Date(now.getTime() - 86_400_000);
  const anchors = await db.discoveredSwap.findMany({
      where: { marketId: { in: marketIds }, timestamp: { lte: since } },
      orderBy: { timestamp: "desc" },
      distinct: ["marketId"],
      select: { marketId: true, priceQuote: true },
    });
  const latest = await db.discoveredMarket.findMany({
    where: { id: { in: marketIds } },
    select: { id: true, priceQuote: true },
  });
  const nowPrice = new Map(latest.map((m) => [m.id, m.priceQuote?.toFixed() ?? null]));
  const thenPrice = new Map(anchors.map((a) => [a.marketId, a.priceQuote.toFixed()]));
  for (const id of marketIds) {
    out.set(id, percentChange(thenPrice.get(id) ?? null, nowPrice.get(id) ?? null));
  }
  return out;
}


export async function listHomeMarkets(params: {
  board?: string | null;
  venue?: string | null;
  offset?: number;
  limit?: number;
  previewHost?: string;
}): Promise<HomeMarketsResult> {
  const board = parseHomeBoard(params.board);
  const venue = parseHomeVenue(params.venue);
  const limit = clampHomeLimit(params.limit);
  const rawOffset = Number(params.offset ?? 0);
  const offset = Number.isSafeInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;

  // Select the transport before the local indexer guard or any Prisma read.
  // Missing/invalid hosted configuration must never fall through to local DB.
  if (process.env.VERCEL === "1" || process.env.PAIRFI_NATIVE_API_URL) {
    const { listRemoteHomeMarkets } = await import("./remote-markets");
    return listRemoteHomeMarkets({ board, venue, offset, limit, previewHost: params.previewHost ?? "",
      native: wantPairFi(board, venue), discovery: wantDiscovery(board, venue) });
  }

  const now = new Date();
  let native = wantPairFi(board, venue);
  let nativeError: string | null = null;
  if (native) {
    try {
      native = await indexerFollowsLiveFactory({ throwOnError: true });
    } catch {
      native = false;
      nativeError = "PairFi markets unavailable";
    }
  }
  if (oracleConfigured()) {
    // Preserve the authoritative native database and factory guard. Only small
    // ranking records cross HTTPS; native detail and trading keep their path.
    // Federation sends only bounded ranking fields. Full native records are
    // hydrated for the returned page, never for the whole native catalog.
    let nativeRanks: NativeRankRow[] = [];
    if (native) {
      try {
        const ranks = await prisma.$queryRaw<(Omit<NativeRankRow,"created"|"last"> & {created:Date;last:Date|null})[]>`SELECT p."pairId" AS id, p."volume24hUsd"::text AS volume,
          CASE WHEN p.status::text IN ('ACTIVE_CURVE','GRADUATING') THEN
            (greatest(p."realQuoteReserve",0)/power(10::numeric,a.decimals)*a."priceUsd")::text
            ELSE p."liquidityUsd"::text END AS liquidity,
          p."createdAt" AS created,p."lastTradeAt" AS last,p."tradeCount" AS trades
          FROM "Pair" p JOIN "Asset" a ON a.address=p."quoteAsset" WHERE NOT p.hidden ${nativeQuarantineSql()} ORDER BY p."pairId" LIMIT 201`;
        nativeRanks=ranks.map(row=>({...row,created:row.created.toISOString(),last:row.last?.toISOString()??null}));
        if (nativeRanks.length > 200) throw new Error("Native federation limit exceeded");
      } catch (err) {
        nativeError = isQuarantineStorageError(err) ? QUARANTINE_PUBLIC_UNAVAILABLE : "PairFi markets unavailable";
        nativeRanks = [];
      }
    }
    if (!wantDiscovery(board,venue)) {
      try {
        return withSourceHonesty(await loadCatalogPage({board,venue,offset,limit,now,native:native&&!nativeError,discovery:false,chainId:discoveryChainId(),usdQuote:USDG_ADDRESS}), nativeError, null);
      }
      catch { return withSourceHonesty(emptyHomeMarkets({board,venue}), "PairFi markets unavailable", null); }
    }
    let result:HomeMarketsResult;
    try { result=await oracleRead<HomeMarketsResult>("home",{board,venue,offset,limit,nativeRows:nativeRanks}); } catch {
      const fallback=await loadCatalogPage({board,venue,offset,limit,now,native:native&&!nativeError,discovery:false,chainId:discoveryChainId(),usdQuote:USDG_ADDRESS});
      return withSourceHonesty(fallback, nativeError, "External discovery temporarily unavailable");
    }
    const nativeIds=result.markets.filter(row=>row.source==='pairfi').map(row=>row.id.slice('pairfi:'.length));
    const nativePage=nativeIds.length ? await prisma.pair.findMany({where:publicNativePairWhere({pairId:{in:nativeIds}}),include:{base:true,quote:true}}).catch((err)=>{
      nativeError=isQuarantineStorageError(err)?QUARANTINE_PUBLIC_UNAVAILABLE:"PairFi markets unavailable";
      return [];
    }) : [];
    const nativeById=new Map(nativePage.map(pair=>{const row=pairFiRow(pair);return [row.id,row] as const;}));
    const markets=result.markets.flatMap(row=>{
      if(row.source!=="pairfi")return row;
      const nativeRow=nativeById.get(row.id);
      if(!nativeRow){nativeError="PairFi markets unavailable";return [];}
      return nativeRow;
    });
    return withSourceHonesty({ ...result, markets }, nativeError, result.discoveryError ?? null);
  }
  const result = await readHomeSources(native, wantDiscovery(board, venue), (includeNative, includeDiscovery) =>
    loadCatalogPage({ board, venue, offset, limit, now, native: includeNative, discovery: includeDiscovery,
      chainId: discoveryChainId(), usdQuote: USDG_ADDRESS }));
  return withSourceHonesty(result.data, nativeError ?? result.nativeError, result.discoveryError);
}
