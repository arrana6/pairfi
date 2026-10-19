import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { listPublicNativeMarkets } from "@/lib/home/native-public";
import { GET } from "@/app/api/home/markets/route";
import { GET as graph } from "@/app/api/discovery/graph/[address]/route";
import { GET as legacyPassport } from "@/app/api/discovery/passport/[address]/route";
import { GET as passport } from "@/app/api/discovery/markets/[chainId]/[venueId]/[poolId]/passport/route";
import { proxy } from "@/proxy";
import { creatorA, calls, setRegistry } from "./native-db";

export async function validateBackend() {
  const first = await listPublicNativeMarkets({ type: "RWA", creator: creatorA, limit: 25 });
  assert.equal(first.count,40); assert.equal(first.markets.length,25); assert.equal(first.nextOffset,25);
  assert.equal(first.markets[0].base.symbol,"TOKEN580"); assert.equal(first.markets.at(-1)?.base.symbol,"TOKEN604");
  const next = await listPublicNativeMarkets({type:"RWA",creator:creatorA,offset:25});
  assert.equal(next.markets.length,15); assert.equal(next.nextOffset,null); assert.equal(next.count,40);
  assert.equal(next.markets[0].base.symbol,"TOKEN605"); assert.equal(next.markets.at(-1)?.base.symbol,"TOKEN619");
  assert.ok(first.markets.some(m=>m.status==="GRADUATED") && first.markets.some(m=>m.status==="ACTIVE_CURVE"));
  assert.equal((await listPublicNativeMarkets()).count,630);
  assert.equal((await listPublicNativeMarkets({type:"RWA"})).count,50);
  assert.equal((await listPublicNativeMarkets({creator:creatorA})).count,40);
  assert.equal((await listPublicNativeMarkets({type:"STABLECOIN",creator:creatorA})).count,0);
  assert.equal((await listPublicNativeMarkets({type:"RWA",creator:creatorA,offset:100})).count,40);
  for (const call of calls.filter(c=>c.method==="findMany")) assert.deepEqual(call.args.orderBy,[{createdAt:"desc"},{pairId:"asc"}]);
  const valid = await GET(new NextRequest(`http://localhost/api/home/markets?type=%20rwa%20&creator=${creatorA.toUpperCase().replace("0X","0x")}`));
  assert.equal(valid.status,200); const body = await valid.json(); assert.equal(body.filters.creator,creatorA);assert.equal(body.filters.type,"RWA");
  for (const query of ["type=nope","creator=bad","offset=-1","limit=51","limit=1.2","type=RWA&type=RWA","creator=&creator=","q=foo","category=RWA","limit=","offset=1&offset=2"]) {
    const before=calls.length;const res=await GET(new NextRequest(`http://localhost/api/home/markets?${query}`));assert.equal(res.status,400,query);assert.equal(calls.length,before,"Invalid input queried storage");
  }
  for (const get of [graph,legacyPassport,passport]) { const response=await get();assert.equal(response.status,503);assert.equal((await response.json()).code,"CAPABILITY_UNAVAILABLE"); }
  for (const path of ["/assets/0xabc/graph","/discovery/assets/0xabc/graph","/discovery/markets/4663/v4/0x123/passport"]) {
    const res=await proxy(new NextRequest(`http://localhost${path}`));assert.equal(res.status,503);assert.equal(res.headers.get("x-robots-tag"),"noindex");assert.match(await res.text(),/unavailable/);
  }
  const absent=await proxy(new NextRequest("http://localhost/narratives/unknown-theme"));assert.equal(absent.status,404);assert.match(await absent.text(),/Narrative not found/);
  const fresh=await proxy(new NextRequest("http://localhost/narratives/registered-new"));assert.equal(fresh.status,200);assert.equal(fresh.headers.get("x-middleware-request-x-pairfi-narrative-name"),"Registered%20New");
  setRegistry("outage");
  assert.equal((await proxy(new NextRequest("http://localhost/narratives/unknown-theme"))).status,503);
  for (const slug of ["ai","memes","politics","technology","inflation","gold","crypto","rwas","sports"]) assert.equal((await proxy(new NextRequest(`http://localhost/narratives/${slug}`))).status,200);
  const alias=await proxy(new NextRequest("http://localhost/narratives/macro"));assert.equal(alias.status,308);assert.equal(alias.headers.get("location"),"http://localhost/narratives/inflation");
  setRegistry("healthy");
  assert.equal((await proxy(new NextRequest("http://localhost/pairs/absent"))).status,404);
  assert.equal((await proxy(new NextRequest("http://localhost/pairs/unresolved"))).status,503);
  return { totalRecords:640, visibleRecords:630, matchingRecords:40, firstPage:25, secondPage:15, documents:[200,308,404,503], invalidQueries:11 };
}
export { proxy, setRegistry };
