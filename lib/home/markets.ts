import { oracleConfigured, oracleRead } from "@/lib/discovery/remote";
import { hostedEnvironment } from "@/lib/server/hosted-environment";
import { metricWindow } from "@/lib/discovery/rolling-metrics";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { overviewLiquidityUsd } from "@/lib/markets/stats";
import { indexerFollowsLiveFactory } from "@/lib/indexer/live-factory";
import { discoveryChainId } from "@/lib/discovery/venues";
import { asMarket, maps, volume24h } from "@/lib/discovery/queries";
import { marketView } from "@/lib/discovery/view";
import { discoveryRow } from "./discovery-row";
import { mulPrice } from "@/lib/discovery/pricing";
import { tokenAmount } from "@/lib/discovery/terminal";
import { parsePlain } from "@/lib/decimal-plain";
import { percentChange } from "@/lib/home/change";
import { homeCatalogQuery, nextCatalogOffset, type CatalogPage, type NativeRankRow } from "./catalog-query";
import { readHomeSources } from "./feed-errors";
import { CLASSIFICATION, USDG_ADDRESS } from "@/lib/discovery/constants";
import { publicMarketStatusLabel } from "@/lib/home/public-copy";
import { isQuarantineStorageError, nativeQuarantineSql, publicNativePairWhere, QUARANTINE_PUBLIC_UNAVAILABLE } from "@/lib/indexer/public-quarantine";
import { catalogBoundsActive, clampHomeLimit, parseHomeBoard, parseHomeVenue, wantPairFi, type CatalogBounds, type HomeBoard, type HomeVenue } from "@/lib/home/ranking";
import { TERMINAL_FILTER_HOSTED_REASON } from "@/lib/discovery/terminal-boards";

export { HOME_BOARDS, HOME_VENUES, TERMINAL_SCREENER_VENUES, HOME_DEFAULT_LIMIT, HOME_MAX_LIMIT, clampHomeLimit, homeTrendingScore, parseHomeBoard, parseHomeVenue, wantPairFi } from "@/lib/home/ranking";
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
  /** Quote-denominated pool liquidity. Null when reserves or pool token amounts are not stored. */
  liquidityQuote?: string | null;
  volume24hUsd: string | null;
  /** Quote-denominated indexed trade volume. Not a USD figure and not zero-filled. */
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
  /** Null when Native catalog is unavailable (do not invent zero). */
  pairFiCount: number | null;
  discoveryCount: number | null;
  discoveryError: string | null;
  nativeError: string | null;
  rankingError?: string | null;
  /** Requested filters the source cannot apply. Markets is then empty: unfiltered rows are never returned as matches. */
  filterError?: string | null;
  board: HomeBoard;
  venue: HomeVenue;
};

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
    liquidityQuote: null,
    volume24hUsd: p.volume24hUsd.toFixed(),
    volumeQuote: null,
    trades: p.tradeCount,
    trades24h: null,
    metricsCoverage: "complete",
    metricsAsOf: null,
    createdAt: p.createdAt.toISOString(),
    lastTradeAt: p.lastTradeAt?.toISOString() ?? null,
    venueId: "pairfi-native",
    venueLabel: "DEXOMO",
    classification: CLASSIFICATION.PAIRFI_NATIVE,
    chainId: ROBINHOOD_TESTNET_CHAIN_ID,
    chainLabel: "Robinhood Chain Testnet · 46630",
    native: true,
    tradingEnabled: p.status === "ACTIVE_CURVE" || p.status === "GRADUATED",
    status: p.status,
    statusLabel: publicMarketStatusLabel(p.status),
  };
}


async function loadCatalogPage(input: Parameters<typeof homeCatalogQuery>[0]): Promise<HomeMarketsResult> {
  if (!input.native && !input.discovery) {
    return { markets: [], count: 0, nextOffset: null, pairFiCount: 0, discoveryCount: 0,
      nativeError: null, discoveryError: null, board: input.board, venue: input.venue };
  }
  // Hydration shares the ranking/count snapshot, so concurrent deletion cannot
  // create holes within a response. Only this page's full records are fetched.
  return prisma.$transaction(async (tx) => {
    const [page] = await tx.$queryRaw<CatalogPage[]>(homeCatalogQuery(input));
    const nativeIds = page.entries.filter((e) => e.source === "pairfi").map((e) => e.id);
    const discoveryIds = page.entries.filter((e) => e.source === "discovery").map((e) => e.id);
    const pairs = nativeIds.length
      ? await tx.pair.findMany({ where: { pairId: { in: nativeIds } }, include: { base: true, quote: true } }) : [];
    const discovered = discoveryIds.length
      ? await tx.discoveredMarket.findMany({ where: { id: { in: discoveryIds } } }) : [];
    const markets = discovered.map((m) => asMarket(m)!).filter(Boolean);
    const { assets, venues } = markets.length
      ? await maps(input.chainId, markets, tx)
      : { assets: new Map(), venues: new Map() };
    const rankedMetrics = input.board === "volume" || input.board === "trending";
    const vols = rankedMetrics ? null : await volume24h(markets, assets, tx, input.now);
    const indexed = await indexedDiscoveryMetrics(markets, assets, tx, input.now);
    const byId = new Map(pairs.map((p) => [`pairfi:${p.pairId}`, pairFiRow(p)]));
    const entries = new Map(page.entries.filter((e) => e.source === "discovery").map((e) => [e.id, e]));
    for (const market of markets) {
      const metric = entries.get(market.id)!;
      const listed = discoveryRow(marketView(market, assets, venues, {
        volume24hQuote: rankedMetrics ? metric.quoteVolume : vols?.get(market.id)?.quote ?? null,
        volume24hUsd: rankedMetrics ? metric.volume : vols?.get(market.id)?.usd ?? null,
        trades24h: rankedMetrics ? metric.trades24h : vols?.get(market.id)?.trades ?? null,
        metricsComplete: rankedMetrics ? metric.metricsComplete : vols?.get(market.id)?.complete ?? false,
        metricsAsOf: metricWindow(input.now).end.toISOString(),
        buys24h: rankedMetrics ? metric.buys24h : vols?.get(market.id)?.buys ?? null,
        sells24h: rankedMetrics ? metric.sells24h : vols?.get(market.id)?.sells ?? null,
      }), {
        change24hPct: indexed.change24hPct.get(market.id) ?? null,
        volumeQuote: indexed.volumeQuote.get(market.id) ?? null,
        liquidityQuote: indexed.liquidityQuote.get(market.id) ?? null,
      });
      // V4 market.liquidityUsd is not a proven reserve. Deltas stay null.
      if (market.venueId === "uniswap-v4") listed.liquidityUsd = null;
      byId.set(`discovery:${market.id}`, listed);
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
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 });
}

type IndexedDiscoveryMetrics = {
  change24hPct: Map<string, string | null>;
  volumeQuote: Map<string, string | null>;
  liquidityQuote: Map<string, string | null>;
};

/** Quote price at or before the 24h mark, from retained swaps or candle closes. A shorter tape has no anchor. */
async function indexedDiscoveryMetrics(
  markets: { id: string; venueId: string; currency0: string; quoteAssetId: string; priceQuote: string | null; lastSwapAt: Date | null }[],
  assets: Map<string, { decimals: number | null; normalizedAddress: string }>,
  db: Prisma.TransactionClient,
  now: Date,
): Promise<IndexedDiscoveryMetrics> {
  const change24hPct = new Map<string, string | null>();
  const volumeQuote = new Map<string, string | null>();
  const liquidityQuote = new Map<string, string | null>();
  const marketIds = markets.map((market) => market.id);
  if (marketIds.length === 0) return { change24hPct, volumeQuote, liquidityQuote };
  const since = new Date(now.getTime() - 86_400_000);
  const ids = Prisma.join(marketIds);
  const [anchors, volumes, reserves] = await Promise.all([
    db.$queryRaw<{ marketId: string; price: string }[]>`
      SELECT DISTINCT ON (id) id AS "marketId", price::text AS price
      FROM (
        SELECT s."marketId" AS id, s."priceQuote" AS price, s.timestamp AS ts
        FROM "DiscoveredSwap" s
        WHERE s."marketId" IN (${ids}) AND s.timestamp <= ${since} AND s."priceQuote" > 0
        UNION ALL
        SELECT c."marketId", c.close, c."openTime" + interval '5 minutes'
        FROM "DiscoveredCandle" c
        WHERE c."marketId" IN (${ids}) AND c.interval = '5m' AND c.close > 0
          AND c."openTime" + interval '5 minutes' <= ${since}
        UNION ALL
        SELECT c."marketId", c.close, c."openTime" + interval '1 hour'
        FROM "DiscoveredCandle" c
        WHERE c."marketId" IN (${ids}) AND c.interval = '1h' AND c.close > 0
          AND c."openTime" + interval '1 hour' <= ${since}
      ) ends
      ORDER BY id, ts DESC`,
    db.$queryRaw<{ id: string; volumeQuote: string | null }[]>`
      WITH candle AS (
        SELECT c."marketId" AS id, sum(c."volumeQuote") AS quote, sum(c."txCount")::int AS txs
        FROM "DiscoveredCandle" c
        WHERE c.interval = '5m' AND c."marketId" IN (${ids})
          AND c."openTime" >= ${since} AND c."openTime" <= ${now}
        GROUP BY c."marketId"
      ), raw AS (
        SELECT s."marketId" AS id,
          sum(abs(s."quoteAmount") / power(10::numeric, a.decimals)) AS quote,
          count(*)::int AS txs
        FROM "DiscoveredSwap" s
        JOIN "DiscoveredMarket" m ON m.id = s."marketId"
        JOIN "DiscoveredAsset" a ON a.id = m."quoteAssetId"
        WHERE s."marketId" IN (${ids}) AND s.timestamp >= ${since} AND s.timestamp <= ${now}
          AND a.decimals BETWEEN 0 AND 36
        GROUP BY s."marketId"
      )
      SELECT m.id,
        CASE
          WHEN raw.txs IS NOT NULL AND raw.txs = m."tradeCount" AND raw.quote > 0 THEN raw.quote::text
          WHEN candle.quote IS NOT NULL AND candle.quote > 0 THEN candle.quote::text
          WHEN raw.quote IS NOT NULL AND raw.quote > 0 THEN raw.quote::text
          ELSE NULL
        END AS "volumeQuote"
      FROM "DiscoveredMarket" m
      LEFT JOIN candle ON candle.id = m.id
      LEFT JOIN raw ON raw.id = m.id
      WHERE m.id IN (${ids})`,
    db.$queryRaw<{ id: string; source: string; reserveBase: string | null; reserveQuote: string | null; token0Amount: string | null; token1Amount: string | null }[]>`
      SELECT DISTINCT ON (s."marketId") s."marketId" AS id, s.source,
        s."reserveBase"::text AS "reserveBase", s."reserveQuote"::text AS "reserveQuote",
        s."token0Amount"::text AS "token0Amount", s."token1Amount"::text AS "token1Amount"
      FROM "LiquiditySnapshot" s
      WHERE s."marketId" IN (${ids})
      ORDER BY s."marketId", s."blockNumber" DESC`,
  ]);
  const thenPrice = new Map(anchors.map((row) => [row.marketId, row.price]));
  for (const market of markets) {
    const laterAt = market.lastSwapAt?.getTime() ?? 0;
    const later = laterAt > since.getTime() ? market.priceQuote : null;
    change24hPct.set(market.id, percentChange(thenPrice.get(market.id) ?? null, later));
    const quote = assets.get(market.quoteAssetId);
    liquidityQuote.set(market.id, quoteLiquidity(market, quote, reserves.find((row) => row.id === market.id)));
  }
  for (const row of volumes) volumeQuote.set(row.id, positiveDecimal(row.volumeQuote));
  return { change24hPct, volumeQuote, liquidityQuote };
}

function positiveDecimal(value: string | null | undefined): string | null {
  const parsed = parsePlain(value);
  if (!parsed || parsed.neg || parsed.unscaled === 0n) return null;
  return String(value).trim();
}

/**
 * V2 liquidity is both Sync reserves, counted in the quote asset (2 × quote reserve).
 * V4 liquidity is the stored quote token amount only. Active L is not TVL.
 */
function quoteLiquidity(
  market: { venueId: string; currency0: string },
  quote: { decimals: number | null; normalizedAddress: string } | undefined,
  snapshot: { source: string; reserveBase: string | null; reserveQuote: string | null; token0Amount: string | null; token1Amount: string | null } | undefined,
): string | null {
  if (!quote || quote.decimals == null || quote.decimals < 0 || quote.decimals > 36 || !snapshot) return null;
  if (market.venueId === "uniswap-v2" && snapshot.source === "v2-sync") {
    if (snapshot.reserveBase == null || snapshot.reserveQuote == null) return null;
    const human = tokenAmount(snapshot.reserveQuote, quote.decimals);
    return positiveDecimal(human ? mulPrice(human, "2") : null);
  }
  if (market.venueId !== "uniswap-v4") return null;
  if (snapshot.token0Amount == null || snapshot.token1Amount == null) return null;
  const quoteIs0 = market.currency0.toLowerCase() === quote.normalizedAddress.toLowerCase();
  const raw = quoteIs0 ? snapshot.token0Amount : snapshot.token1Amount;
  return positiveDecimal(tokenAmount(raw, quote.decimals));
}


function unsupportedFilterPage(board: HomeBoard, venue: HomeVenue): HomeMarketsResult {
  return { markets: [], count: null, nextOffset: null, pairFiCount: null, discoveryCount: null,
    nativeError: null, discoveryError: null, filterError: TERMINAL_FILTER_HOSTED_REASON, board, venue };
}

export async function listHomeMarkets(params: {
  board?: string | null;
  venue?: string | null;
  offset?: number;
  limit?: number;
  previewHost?: string;
  /** Omit or true keeps the board's native rows. False is the chain-4663 board. */
  includeNative?: boolean;
  /** Omit or true keeps external rows. False is the chain-46630 board. */
  includeDiscovery?: boolean;
  bounds?: CatalogBounds;
}): Promise<HomeMarketsResult> {
  const board = parseHomeBoard(params.board);
  const venue = parseHomeVenue(params.venue);
  const limit = clampHomeLimit(params.limit);
  const rawOffset = Number(params.offset ?? 0);
  const offset = Number.isSafeInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;
  const requestNative = params.includeNative !== false && wantPairFi(board, venue);
  const requestDiscovery = params.includeDiscovery !== false && wantDiscovery(board, venue);

  // The remote transports (hosted Discovery /home and the native API page) cannot apply
  // liquidity, volume or activity bounds. Return an explicit unsupported page instead of
  // unfiltered rows presented as matches; missing liquidity/volume is never treated as zero.
  const remoteTransport = hostedEnvironment() || Boolean(process.env.PAIRFI_NATIVE_API_URL);
  if (catalogBoundsActive(params.bounds) && (remoteTransport || (requestDiscovery && oracleConfigured()))) {
    return unsupportedFilterPage(board, venue);
  }

  // Select the transport before the local indexer guard or any Prisma read.
  // Missing/invalid hosted configuration must never fall through to local DB.
  if (remoteTransport) {
    const { listRemoteHomeMarkets } = await import("./remote-markets");
    return listRemoteHomeMarkets({ board, venue, offset, limit, previewHost: params.previewHost ?? "",
      native: requestNative, discovery: requestDiscovery });
  }

  const now = new Date();
  let native = requestNative;
  let nativeError: string | null = null;
  if (native) {
    try {
      native = await indexerFollowsLiveFactory({ throwOnError: true });
    } catch {
      native = false;
      nativeError = "DEXOMO markets unavailable";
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
      } catch (err) { nativeError=isQuarantineStorageError(err) ? QUARANTINE_PUBLIC_UNAVAILABLE : "DEXOMO markets unavailable"; nativeRanks=[]; }
    }
    if (!requestDiscovery) {
      try { return {...(await loadCatalogPage({board,venue,offset,limit,now,native:native&&!nativeError,discovery:false,chainId:discoveryChainId(),usdQuote:USDG_ADDRESS,bounds:params.bounds})),nativeError}; }
      catch (err) { return {markets:[],count:null,nextOffset:null,pairFiCount:0,discoveryCount:0,nativeError:isQuarantineStorageError(err) ? QUARANTINE_PUBLIC_UNAVAILABLE : "DEXOMO markets unavailable",discoveryError:null,board,venue}; }
    }
    let result:HomeMarketsResult;
    try { result=await oracleRead<HomeMarketsResult>("home",{board,venue,offset,limit,nativeRows:nativeRanks}); } catch {
      const fallback=await loadCatalogPage({board,venue,offset,limit,now,native:native&&!nativeError,discovery:false,chainId:discoveryChainId(),usdQuote:USDG_ADDRESS,bounds:params.bounds});
      return {...fallback,nativeError,discoveryError:"External discovery temporarily unavailable"};
    }
    const nativeIds=result.markets.filter(row=>row.source==='pairfi').map(row=>row.id.slice('pairfi:'.length));
    const nativePage=nativeIds.length ? await prisma.pair.findMany({where:publicNativePairWhere({pairId:{in:nativeIds}}),include:{base:true,quote:true}}).catch((err)=>{
      nativeError=isQuarantineStorageError(err) ? QUARANTINE_PUBLIC_UNAVAILABLE : "DEXOMO markets unavailable";
      return [];
    }) : [];
    const nativeById=new Map(nativePage.map(pair=>{const row=pairFiRow(pair);return [row.id,row] as const;}));
    const markets=result.markets.flatMap(row=>{
      if(row.source!=="pairfi")return row.venueId==="uniswap-v4"&&row.liquidityUsd!=null?{...row,liquidityUsd:null}:row;
      const nativeRow=nativeById.get(row.id);
      if(!nativeRow){nativeError="DEXOMO markets unavailable";return [];}
      return nativeRow;
    });
    return {...result,nativeError,markets};
  }
  const result = await readHomeSources(native, requestDiscovery, (includeNative, includeDiscovery) =>
    loadCatalogPage({ board, venue, offset, limit, now, native: includeNative, discovery: includeDiscovery,
      chainId: discoveryChainId(), usdQuote: USDG_ADDRESS, bounds: params.bounds }));
  return { ...result.data, nativeError: nativeError ?? result.nativeError, discoveryError: result.discoveryError };
}
