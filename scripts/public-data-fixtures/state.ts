/* eslint-disable @typescript-eslint/no-explicit-any -- Fixtures intentionally exercise untrusted and malformed IO boundaries. */
import { emptyChartMessage } from "@/lib/chart/public-state";
import { narrativeIndex } from "@/lib/public-data/narrative-index";
import assert from "node:assert/strict";
import { classifyRead, readFacts, PublicReadError, FRESH_MS, MAX_SNAPSHOT_MS } from "@/lib/public-data/query-state";
import { publicJson } from "@/lib/public-data/transport";
import { parseNativeFilters, changeNativeFilter, nativeFilterQuery } from "@/lib/home/filters";
export async function validateState() {
  assert.equal(narrativeIndex([]),null);
  assert.equal(narrativeIndex([{change24h:12,liquidityUsd:"0"}]),null);
  assert.equal(narrativeIndex([{change24h:null,liquidityUsd:"10"}]),null);
  assert.equal(narrativeIndex([{change24h:0,liquidityUsd:"10"}]),0);
  assert.equal(narrativeIndex([{change24h:10,liquidityUsd:"10"},{change24h:20,liquidityUsd:"30"}]),17.5);
  assert.match(emptyChartMessage({metric:"mcap",observations:2,points:0,tradeCandles:0,candles:false,stale:false}),/FDV inputs are unavailable/);
  assert.match(emptyChartMessage({metric:"price",observations:1,points:1,tradeCandles:0,candles:true,stale:false}),/One observation/);
  assert.match(emptyChartMessage({metric:"price",observations:2,points:0,tradeCandles:0,candles:false,stale:false}),/denomination is unavailable/);
  const now=Date.parse("2026-10-18T12:00:00Z");
  const meta={source:"fixture",asOf:new Date(now).toISOString(),scope:"same-key",coverage:"complete"};
  const data={markets:[{pairId:"A",base:{symbol:"A"},quote:{symbol:"USD"},priceUsd:"1",volume24hUsd:"0",liquidityUsd:"1",change24h:0}],publicData:meta};
  const facts=readFacts("markets",data);
  const base={data,facts,receivedAt:now,now,fetching:false,identity:"/api/markets/A"};
  assert.equal(classifyRead({...base,data:undefined,facts:undefined,fetching:true}).state,"LOADING");
  assert.equal(classifyRead(base).state,"SUCCESS_DATA");
  for (const status of [429,500,502,503,504]) {
    const error=new PublicReadError(status);assert.equal(classifyRead({...base,error}).state,"STALE");assert.equal(classifyRead({...base,data:undefined,facts:undefined,error}).state,"UPSTREAM_UNAVAILABLE");
  }
  assert.equal(classifyRead({...base,error:new PublicReadError(404)}).state,"STALE");
  assert.equal(classifyRead({...base,error:new PublicReadError(404,"ENTITY_NOT_FOUND",0,"/api/markets/B")}).state,"STALE");
  assert.equal(classifyRead({...base,error:new PublicReadError(404,"ENTITY_NOT_FOUND",0,base.identity)}).state,"NOT_FOUND");
  assert.equal(classifyRead({...base,now:now+FRESH_MS}).state,"SUCCESS_DATA");
  assert.equal(classifyRead({...base,now:now+FRESH_MS+1}).state,"STALE");
  assert.equal(classifyRead({...base,now:now+MAX_SNAPSHOT_MS}).state,"STALE");
  assert.equal(classifyRead({...base,now:now+MAX_SNAPSHOT_MS+1}).state,"UPSTREAM_UNAVAILABLE");
  const empty={markets:[],publicData:meta};const emptyFacts=readFacts("markets",empty);
  assert.equal(classifyRead({...base,data:empty,facts:emptyFacts}).state,"SUCCESS_EMPTY");
  assert.equal(classifyRead({...base,data:empty,facts:emptyFacts,error:new Error()}).state,"STALE");
  const partial={...data,publicData:{...meta,coverage:"partial",issues:["History missing"]}};
  assert.equal(classifyRead({...base,data:partial,facts:readFacts("markets",partial)}).state,"PARTIAL");
  assert.deepEqual(classifyRead({...base,data:partial,facts:readFacts("markets",partial),error:new Error()}).issues,["History missing","Coverage is incomplete or unknown."]);
  assert.equal(classifyRead({...base,data:{...data,publicData:{...meta,asOf:null}},facts:readFacts("markets",{...data,publicData:{...meta,asOf:null}})}).state,"PARTIAL");
  assert.equal(classifyRead({...base,error:new PublicReadError(503,"CAPABILITY_UNAVAILABLE")}).data,undefined);
  for (const value of [null,{}, {markets:"wrong"},{markets:[],nativeError:"outage"},{markets:[],available:false},{markets:[]}]) assert.throws(()=>readFacts("markets",value));
  assert.throws(()=>readFacts("holders",{available:false,holders:[]}));
  assert.equal(readFacts("holders",{available:true,holders:[],totalSupply:"0",publicData:meta}).empty,true);
  assert.equal(readFacts("chart",{candles:[{t:new Date(now).toISOString(),o:"1",h:"1",l:"1",c:"1",cUsd:"1",v:"0",mcap:"1"}],tradeCandles:[],history:"partial",publicData:meta}).meta.issues?.length,1);
  const address=`0x${"aB".repeat(20)}`;
  assert.equal(parseNativeFilters(new URLSearchParams(`type=%20rwa%20&creator=${address}`)).creator,address.toLowerCase());
  assert.equal(nativeFilterQuery(parseNativeFilters(new URLSearchParams("type=rwa"))),"type=RWA&offset=0&limit=25");
  const changed=new URL(changeNativeFilter(new URLSearchParams(`type=RWA&creator=${address}&offset=25&limit=10`),"type","ETF"),"http://localhost");
  assert.equal(changed.searchParams.get("offset"),null);assert.equal(changed.searchParams.get("creator"),address);assert.equal(changed.searchParams.get("limit"),"10");
  const calls:string[]=[];
  const fetcher=async (path:any)=>{calls.push(String(path));return new Response(JSON.stringify({error:"private provider detail",code:"OUTAGE"}),{status:429,headers:{"Retry-After":"2"}});};
  await assert.rejects(publicJson("/api/markets?type=RWA",undefined,fetcher),e=>e instanceof PublicReadError && e.status===429 && e.retryAt>Date.now());
  assert.equal(calls.length,1);
  await assert.rejects(publicJson("/timeout",undefined,()=>new Promise(()=>{}),5),e=>e instanceof PublicReadError && e.status===504);
  return { states:7, statuses:[429,500,502,503,504], boundaries:[60000,60001,300000,300001], retries:"explicit", deadline:"bounded" };
}
