import { tokenAmount } from "@/lib/discovery/terminal";
import { aggregateDiscoveryCandles } from "@/lib/discovery/candles";
import { humanAmount, mulPrice } from "@/lib/discovery/pricing";
import { pairRankRepresentativeSql } from "@/lib/discovery/pair-sql";
import { Prisma } from "@/lib/generated/prisma/client";
import type { PoolClient } from "pg";
import { rows, sqlRows } from "./db";
import { homePoolsQuery } from "./home-pools";
import { homeCatalogQuery, type CatalogPage, type NativeRankRow } from "@/lib/home/catalog-query";
import { clampHomeLimit, isDiscoveryScreenerVenue, parseHomeBoard, parseHomeVenue } from "@/lib/home/ranking";
import { discoveryRow } from "@/lib/home/discovery-row";
import { rollingMetricsQuery, metricWindow, type RollingMetrics } from "@/lib/discovery/rolling-metrics";
import { marketView, poolAddressForms, serializeCandle, serializeSwap, searchDiscovery, wantsNewMarketsFilter } from "@/lib/discovery/view";
import { readTerminalWindows, type TerminalWindowsRow } from "@/lib/discovery/terminal-metrics-sql";
import { percentChange } from "@/lib/home/change";
import { freshnessFromCheckpoints } from "@/lib/discovery/chain-freshness";
import { discoveryFreshnessLabels, readContractCoverage, readDiscoveredContract, readIndexedMarket, readLastSwapBlock } from "@/lib/discovery/read-api";
import { isUsdPegQuote } from "@/lib/discovery/pricing";
import { USDG_ADDRESS, WETH_ADDRESS, NATIVE_ETH_ADDRESS } from "@/lib/discovery/constants";
import { filterLargeTrades, swapNotionalUsd } from "@/lib/discovery/terminal-trades";
import { assertInterval, parseMarketsQuery } from "./params";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord, DiscoveryVenueRecord, DiscoverySwapRecord, DiscoveryCandleRecord } from "@/lib/discovery/types";

const chainId = 4663;
const bounded = (value: unknown, fallback = 25, max = 50) => Math.max(1, Math.min(max, Math.floor(Number(value) || fallback)));
export type HomeInput = {board?: string; venue?: string; offset?: number; limit?: number; nativeRows?: NativeRankRow[]};

type LastSwapRow={id:string;swapId:string;timestamp:Date;baseAmount:string;quoteAmount:string;priceQuote:string;priceUsd:string|null;prevPriceQuote:string|null};
/** A last swap below this USD notional is dust: it can set a price but says nothing about where the market trades. */
export const DUST_SWAP_USD=1;
/** A price this many times above/below the previous swap's price is a discontinuity. */
export const PRICE_DISCONTINUITY_RATIO=10;
/**
 * Where a market's USD price came from and how far to trust it. ADDITIVE and descriptive only: the raw
 * priceQuote / priceUsd / liquidityUsd are never altered, and no price or liquidity is invented. "unreliable"
 * means the displayed price comes from a dust-sized last swap that jumped away from the previous price.
 * The API never certifies a price, so the best grade is "unverified".
 */
export function priceProvenance(market:DiscoveryMarketRecord,base:DiscoveryAssetRecord|undefined,quote:DiscoveryAssetRecord|undefined,last:LastSwapRow|undefined) {
  if(market.priceUsd==null)return {basis:null,usdBasis:null,observedAt:market.lastSwapAt?.toISOString()??null,lastSwapNotionalUsd:null,reliability:'unavailable' as const,reasons:['no_usd_price']};
  const usdPeg=!!quote&&isUsdPegQuote(quote.normalizedAddress);
  const reasons:string[]=[];
  const same=last&&Number.isFinite(Number(last.priceQuote))&&Number(last.priceQuote)===Number(market.priceQuote);
  let notional:string|null=null;
  if(last){
    notional=swapNotionalUsd({baseAmount:last.baseAmount,priceUsd:last.priceUsd} as never,base?.decimals)??(usdPeg&&quote?.decimals!=null?humanAmount(BigInt(last.quoteAmount),quote.decimals):null);
  } else reasons.push('no_indexed_swap');
  if(market.liquidityUsd==null)reasons.push('no_liquidity_data');
  const dust=notional!=null&&Number.isFinite(Number(notional))&&Number(notional)<DUST_SWAP_USD;
  if(dust)reasons.push('dust_last_swap');
  const ratio=last?.prevPriceQuote!=null?Number(last.priceQuote)/Number(last.prevPriceQuote):null;
  const diverges=ratio!=null&&Number.isFinite(ratio)&&ratio>0&&(ratio>=PRICE_DISCONTINUITY_RATIO||ratio<=1/PRICE_DISCONTINUITY_RATIO);
  if(diverges)reasons.push('diverges_from_prior_swap');
  return {basis:same?'last_indexed_swap' as const:'indexed_market_state' as const,usdBasis:usdPeg?'usd_peg_quote' as const:'indexer_derived' as const,
    observedAt:(last?.timestamp?new Date(last.timestamp):market.lastSwapAt)?.toISOString()??null,lastSwapNotionalUsd:notional,
    reliability:dust&&(last?.prevPriceQuote==null||diverges)?'unreliable' as const:'unverified' as const,reasons};
}

// `windows` adds the Layer 1 5m/1h metrics (one grouped statement, lib/discovery/terminal-metrics-sql.ts) to
// list, search and detail rows. Home and asset rows never ask for it.
async function hydrate(db: PoolClient, markets: DiscoveryMarketRecord[], now = new Date(), options: { windows?: boolean } = {}) {
  if (!markets.length) return [];
  const ids = markets.map(m => m.id);
  const assets = await rows<DiscoveryAssetRecord>(db, 'SELECT * FROM "DiscoveredAsset" WHERE id = ANY($1::text[])', [[...new Set(markets.flatMap(m => [m.baseAssetId, m.quoteAssetId]))]]);
  const venues = await rows<DiscoveryVenueRecord>(db, 'SELECT * FROM "MarketVenue" WHERE id = ANY($1::text[])', [[...new Set(markets.map(m => m.venueRowId))]]);
  const metrics = await sqlRows<RollingMetrics>(db, rollingMetricsQuery(ids, now));
  const assetMap = new Map(assets.map(a => [a.id, a]));
  const venueMap = new Map(venues.map(v => [v.id, v]));
  const metricMap = new Map(metrics.map(m => [m.id, m]));
  // One index lookup per requested market; no all-catalog DISTINCT in Node.
  const anchors = await rows<{id:string;minutes:number;priceQuote:string|null}>(db, `SELECT m.id,w.minutes,a.close AS "priceQuote" FROM "DiscoveredMarket" m CROSS JOIN (VALUES (5),(60),(360),(1440)) w(minutes)
    LEFT JOIN LATERAL (SELECT c.close FROM "DiscoveredCandle" c WHERE c."marketId"=m.id AND c.interval=CASE WHEN w.minutes<=60 THEN '5m' ELSE '1h' END
      AND c."openTime" < $2::timestamp - make_interval(mins=>w.minutes)
      AND c."openTime" >= $2::timestamp - make_interval(mins=>w.minutes) - CASE WHEN w.minutes<=60 THEN interval '5 minutes' ELSE interval '1 hour' END
      ORDER BY c."openTime" DESC LIMIT 1) a ON true WHERE m.id=ANY($1::text[])`,[ids,now]);
  const anchorMap = new Map(anchors.map(a=>[`${a.id}:${a.minutes}`,a.priceQuote]));
  const reserves=await rows<{id:string;reserveBase:string|null;reserveQuote:string|null}>(db,`SELECT m.id,s."reserveBase"::text,s."reserveQuote"::text FROM "DiscoveredMarket" m LEFT JOIN LATERAL (SELECT "reserveBase","reserveQuote" FROM "LiquiditySnapshot" WHERE "marketId"=m.id AND timestamp>=now()-interval '5 minutes' AND (m."lastSwapAt" IS NULL OR timestamp>=m."lastSwapAt") ORDER BY "blockNumber" DESC LIMIT 1) s ON true WHERE m.id=ANY($1::text[])`,[ids]);
  const reserveMap=new Map(reserves.map(r=>[r.id,r]));
  // metricsAsOf is the venue's CERTIFIED metrics watermark (DiscoveryMetricCursor.through) capped at the last closed
  // 5-minute boundary: the same definition as `freshness.metricsAsOf`. It is never the request time. A venue with no
  // cursor has no trustworthy timestamp, so the value is null. Issued before the terminal read (see below).
  const windowEnd=metricWindow(now).end.getTime();
  const cursors=await rows<{id:string;through:Date|string|null}>(db,'SELECT id,through FROM "DiscoveryMetricCursor" WHERE id=ANY($1::text[])',[[...new Set(markets.map(m=>`${m.chainId}:${m.venueId}`))]]);
  const certified=new Map(cursors.map(c=>[c.id,c.through==null?null:new Date(Math.min(new Date(c.through).getTime(),windowEnd)).toISOString()]));
  // The last two indexed swaps of every market that shows a USD price, to say where that price came from.
  const priced=markets.filter(m=>m.priceUsd!=null).map(m=>m.id);
  const lastSwaps=priced.length?await rows<LastSwapRow>(db,`SELECT m.id,l.id AS "swapId",l.timestamp,l."baseAmount",l."quoteAmount",l."priceQuote",l."priceUsd",p."priceQuote" AS "prevPriceQuote"
    FROM "DiscoveredMarket" m
    CROSS JOIN LATERAL (SELECT id,timestamp,"baseAmount","quoteAmount","priceQuote","priceUsd" FROM "DiscoveredSwap" WHERE "marketId"=m.id ORDER BY timestamp DESC,"blockNumber" DESC,"logIndex" DESC LIMIT 1) l
    LEFT JOIN LATERAL (SELECT "priceQuote" FROM "DiscoveredSwap" WHERE "marketId"=m.id ORDER BY timestamp DESC,"blockNumber" DESC,"logIndex" DESC OFFSET 1 LIMIT 1) p ON true
    WHERE m.id=ANY($1::text[])`,[priced]):[];
  const lastSwapMap=new Map(lastSwaps.map(r=>[r.id,r]));
  // Issued LAST: a failed read aborts the request's single transaction, so nothing may follow it.
  const terminal=options.windows?await readTerminalWindows(q=>sqlRows<TerminalWindowsRow>(db,q),markets,assetMap,now):undefined;
  return markets.map(m => {
    const metric = metricMap.get(m.id);
    const quote = assetMap.get(m.quoteAssetId);
    return {...marketView(m, assetMap, venueMap, {
      volume24hQuote:metric?.quote, volume24hUsd:quote && isUsdPegQuote(quote.normalizedAddress) ? metric?.quote : null,
      trades24h:metric?.trades, buys24h:metric?.buys, sells24h:metric?.sells, metricsComplete:metric?.complete,
      metricsAsOf:certified.get(`${m.chainId}:${m.venueId}`)??null, ...terminal?.get(m.id),
    }),priceProvenance:priceProvenance(m,assetMap.get(m.baseAssetId),quote,lastSwapMap.get(m.id)),
      liquidityBase:tokenAmount(reserveMap.get(m.id)?.reserveBase,assetMap.get(m.baseAssetId)?.decimals),
      liquidityQuote:tokenAmount(reserveMap.get(m.id)?.reserveQuote,quote?.decimals),change5mPct:percentChange(anchorMap.get(`${m.id}:5`)??null,m.priceQuote),
      change1hPct:percentChange(anchorMap.get(`${m.id}:60`)??null,m.priceQuote),
      change6hPct:percentChange(anchorMap.get(`${m.id}:360`)??null,m.priceQuote),
      change24hPct:percentChange(anchorMap.get(`${m.id}:1440`)??null,m.priceQuote)};
  });
}

// The top K of a union is contained in the union of each partition's top K.
// Select IDs using existing indexes BEFORE shared ranking SQL; never hydrate K rows.
async function candidates(db:PoolClient, board:string, venue:string, k:number, now:Date):Promise<string[]|undefined> {
  const venueSql=isDiscoveryScreenerVenue(venue)?Prisma.sql`AND m."venueId"=${venue}`:Prisma.empty;
  const select=async (where:Prisma.Sql,order:Prisma.Sql) => sqlRows<{id:string}>(db,Prisma.sql`SELECT m.id FROM "DiscoveredMarket" m WHERE m."chainId"=4663 ${venueSql} ${where} AND ${board==='new'?Prisma.sql`NOT EXISTS (SELECT 1 FROM (SELECT id,"baseAssetId","quoteAssetId","venueId","createdAt" FROM "DiscoveredMarket" WHERE "chainId"=4663 AND "createdAt">=${new Date(now.getTime()-7*86400000)} AND "createdAt">=m."createdAt" ORDER BY "createdAt" DESC OFFSET 0) p WHERE p."baseAssetId"=m."baseAssetId" AND p."quoteAssetId"=m."quoteAssetId" ${isDiscoveryScreenerVenue(venue)?Prisma.sql`AND p."venueId"=${venue}`:Prisma.empty} AND (p."createdAt",p.id)>(m."createdAt",m.id))`:pairRankRepresentativeSql(venue)} ORDER BY ${order} LIMIT ${k}`);
  if(board==='new')return (await select(Prisma.sql`AND m."createdAt">=${new Date(now.getTime()-7*86400000)}`,Prisma.sql`m."createdAt" DESC,m.id`)).map(r=>r.id);
  if(board==='liquidity') {
    const high=await select(Prisma.sql`AND m."liquidityUsd" IS NOT NULL`,Prisma.sql`m."liquidityUsd" DESC,m.id`);
    const low=high.length<k?await select(Prisma.sql`AND m."liquidityUsd" IS NULL`,Prisma.sql`m.id`):[];
    return [...high,...low].map(r=>r.id);
  }
  if(board==='volume'||board==='trending') {
    const {start,end}=metricWindow(now);
    const eligible=await rows(db,'SELECT id FROM "DiscoveryMetricCursor" WHERE since <= $1 AND through >= $2 LIMIT 1',[start,end]);
    if(eligible.length)return undefined; // Shared global SQL remains authoritative with complete metrics.
    if(board==='volume')return (await select(Prisma.empty,Prisma.sql`m.id`)).map(r=>r.id);
    const hour=new Date(now.getTime()-3600000),day=new Date(now.getTime()-86400000);
    const hot=await select(Prisma.sql`AND m."lastSwapAt">${hour} AND m."lastSwapAt"<=${now}`,Prisma.sql`m."lastSwapAt" DESC,m.id`);
    const warm=hot.length<k?await select(Prisma.sql`AND m."lastSwapAt">${day} AND m."lastSwapAt"<=${hour}`,Prisma.sql`m."lastSwapAt" DESC,m.id`):[];
    const cold=hot.length+warm.length<k?await select(Prisma.sql`AND (m."lastSwapAt" IS NULL OR m."lastSwapAt"<=${day} OR m."lastSwapAt">${now})`,Prisma.sql`m.id`):[];
    return [...hot,...warm,...cold].map(r=>r.id);
  }
  const active=await select(Prisma.sql`AND m."lastSwapAt" IS NOT NULL`,Prisma.sql`m."lastSwapAt" DESC,m."tradeCount" DESC,m."createdAt" DESC,m.id`);
  if(active.length>=k)return active.map(r=>r.id);
  const traded=await select(Prisma.sql`AND m."lastSwapAt" IS NULL AND m."tradeCount">0`,Prisma.sql`m."tradeCount" DESC,m."createdAt" DESC,m.id`);
  const empty=active.length+traded.length<k?await select(Prisma.sql`AND m."lastSwapAt" IS NULL AND m."tradeCount"=0`,Prisma.sql`m."createdAt" DESC,m.id`):[];
  return [...active,...traded,...empty].map(r=>r.id);
}

/**
 * /home cannot rank by price change: the catalog SQL has no gainers/losers ordering, so those boards run the
 * recency-ordered All SQL. They are therefore reported as 'all' (what the deployed API did) and the unavailable
 * ranking is stated in `rankingError`, an existing optional HomeMarketsResult field the client passes through to
 * its warnings. No percent change is computed or invented here.
 */
export const HOME_RANKING_UNAVAILABLE: Readonly<Record<string, string>> = {
  gainers: 'Gainers ranking is not available from this endpoint; showing the recency-ordered All board.',
  losers: 'Losers ranking is not available from this endpoint; showing the recency-ordered All board.',
};
export async function home(db: PoolClient, input: HomeInput) {
  const requested=parseHomeBoard(input.board);
  const rankingError=HOME_RANKING_UNAVAILABLE[requested]??null;
  const board=rankingError?'all' as const:requested;
  const venue=parseHomeVenue(input.venue), limit=clampHomeLimit(input.limit);
  const offset=Math.max(0, Math.min(1000000, Math.floor(Number(input.offset)||0)));
  const nativeRows=(venue==='all'||venue==='pairfi') ? input.nativeRows??[] : [];
  const now=new Date();
  const discoveryIds=board!=='pairfi'&&venue!=='pairfi'?await candidates(db,board,venue,offset+limit+1,now):[];
  const [page]=await sqlRows<CatalogPage>(db,homeCatalogQuery({board,venue,limit:limit+1,offset,now,native:false,nativeRows,discoveryIds,skipDiscoveryCount:true,discovery:board!=='pairfi'&&venue!=='pairfi',chainId,usdQuote:USDG_ADDRESS}));
  const hasMore=page.entries.length>limit;
  page.entries=page.entries.slice(0,limit);
  const ids=page.entries.filter(e=>e.source==='discovery').map(e=>e.id);
  const markets=ids.length ? await sqlRows<DiscoveryMarketRecord & {representativeId:string;poolCount:number}>(db,
    homePoolsQuery(ids,venue,now)) : [];
  if(markets.length!==ids.length||markets.some(m=>!Number.isInteger(m.poolCount)||m.poolCount<1))throw new Error('discovery_home_pools_unavailable');
  const views=await hydrate(db,markets,now);
  const byId=new Map(views.map((v,i)=>[markets[i].representativeId,{...discoveryRow(v,{change24hPct:v.change24hPct}),poolCount:markets[i].poolCount}]));
  const count=null;
  return {markets:page.entries.map(e=>e.source==='pairfi'?{id:`pairfi:${e.id}`,source:'pairfi'}:byId.get(e.id)),
    count,nextOffset:hasMore?offset+page.entries.length:null,
    pairFiCount:page.pairFiCount,discoveryCount:null,nativeError:null,discoveryError:null,board,venue,...(rankingError?{rankingError}:{})};
}

export async function search(db: PoolClient, raw: string) {
  const q=raw.trim().slice(0,150), lower=q.toLowerCase();
  if(q.length<2)return {assets:[],markets:[]};
  const address=/^0x[a-f0-9]{40}$/.test(lower), pool=/^0x[a-f0-9]{64}$/.test(lower);
  // Exact identity paths use existing PK/address/pool indexes. Text fallback is
  // bounded in PostgreSQL; prefix plan is profiled against the existing indexes.
  const pairAssetGroups:string[][]=[];
  let assets=pool||q.includes('/')?[]:await rows<DiscoveryAssetRecord>(db,address?
    'SELECT * FROM "DiscoveredAsset" WHERE id=$1 LIMIT 40':
    `SELECT * FROM "DiscoveredAsset" WHERE "chainId"=4663 AND (symbol=ANY($1::text[]) OR name=ANY($1::text[])) ORDER BY id LIMIT 40`,
    address?[`${chainId}:${lower}`]:[[q,q.toUpperCase(),q.toLowerCase(),q[0].toUpperCase()+q.slice(1).toLowerCase()]]);
  if(!assets.length&&!address&&!pool&&!q.includes('/')) {
    let prefixes=[''];
    for(const char of q.slice(0,2))prefixes=[...new Set(prefixes.flatMap(p=>[p+char.toUpperCase(),p+char.toLowerCase()]))];
    assets=await rows<DiscoveryAssetRecord>(db,`WITH prefixes AS (SELECT unnest($1::text[]) AS prefix), hits AS (
      SELECT a.* FROM prefixes p CROSS JOIN LATERAL (SELECT * FROM "DiscoveredAsset" WHERE "chainId"=4663 AND symbol>=p.prefix AND symbol<p.prefix||chr(65535) AND symbol ILIKE $2 ORDER BY symbol LIMIT 40) a
      UNION SELECT a.* FROM prefixes p CROSS JOIN LATERAL (SELECT * FROM "DiscoveredAsset" WHERE "chainId"=4663 AND name>=p.prefix AND name<p.prefix||chr(65535) AND name ILIKE $2 ORDER BY name LIMIT 40) a
    ) SELECT * FROM hits LIMIT 40`,[prefixes,q.replace(/[\\%_]/g,'\\$&')+'%']);
  }
  if(q.includes('/')) {
    const parts=q.split('/').map(p=>p.trim()).filter(Boolean).slice(0,2);
    const pairAssets:DiscoveryAssetRecord[]=[];
    for(const part of parts) {
      const known=part.toUpperCase()==='USDG'?USDG_ADDRESS:part.toUpperCase()==='WETH'?WETH_ADDRESS:part.toUpperCase()==='ETH'?NATIVE_ETH_ADDRESS:null;
      const found=await rows<DiscoveryAssetRecord>(db,`SELECT * FROM "DiscoveredAsset" WHERE "chainId"=4663 AND (symbol=ANY($1::text[]) OR "normalizedAddress"=$2) ORDER BY id LIMIT 20`,[[part,part.toUpperCase(),part.toLowerCase()],part.toLowerCase()]);
      if(known)found.push(...await rows<DiscoveryAssetRecord>(db,'SELECT * FROM "DiscoveredAsset" WHERE id=$1',[`4663:${known.toLowerCase()}`]));
      pairAssets.push(...found);pairAssetGroups.push(found.map(a=>a.id));
    }
    assets=[...new Map(pairAssets.map(a=>[a.id,a])).values()];
  }
  const ids=assets.map(a=>a.id);
  // poolAddress is stored checksummed (V2) while poolId is lowercase: compare every spelling of an address query.
  // A V4 PoolId (64 hex) is matched by "poolId" and has no poolAddress.
  const poolForms=poolAddressForms(lower);
  const match=pairAssetGroups.length===2?Prisma.sql`(("baseAssetId"=ANY(${pairAssetGroups[0]}::text[]) AND "quoteAssetId"=ANY(${pairAssetGroups[1]}::text[])) OR ("baseAssetId"=ANY(${pairAssetGroups[1]}::text[]) AND "quoteAssetId"=ANY(${pairAssetGroups[0]}::text[])))`:Prisma.sql`("poolId"=${lower} OR "poolAddress"=ANY(${poolForms}::text[]) OR "baseAssetId"=ANY(${ids}::text[]) OR "quoteAssetId"=ANY(${ids}::text[]))`;
  const common=pairAssetGroups.length!==2&&ids.some(id=>[USDG_ADDRESS,WETH_ADDRESS,NATIVE_ETH_ADDRESS].some(a=>id===`4663:${a.toLowerCase()}`));
  const source=common?Prisma.sql`"DiscoveredMarket"`:Prisma.sql`(SELECT * FROM "DiscoveredMarket" WHERE "chainId"=4663 AND ${match} OFFSET 0) matched`;
  const active=await sqlRows<DiscoveryMarketRecord>(db,Prisma.sql`SELECT * FROM ${source} WHERE "chainId"=4663 AND "lastSwapAt" IS NOT NULL AND ${match}
    ORDER BY "lastSwapAt" DESC,"createdBlock" DESC,id LIMIT 50`);
  const inactive=active.length<50?await sqlRows<DiscoveryMarketRecord>(db,Prisma.sql`SELECT * FROM ${source} WHERE "chainId"=4663 AND "lastSwapAt" IS NULL AND ${match}
    ORDER BY "createdBlock" DESC,id LIMIT ${50-active.length}`):[];
  const markets=[...active,...inactive];
  const found=searchDiscovery({q,assets,markets});
  return {assets:found.assets.map(a=>({address:a.address,symbol:a.metadataStatus==="FAILED"||a.metadataStatus==="UNSAFE"?null:a.symbol,name:a.metadataStatus==="FAILED"||a.metadataStatus==="UNSAFE"?null:a.name,metadataStatus:a.metadataStatus})),markets:await hydrate(db,found.markets,new Date(),{windows:true})};
}
async function indexedMarketExists(db:PoolClient,id:string) {
  const [market]=await rows<{id:string}>(db,'SELECT id FROM "DiscoveredMarket" WHERE id=$1',[id]);
  return Boolean(market);
}
export async function swaps(db: PoolClient,id:string,cursor:string|null,limit:number,minUsd?:number|null) {
  // A missing market is not an empty trade history. Callers map null to 404.
  if(!await indexedMarketExists(db,id))return null;
  const take=bounded(limit);
  const threshold=minUsd!=null&&Number.isFinite(minUsd)&&minUsd>0?minUsd:null;
  // With a USD threshold, scan a bounded wider retained window then filter (same rule as the local read path:
  // never invent rows). Without one the page is exactly as before.
  const scan=threshold!=null?Math.min(Math.max(take*4,take),200):take;
  const items=await rows<DiscoverySwapRecord>(db,`SELECT * FROM "DiscoveredSwap" WHERE "marketId"=$1
    AND ($2::text IS NULL OR (timestamp,id)<(SELECT timestamp,id FROM "DiscoveredSwap" WHERE id=$2 AND "marketId"=$1))
    ORDER BY timestamp DESC,id DESC LIMIT $3`,[id,cursor,scan+1]);
  if(threshold==null)return {swaps:items.slice(0,take).map(serializeSwap),nextCursor:items.length>take?items[take-1].id:null};
  const scanned=items.slice(0,scan).map(serializeSwap);
  const [base]=await rows<{decimals:number|null}>(db,'SELECT a.decimals FROM "DiscoveredMarket" m JOIN "DiscoveredAsset" a ON a.id=m."baseAssetId" WHERE m.id=$1',[id]);
  const large=filterLargeTrades(scanned,base?.decimals??null,threshold);
  const page=large.trades.slice(0,take);
  // The cursor continues the SCAN, so rows past the scanned window are never skipped.
  const nextCursor=large.trades.length>take?page[page.length-1].id:items.length>scan?scanned[scanned.length-1].id:null;
  return {swaps:page,nextCursor,minUsd:threshold,largeTradeUnavailableReason:large.unavailableReason};
}
export async function candles(db:PoolClient,id:string,interval:string,limit:number) {
  assertInterval(interval); // an unknown interval is rejected, never coerced to 5m
  // A missing market is not an empty candle history. Callers map null to 404.
  if(!await indexedMarketExists(db,id))return null;
  const take=bounded(limit,400,1000);
  const items=await rows<DiscoveryCandleRecord>(db,'SELECT * FROM "DiscoveredCandle" WHERE "marketId"=$1 AND interval=$2 ORDER BY "openTime" DESC LIMIT $3',[id,interval,take]);
  // Unknown pools can invalidate the venue coverage watermark while known swaps
  // are retained. Recover only a bounded recent tail; never backfill or write DB.
  const seconds=interval==='1d'?86400:interval==='1h'?3600:interval==='1m'?60:300;
  const rawSince=new Date(Date.now()-Math.min(7200,(take+1)*seconds)*1000);
  const recent=await rows<DiscoverySwapRecord>(db,`SELECT * FROM "DiscoveredSwap" WHERE "marketId"=$1 AND timestamp>=$2 ORDER BY timestamp DESC,"blockNumber" DESC,"logIndex" DESC LIMIT 2000`,[id,rawSince]);
  const [decimals]=recent.length?await rows<{base:number|null;quote:number|null}>(db,`SELECT a.decimals base,b.decimals quote FROM "DiscoveredMarket" m JOIN "DiscoveredAsset" a ON a.id=m."baseAssetId" JOIN "DiscoveredAsset" b ON b.id=m."quoteAssetId" WHERE m.id=$1`,[id]):[];
  const derived=decimals?.base!=null&&decimals?.quote!=null?aggregateDiscoveryCandles(recent.reverse(),interval,s=>{
    const base=humanAmount(BigInt(s.baseAmount),decimals.base)!;
    return {base,quote:humanAmount(BigInt(s.quoteAmount),decimals.quote)!,usd:mulPrice(base,s.priceUsd)};
  }):[];
  const merged=new Map(items.map(c=>[c.openTime.getTime(),c]));
  for(const candle of derived) {
    const previous=merged.get(candle.openTime.getTime());
    // Replace only buckets fully inside the retained, untruncated raw time range.
    // Never add volumes: stored and raw data may overlap.
    if(!previous||(recent.length<2000 && candle.openTime.getTime()>=rawSince.getTime()))merged.set(candle.openTime.getTime(),candle);
  }
  return {interval,history:'partial-indexed',candles:[...merged.values()].sort((a,b)=>a.openTime.getTime()-b.openTime.getTime()).slice(-take).map(serializeCandle)};
}
export async function detail(db:PoolClient,id:string) {
  const [market]=await rows<DiscoveryMarketRecord>(db,'SELECT * FROM "DiscoveredMarket" WHERE id=$1',[id]);
  if(!market)return null;
  const related=await rows<DiscoveryMarketRecord>(db,`SELECT * FROM "DiscoveredMarket" WHERE "chainId"=4663 AND id<>$1 AND "baseAssetId"=$2 AND "quoteAssetId"=$3
    ORDER BY "liquidityUsd" DESC NULLS LAST,"lastSwapAt" DESC NULLS LAST,id LIMIT 20`,[id,market.baseAssetId,market.quoteAssetId]);
  // Swaps first: hydrate ends with the window-metrics read, after which the transaction may be aborted.
  const trades=await swaps(db,id,null,25);
  if(!trades)return null;
  const views=await hydrate(db,[market,...related],new Date(),{windows:true});
  return {market:views[0],relatedMarkets:views.slice(1),swaps:trades.swaps,nextSwapCursor:trades.nextCursor,analyticsOnly:true,chainLabel:'Robinhood Chain Mainnet · 4663'};
}
export async function asset(db:PoolClient,address:string) {
  const id=`4663:${address.toLowerCase()}`;
  const [asset]=await rows<DiscoveryAssetRecord>(db,'SELECT * FROM "DiscoveredAsset" WHERE id=$1',[id]);
  if(!asset)return null;
  const [{count}]=await rows<{count:number}>(db,'SELECT count(*)::int FROM "DiscoveredMarket" WHERE "chainId"=4663 AND ("baseAssetId"=$1 OR "quoteAssetId"=$1)',[id]);
  const markets=await rows<DiscoveryMarketRecord>(db,'SELECT * FROM "DiscoveredMarket" WHERE "chainId"=4663 AND ("baseAssetId"=$1 OR "quoteAssetId"=$1) ORDER BY "createdAt" DESC,id LIMIT 50',[id]);
  return {asset,marketCount:count,markets:await hydrate(db,markets),truncated:count>markets.length};
}
export async function list(db:PoolClient,sp:URLSearchParams) {
  // Chain isolation: Discovery is chain 4663 only. A request for any other chain, or a malformed chainId, is refused
  // before any SQL; it is never answered with 4663 rows.
  const params=parseMarketsQuery(sp);
  if(sp.get('q')||sp.get('search')) {const found=await search(db,sp.get('q')??sp.get('search')??'');return {...found,count:found.markets.length,nextCursor:null};}
  // `sort=new` is only the ordering below (newest first); the seven-day filter is the explicit `new=1`.
  const {venue,cursor,limit}=params,recent=wantsNewMarketsFilter(sp);
  const markets=await rows<DiscoveryMarketRecord>(db,`SELECT * FROM "DiscoveredMarket" WHERE "chainId"=4663
    AND ($1::text IS NULL OR "venueId"=$1) AND ($2::text IS NULL OR ("createdBlock","createdAt",id)<(SELECT "createdBlock","createdAt",id FROM "DiscoveredMarket" WHERE id=$2))
    AND (NOT $3::boolean OR "createdAt">=now()-interval '7 days')
    AND ($4::text IS NULL OR "baseAssetId"=$4) AND ($5::text IS NULL OR "quoteAssetId"=$5)
    ORDER BY "createdBlock" DESC,"createdAt" DESC,id DESC LIMIT $6`,[venue,cursor,recent,params.base?`4663:${params.base}`:null,params.quote?`4663:${params.quote}`:null,limit+1]);
  return {markets:await hydrate(db,markets.slice(0,limit),new Date(),{windows:true}),nextCursor:markets.length>limit?markets[limit-1].id:null,count:Math.min(markets.length,limit)};
}
export async function status(db:PoolClient) {
  const checkpoints=await rows<{venueId:string;startBlock:string;lastBlock:string;safeBlock:string;updatedAt:Date}>(db,'SELECT "venueId","startBlock","lastBlock","safeBlock","updatedAt" FROM "DiscoveryIndexerState" WHERE "chainId"=4663');
  const target=Number(checkpoints.find(c=>c.venueId==='catalog-target')?.lastBlock??0);
  const coverage=(venue:string,start:number)=>{
    const shards=checkpoints.filter(c=>c.venueId.startsWith(venue+'-history-s'));
    const covered=shards.reduce((n,c)=>n+Math.max(0,Number(c.lastBlock)-Number(c.startBlock)+1),0);
    // No target or no shard rows means coverage is UNKNOWN (null), not 0%: a restored/partial checkpoint table must not read as "0% history".
    if(!(target>0)||!shards.length||!(target-start+1>0))return {complete:false,percent:null as number|null,status:'unavailable' as const};
    const complete=covered>=target-start+1;
    return {complete,percent:Math.min(100,covered/(target-start+1)*100),status:complete?'complete' as const:'partial' as const};
  };
  const v4=coverage('uniswap-v4',9070),v2=coverage('uniswap-v2',8928);
  return {chainId,markets:null,assets:null,swaps:null,marketsByVenue:{},countsUnavailable:true,
    earliestCreatedBlock:null,latestCreatedBlock:null,history:{targetEnd:target>0?String(target):null,
      v4Last:checkpoints.find(c=>c.venueId==='uniswap-v4-history-s0')?.lastBlock??null,
      v2Last:checkpoints.find(c=>c.venueId==='uniswap-v2-history-s3')?.lastBlock??null,
      v4Complete:v4.complete,v2Complete:v2.complete,v4CoveragePercent:v4.percent,v4CoverageStatus:v4.status,v2CoverageStatus:v2.status},
    checkpoints,freshness:freshnessFromCheckpoints(checkpoints.map(c=>({venueId:c.venueId,lastBlock:c.lastBlock,safeBlock:c.safeBlock,updatedAt:c.updatedAt}))),readOnly:true,
    ...discoveryFreshnessLabels(),contractDiscovery:await readContractCoverage(db),lastSwapBlock:await readLastSwapBlock(db)};
}
export async function contract(db:PoolClient,address:string) {
  return readDiscoveredContract(db, address);
}
export async function marketEvidence(db:PoolClient,id:string) {
  return readIndexedMarket(db, id);
}
