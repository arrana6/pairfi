import { Prisma } from "@/lib/generated/prisma/client";
import type { PoolClient } from "pg";
import { rows, sqlRows } from "./db";
import { homeCatalogQuery, type CatalogPage, type NativeRankRow } from "@/lib/home/catalog-query";
import { clampHomeLimit, parseHomeBoard, parseHomeVenue } from "@/lib/home/ranking";
import { discoveryRow } from "@/lib/home/discovery-row";
import { rollingMetricsQuery, metricWindow, type RollingMetrics } from "@/lib/discovery/rolling-metrics";
import { marketView, serializeCandle, serializeSwap, searchDiscovery } from "@/lib/discovery/view";
import { percentChange } from "@/lib/home/change";
import { isUsdPegQuote } from "@/lib/discovery/pricing";
import { USDG_ADDRESS } from "@/lib/discovery/constants";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord, DiscoveryVenueRecord, DiscoverySwapRecord, DiscoveryCandleRecord } from "@/lib/discovery/types";

const chainId = 4663;
const bounded = (value: unknown, fallback = 25, max = 50) => Math.max(1, Math.min(max, Math.floor(Number(value) || fallback)));
export type HomeInput = {board?: string; venue?: string; offset?: number; limit?: number; nativeRows?: NativeRankRow[]};

async function hydrate(db: PoolClient, markets: DiscoveryMarketRecord[], now = new Date()) {
  if (!markets.length) return [];
  const ids = markets.map(m => m.id);
  const assets = await rows<DiscoveryAssetRecord>(db, 'SELECT * FROM "DiscoveredAsset" WHERE id = ANY($1::text[])', [[...new Set(markets.flatMap(m => [m.baseAssetId, m.quoteAssetId]))]]);
  const venues = await rows<DiscoveryVenueRecord>(db, 'SELECT * FROM "MarketVenue" WHERE id = ANY($1::text[])', [[...new Set(markets.map(m => m.venueRowId))]]);
  const metrics = await sqlRows<RollingMetrics>(db, rollingMetricsQuery(ids, now));
  const assetMap = new Map(assets.map(a => [a.id, a]));
  const venueMap = new Map(venues.map(v => [v.id, v]));
  const metricMap = new Map(metrics.map(m => [m.id, m]));
  // One index lookup per requested market; no all-catalog DISTINCT in Node.
  const anchors = await rows<{id:string; priceQuote:string|null}>(db, `SELECT m.id, a."priceQuote" FROM "DiscoveredMarket" m
    LEFT JOIN LATERAL (SELECT s."priceQuote" FROM "DiscoveredSwap" s WHERE s."marketId"=m.id AND s.timestamp <= $2 ORDER BY s.timestamp DESC LIMIT 1) a ON true
    WHERE m.id=ANY($1::text[])`, [ids, new Date(now.getTime()-86400000)]);
  const anchorMap = new Map(anchors.map(a => [a.id,a.priceQuote]));
  return markets.map(m => {
    const metric = metricMap.get(m.id);
    const quote = assetMap.get(m.quoteAssetId);
    return {...marketView(m, assetMap, venueMap, {
      volume24hQuote:metric?.quote, volume24hUsd:quote && isUsdPegQuote(quote.normalizedAddress) ? metric?.quote : null,
      trades24h:metric?.trades, buys24h:metric?.buys, sells24h:metric?.sells, metricsComplete:metric?.complete,
      metricsAsOf:metricWindow(now).end.toISOString(),
    }),change24hPct:percentChange(anchorMap.get(m.id)??null,m.priceQuote)};
  });
}

// The top K of a union is contained in the union of each partition's top K.
// Select IDs using existing indexes BEFORE shared ranking SQL; never hydrate K rows.
async function candidates(db:PoolClient, board:string, venue:string, k:number, now:Date):Promise<string[]|undefined> {
  const venueSql=venue==='uniswap-v4'||venue==='uniswap-v2'?Prisma.sql`AND m."venueId"=${venue}`:Prisma.empty;
  const select=async (where:Prisma.Sql,order:Prisma.Sql) => sqlRows<{id:string}>(db,Prisma.sql`SELECT m.id FROM "DiscoveredMarket" m WHERE m."chainId"=4663 ${venueSql} ${where} ORDER BY ${order} LIMIT ${k}`);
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
    const hot=await select(Prisma.sql`AND m."lastSwapAt">${hour} AND m."lastSwapAt"<=${now}`,Prisma.sql`m.id`);
    const warm=hot.length<k?await select(Prisma.sql`AND m."lastSwapAt">${day} AND m."lastSwapAt"<=${hour}`,Prisma.sql`m.id`):[];
    const cold=hot.length+warm.length<k?await select(Prisma.sql`AND (m."lastSwapAt" IS NULL OR m."lastSwapAt"<=${day} OR m."lastSwapAt">${now})`,Prisma.sql`m.id`):[];
    return [...hot,...warm,...cold].map(r=>r.id);
  }
  const active=await select(Prisma.sql`AND m."lastSwapAt" IS NOT NULL`,Prisma.sql`m."lastSwapAt" DESC,m."tradeCount" DESC,m."createdAt" DESC,m.id`);
  if(active.length>=k)return active.map(r=>r.id);
  const traded=await select(Prisma.sql`AND m."lastSwapAt" IS NULL AND m."tradeCount">0`,Prisma.sql`m."tradeCount" DESC,m."createdAt" DESC,m.id`);
  const empty=active.length+traded.length<k?await select(Prisma.sql`AND m."lastSwapAt" IS NULL AND m."tradeCount"=0`,Prisma.sql`m."createdAt" DESC,m.id`):[];
  return [...active,...traded,...empty].map(r=>r.id);
}

export async function home(db: PoolClient, input: HomeInput) {
  const board=parseHomeBoard(input.board), venue=parseHomeVenue(input.venue), limit=clampHomeLimit(input.limit);
  const offset=Math.max(0, Math.min(1000000, Math.floor(Number(input.offset)||0)));
  const nativeRows=(venue==='all'||venue==='pairfi') ? input.nativeRows??[] : [];
  const now=new Date();
  const discoveryIds=board!=='pairfi'&&venue!=='pairfi'?await candidates(db,board,venue,offset+limit+1,now):[];
  const [page]=await sqlRows<CatalogPage>(db,homeCatalogQuery({board,venue,limit:limit+1,offset,now,native:false,nativeRows,discoveryIds,skipDiscoveryCount:true,discovery:board!=='pairfi'&&venue!=='pairfi',chainId,usdQuote:USDG_ADDRESS}));
  const hasMore=page.entries.length>limit;
  page.entries=page.entries.slice(0,limit);
  const ids=page.entries.filter(e=>e.source==='discovery').map(e=>e.id);
  const markets=ids.length?await rows<DiscoveryMarketRecord>(db,'SELECT * FROM "DiscoveredMarket" WHERE id=ANY($1::text[])',[ids]):[];
  const views=await hydrate(db,markets,now);
  const byId=new Map(views.map(v=>[v.marketKey,discoveryRow(v,{change24hPct:v.change24hPct})]));
  const count=null;
  return {markets:page.entries.map(e=>e.source==='pairfi'?{id:`pairfi:${e.id}`,source:'pairfi'}:byId.get(e.id)),
    count,nextOffset:hasMore?offset+page.entries.length:null,
    pairFiCount:page.pairFiCount,discoveryCount:null,nativeError:null,discoveryError:null,board,venue};
}

export async function search(db: PoolClient, raw: string) {
  const q=raw.trim().slice(0,150), lower=q.toLowerCase();
  if(q.length<2)return {assets:[],markets:[]};
  const address=/^0x[a-f0-9]{40}$/.test(lower), pool=/^0x[a-f0-9]{64}$/.test(lower);
  // Exact identity paths use existing PK/address/pool indexes. Text fallback is
  // bounded in PostgreSQL; prefix plan is profiled against the existing indexes.
  let assets=pool?[]:await rows<DiscoveryAssetRecord>(db,address?
    'SELECT * FROM "DiscoveredAsset" WHERE id=$1 LIMIT 40':
    `SELECT * FROM "DiscoveredAsset" WHERE "chainId"=4663 AND (symbol=ANY($1::text[]) OR name=ANY($1::text[])) ORDER BY id LIMIT 40`,
    address?[`${chainId}:${lower}`]:[[q,q.toUpperCase(),q.toLowerCase(),q[0].toUpperCase()+q.slice(1).toLowerCase()]]);
  if(!assets.length&&!address&&!pool) {
    let prefixes=[''];
    for(const char of q.slice(0,2))prefixes=[...new Set(prefixes.flatMap(p=>[p+char.toUpperCase(),p+char.toLowerCase()]))];
    assets=await rows<DiscoveryAssetRecord>(db,`WITH prefixes AS (SELECT unnest($1::text[]) AS prefix), hits AS (
      SELECT a.* FROM prefixes p CROSS JOIN LATERAL (SELECT * FROM "DiscoveredAsset" WHERE "chainId"=4663 AND symbol>=p.prefix AND symbol<p.prefix||chr(65535) AND symbol ILIKE $2 ORDER BY symbol LIMIT 40) a
      UNION SELECT a.* FROM prefixes p CROSS JOIN LATERAL (SELECT * FROM "DiscoveredAsset" WHERE "chainId"=4663 AND name>=p.prefix AND name<p.prefix||chr(65535) AND name ILIKE $2 ORDER BY name LIMIT 40) a
    ) SELECT * FROM hits LIMIT 40`,[prefixes,q.replace(/[\\%_]/g,'\\$&')+'%']);
  }
  const ids=assets.map(a=>a.id);
  const match=Prisma.sql`("poolId"=${lower} OR "poolAddress"=${lower} OR "baseAssetId"=ANY(${ids}::text[]) OR "quoteAssetId"=ANY(${ids}::text[]))`;
  const active=await sqlRows<DiscoveryMarketRecord>(db,Prisma.sql`SELECT * FROM "DiscoveredMarket" WHERE "chainId"=4663 AND "lastSwapAt" IS NOT NULL AND ${match}
    ORDER BY "lastSwapAt" DESC,"createdBlock" DESC,id LIMIT 50`);
  const inactive=active.length<50?await sqlRows<DiscoveryMarketRecord>(db,Prisma.sql`SELECT * FROM "DiscoveredMarket" WHERE "chainId"=4663 AND "lastSwapAt" IS NULL AND ${match}
    ORDER BY "createdBlock" DESC,id LIMIT ${50-active.length}`):[];
  const markets=[...active,...inactive];
  const found=searchDiscovery({q,assets,markets});
  return {assets:found.assets.map(a=>({address:a.address,symbol:a.symbol,name:a.name,metadataStatus:a.metadataStatus})),markets:await hydrate(db,found.markets)};
}
export async function swaps(db: PoolClient,id:string,cursor:string|null,limit:number) {
  const take=bounded(limit);
  const items=await rows<DiscoverySwapRecord>(db,`SELECT * FROM "DiscoveredSwap" WHERE "marketId"=$1
    AND ($2::text IS NULL OR (timestamp,id)<(SELECT timestamp,id FROM "DiscoveredSwap" WHERE id=$2 AND "marketId"=$1))
    ORDER BY timestamp DESC,id DESC LIMIT $3`,[id,cursor,take+1]);
  return {swaps:items.slice(0,take).map(serializeSwap),nextCursor:items.length>take?items[take-1].id:null};
}
export async function candles(db:PoolClient,id:string,interval:string,limit:number) {
  const items=await rows<DiscoveryCandleRecord>(db,'SELECT * FROM "DiscoveredCandle" WHERE "marketId"=$1 AND interval=$2 ORDER BY "openTime" DESC LIMIT $3',[id,interval,bounded(limit,400,1000)]);
  return {interval,candles:items.reverse().map(serializeCandle)};
}
export async function detail(db:PoolClient,id:string) {
  const [market]=await rows<DiscoveryMarketRecord>(db,'SELECT * FROM "DiscoveredMarket" WHERE id=$1',[id]);
  if(!market)return null;
  const relatedActive=await rows<DiscoveryMarketRecord>(db,`SELECT * FROM "DiscoveredMarket" WHERE "chainId"=4663 AND id<>$1 AND "lastSwapAt" IS NOT NULL AND ("baseAssetId"=$2 OR "quoteAssetId"=$2)
    ORDER BY "lastSwapAt" DESC,"createdAt" DESC,id LIMIT 20`,[id,market.baseAssetId]);
  const relatedInactive=relatedActive.length<20?await rows<DiscoveryMarketRecord>(db,`SELECT * FROM "DiscoveredMarket" WHERE "chainId"=4663 AND id<>$1 AND "lastSwapAt" IS NULL AND ("baseAssetId"=$2 OR "quoteAssetId"=$2)
    ORDER BY "createdAt" DESC,id LIMIT $3`,[id,market.baseAssetId,20-relatedActive.length]):[];
  const related=[...relatedActive,...relatedInactive];
  const views=await hydrate(db,[market,...related]);
  const trades=await swaps(db,id,null,25);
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
  if(sp.get('q')||sp.get('search')) {const found=await search(db,sp.get('q')??sp.get('search')??'');return {...found,count:found.markets.length,nextCursor:null};}
  const venue=sp.get('venue'),cursor=sp.get('cursor'),limit=bounded(sp.get('limit'),50),recent=sp.get('new')==='1'||sp.get('sort')==='new';
  const markets=await rows<DiscoveryMarketRecord>(db,`SELECT * FROM "DiscoveredMarket" WHERE "chainId"=4663
    AND ($1::text IS NULL OR "venueId"=$1) AND ($2::text IS NULL OR ("createdBlock","createdAt",id)<(SELECT "createdBlock","createdAt",id FROM "DiscoveredMarket" WHERE id=$2))
    AND (NOT $3::boolean OR "createdAt">=now()-interval '7 days')
    AND ($4::text IS NULL OR "baseAssetId"=$4) AND ($5::text IS NULL OR "quoteAssetId"=$5)
    ORDER BY "createdBlock" DESC,"createdAt" DESC,id DESC LIMIT $6`,[venue,cursor,recent,sp.get('base')?`4663:${sp.get('base')!.toLowerCase()}`:null,sp.get('quote')?`4663:${sp.get('quote')!.toLowerCase()}`:null,limit+1]);
  return {markets:await hydrate(db,markets.slice(0,limit)),nextCursor:markets.length>limit?markets[limit-1].id:null,count:Math.min(markets.length,limit)};
}
export async function status(db:PoolClient) {
  const checkpoints=await rows<{venueId:string;startBlock:string;lastBlock:string;safeBlock:string;updatedAt:Date}>(db,'SELECT "venueId","startBlock","lastBlock","safeBlock","updatedAt" FROM "DiscoveryIndexerState" WHERE "chainId"=4663');
  const target=Number(checkpoints.find(c=>c.venueId==='catalog-target')?.lastBlock??0);
  const coverage=(venue:string,start:number)=>{
    const shards=checkpoints.filter(c=>c.venueId.startsWith(venue+'-history-s'));
    const covered=shards.reduce((n,c)=>n+Math.max(0,Number(c.lastBlock)-Number(c.startBlock)+1),0);
    return {complete:target>0&&covered>=target-start+1,percent:target?Math.min(100,covered/(target-start+1)*100):0};
  };
  return {chainId,markets:null,assets:null,swaps:null,marketsByVenue:{},countsUnavailable:true,
    earliestCreatedBlock:null,latestCreatedBlock:null,history:{targetEnd:String(target),
      v4Last:checkpoints.find(c=>c.venueId==='uniswap-v4-history-s0')?.lastBlock??null,
      v2Last:checkpoints.find(c=>c.venueId==='uniswap-v2-history-s3')?.lastBlock??null,
      v4Complete:coverage('uniswap-v4',9070).complete,v2Complete:coverage('uniswap-v2',8928).complete,v4CoveragePercent:coverage('uniswap-v4',9070).percent},
    checkpoints,readOnly:true,tradingEnabled:false};
}
