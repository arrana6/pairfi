/** All IO is fixture data or loopback. No wallets, databases, RPCs or remote services. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, writeFile, readFile, mkdir } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
const require=createRequire(import.meta.url);
const {build}=createRequire(require.resolve("tsx"))("esbuild");
const dir=await mkdtemp(join(tmpdir(),"pairfi-public-ux-"));
const root=process.cwd();
const evidence=resolve("docs/market-terminal/evidence/public-data-ux");
await mkdir(evidence,{recursive:true});
for(const key of ["PAIRFI_NATIVE_API_URL","PAIRFI_NATIVE_API_TOKEN","DATABASE_URL","PAIRFI_NATIVE_DATABASE_URL","DISCOVERY_DATABASE_URL","VERCEL"])delete process.env[key];
process.env.NEXT_PUBLIC_CHAIN_ID="46630";process.env.PAIRFI_DATA_MODE="demo";
// Any accidental backend fetch is a test failure, including loopback (the handlers are called directly).
globalThis.fetch=async()=>{throw new Error("Fixture forbids backend network IO");};
const mocks={
 "@/lib/db":`export {prisma} from ${JSON.stringify(resolve("scripts/public-data-fixtures/native-db.ts"))};`,
 "@/lib/indexer/live-factory":`export async function indexerFollowsLiveFactory(){return true;}`,
 "@/lib/analytics/relative":`export async function relativePerformance(){return {insufficientData:true,tokenReturn:null};}`,
 "@/lib/data/service":`export async function serviceNarratives(){return {narratives:[],meta:{sources:["indexer"],warnings:[]}};} export async function serviceGetMarket(id){if(id==="absent")return null;throw new Error("Fixture outage");}`,
 "@/lib/api/serialize":`export const json=(body,init)=>Response.json(body,init);export const error=(message,status=400,details,code)=>Response.json({error:message,details,code},{status});`,
};
const mockPlugin={name:"offline-boundaries",setup(b){b.onResolve({filter:/^@\//},args=>mocks[args.path]?{path:args.path,namespace:"fixture"}:null);b.onLoad({filter:/.*/,namespace:"fixture"},args=>({contents:mocks[args.path],loader:"ts",resolveDir:root}));}};
await build({entryPoints:[resolve("scripts/public-data-fixtures/backend.ts"),resolve("scripts/public-data-fixtures/state.ts")],outdir:dir,bundle:true,platform:"node",format:"cjs",packages:"external",plugins:[mockPlugin],logLevel:"silent"});
// Generated fixtures use the existing repository dependency installation.
process.env.NODE_PATH=resolve("node_modules");require("node:module").Module._initPaths();
const backend=require(join(dir,"backend.js"));const state=require(join(dir,"state.js"));
console.log("Running backend and state fixtures");
const result={backend:await backend.validateBackend(),states:await state.validateState(),browser:[],observations:[],remoteContact:"NONE"};
const runtime=process.env.PAIRFI_TEST_NODE_MODULES??join(homedir(),".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules");
const {chromium}=require(join(runtime,"playwright"));
const nav=resolve("scripts/public-data-fixtures/navigation.tsx");
console.log("Building browser fixtures");
const browserPlugin={name:"fixture-shell",setup(b){b.onResolve({filter:/^next\/(link|navigation)$/},()=>({path:nav}));
 const stubs={"@/components/agents/live/dyor-panel":"DyorAgentPanel","@/components/terminal/market-experience":"MarketExperience","@/components/terminal/market-watch-panel":"MarketWatchPanel","@/components/agents/live/pair-scout-panel":"SuggestionCard"};
 b.onResolve({filter:/^@\//},a=>stubs[a.path]?{path:a.path,namespace:"shell"}:null);b.onLoad({filter:/.*/,namespace:"shell"},a=>({contents:`export const ${stubs[a.path]}=()=>null;`,loader:"js"}));}};
await build({entryPoints:[resolve("scripts/public-data-fixtures/browser.tsx")],outfile:join(dir,"browser.js"),bundle:true,platform:"browser",format:"iife",plugins:[browserPlugin],define:{"process.env":"{}","process.env.NODE_ENV":"\"development\"","process.env.NEXT_PUBLIC_CHAIN_ID":"\"46630\""},logLevel:"silent"});
// Compile the real Tailwind styles for responsive checks without Next's remote font fetch.
const postcss=createRequire(require.resolve("next/package.json"))("postcss");
const tailwind=require("@tailwindcss/postcss");
const css=await postcss([tailwind()]).process(await readFile("app/globals.css","utf8"),{from:resolve("app/globals.css")});await writeFile(join(dir,"styles.css"),css.css);
console.log("Browser fixture bundle ready");
const server=createServer(async(req,res)=>{
 if(req.url.startsWith("/document/")){const {NextRequest}=require("next/server");const url=`http://127.0.0.1:${server.address().port}${req.url.slice(9)}`;const response=await backend.proxy(new NextRequest(url));res.writeHead(response.status,Object.fromEntries(response.headers));return res.end(await response.text());}
 if(req.url==="/browser.js"||req.url==="/styles.css"){res.setHeader("Content-Type",req.url.endsWith("css")?"text/css":"text/javascript");return res.end(await readFile(join(dir,req.url.slice(1))));}
 res.setHeader("Content-Type","text/html");res.end('<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body style="font-family:system-ui"><div id="root"></div><script src="/browser.js"></script></body></html>');
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));const origin=`http://127.0.0.1:${server.address().port}`;
let browser;
try{
 browser=await chromium.launch({headless:true,channel:"chrome"});
 const context=await browser.newContext({viewport:{width:1280,height:900}});const blocked=[];
 await context.route("**/*",route=>{const url=new URL(route.request().url());if(url.origin!==origin){blocked.push(url.origin);return route.abort();}return route.continue();});
 console.log("Running Chromium UI fixtures");
 const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));await page.goto(origin);await page.waitForFunction(()=>window.reset);
 const meta=()=>({available:true,coverage:"complete",source:"Fixture Native 46630",asOf:new Date().toISOString(),scope:"fixture scope"});
 const address=`0x${"a".repeat(40)}`;
 const market=(id="A")=>({pairId:id,base:{address,symbol:`TOKEN${id}`,name:`Token ${id}`,logoUrl:null},quote:{address:`0x${"b".repeat(40)}`,symbol:"USD",name:"USD",type:"STABLECOIN",priceUsd:"1"},status:"ACTIVE_CURVE",priceUsd:"1",volume24hUsd:"0",liquidityUsd:"2",marketCapUsd:"3",change24h:0,relative24h:0,quoteChange24h:0,health:80,creator:address,tradeCount:0,holderCount:0,createdAt:new Date().toISOString(),narratives:[],progress:0,graduationProgress:0});
 const list=(items=[])=>({markets:items,count:items.length,publicData:meta()});
 async function load(path,responses={}){await page.evaluate(({path,responses})=>{window.reset();window.responses=responses;window.navigate(path);},{path,responses});}
 async function textHas(text){await page.getByText(text,{exact:false}).first().waitFor({timeout:5000});}
 async function noText(pattern){assert.doesNotMatch(await page.locator("main").innerText(),pattern);}
 for(const [path,message,forbidden] of [["/pairs","Pairs are temporarily unavailable",/No markets match|Launch the first/],["/compare?a=A&b=B","Pair A data is temporarily unavailable",/Select pair A/],["/narratives","Narrative data is temporarily unavailable",/0 markets|Vol \$0|No markets tagged/],["/analytics","Analytics data is temporarily unavailable",/No markets yet|No quote assets registered|needs 24h/],["/leaderboard","Leaderboard is temporarily unavailable",/No trades indexed/],["/chart","Chart data is temporarily unavailable",/No chart history|FDV history/],["/holders","Holder data is temporarily unavailable",/No holders indexed/]]){
  await load(path);await textHas(message);await noText(forbidden);result.browser.push(`${path}: outage differs from empty`); result.observations.push(await page.evaluate(()=>({path:location.pathname+location.search,requests:window.requests,states:[...document.querySelectorAll("[data-query-state]")].map(e=>e.getAttribute("data-query-state")),copy:document.querySelector("main").innerText})));
 }
 await load("/pairs",{"/api/markets":{body:list()},"/api/assets":{body:{assets:[],publicData:meta()}},"/api/narratives":{body:{narratives:[],publicData:meta()}}});await textHas("No markets match these filters");
 await page.evaluate(({body})=>{window.responses["/api/markets"]={body};window.refresh();},{body:list([market()])});await textHas("TOKENA");
 await page.evaluate(()=>{window.responses["/api/markets"]={status:503,body:{}};window.refresh();});await textHas("refresh unavailable");await textHas("TOKENA");
 await page.evaluate(({body})=>{window.responses["/api/markets"]={body};},{body:list([market("C")])});await page.getByRole("button",{name:"Retry",exact:true}).first().click();await textHas("TOKENC");await noText(/refresh unavailable/);result.browser.push("pairs: empty → data → stale → explicit retry → recovered");
 await load("/compare?a=A&b=B",{"/api/markets/A":{body:{market:market(),publicData:meta()}},"/api/markets/B":{status:503,body:{}},"/api/markets?":{body:list([market()])}});await textHas("TOKENA");await textHas("Pair B data is temporarily unavailable");await noText(/Select pair B/);result.browser.push("compare: independent selected slots and suppressed difference");
 await load("/holders",{"/api/pairs/A/holders":{body:{holders:[],available:false,publicData:meta()}}});await textHas("Holder data is temporarily unavailable");
 await page.evaluate(({publicData})=>{window.responses["/api/pairs/A/holders"]={body:{holders:[],totalSupply:"0",available:true,publicData}};},{publicData:meta()});await page.getByRole("button",{name:"Retry",exact:true}).click();await textHas("No holders indexed yet");result.browser.push("holders: HTTP 200 unavailable is not empty, retry recovers");
 const candle={t:new Date().toISOString(),o:"1",h:"1",l:"1",c:"1",cUsd:"1",v:"0",mcap:"1",n:1};
 await load("/chart",{"/api/pairs/A/chart":{body:{candles:[candle],tradeCandles:[],history:"partial",publicData:meta()}}});await page.getByRole("button",{name:"Line chart",exact:true}).click();await textHas("One observation is available");result.browser.push("chart: one point and partial history preserved");
 await load(`/markets?type=RWA&creator=${address}&offset=25&limit=10`,{"/api/home/markets":{body:{markets:[],count:40,nextOffset:null,nativeError:null,publicData:meta()}}});await textHas("No markets on this page");await page.getByLabel("Category",{exact:true}).selectOption("ETF");await page.waitForFunction(()=>window.requests.some(p=>p.includes("type=ETF")&&p.includes("offset=0")&&p.includes("creator=")));assert.match(page.url(),/creator=/);assert.doesNotMatch(page.url(),/offset=25/);result.browser.push("markets: URL selections, AND transport and pagination reset");
 await load("/markets?type=UNKNOWN");await textHas("Unknown category filter");assert.equal(await page.evaluate(()=>window.requests.filter(p=>p.startsWith("/api/home/markets")).length),0);result.browser.push("markets: invalid filters issue zero data requests");
 await load("/disabled");await textHas("Pair Graph and Pair Passport are unavailable");assert.equal(await page.locator('a[href*="/graph"],a[href*="/passport"]').count(),0);assert.equal(await page.evaluate(()=>window.requests.filter(p=>p.includes("/graph")||p.includes("/passport")).length),0);result.browser.push("disabled consumers: zero graph/passport requests and links");
 for(const width of [375,1280]){await page.setViewportSize({width,height:900});for(const path of ["/markets","/pairs","/compare?a=A&b=B","/narratives","/analytics","/leaderboard","/chart","/holders"]){await load(path);await page.locator('[data-query-state="UPSTREAM_UNAVAILABLE"]').first().waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${path}: overflow at ${width}`);} }
 result.browser.push("375px / 1280px: outage controls have no page overflow");
 await load("/compare",{"/api/markets?":{body:list()}});await textHas("Select pair A.");assert.equal(await page.evaluate(()=>window.requests.some(p=>/^\/api\/markets\/[^?]+/.test(p))),false);result.browser.push("compare: unselected slots make zero detail requests");
 const board={topTraders:[],highestVolume:[],bestRoi:[],topCreators:[{wallet:address,markets:1,volumeUsd:0,liquidityUsd:0,holders:0}],topRelative:[],methodology:{roi:"Fixture eligibility",relative:"24h"},publicData:meta()};
 await load("/leaderboard",{"/api/leaderboard":{body:board}});await page.getByRole("tab",{name:"Top creators",exact:true}).click();await textHas("Creator markets");assert.equal(await page.locator("a a").count(),0);assert.equal(await page.getByRole("link",{name:"Creator markets",exact:true}).getAttribute("href"),`/markets?creator=${address}`);
 await page.evaluate(()=>{window.responses["/api/leaderboard"]={status:503,body:{}};window.refresh();});await textHas("refresh unavailable");assert.equal(await page.getByRole("tab",{name:"Top creators",exact:true}).getAttribute("aria-selected"),"true");result.browser.push("leaderboard: separate creator/explorer anchors and retained tab after failed refresh");
 // Slow old filter responses cannot overwrite the newly selected query.
 await load("/markets?type=RWA",{"/api/home/markets?type=RWA":{body:{markets:[],count:0,nextOffset:null,publicData:meta()}},"/api/home/markets?type=ETF":{status:503,body:{}}});
 await page.evaluate(()=>{window.delays["/api/home/markets?type=RWA"]=300;window.refresh();});await page.getByLabel("Category",{exact:true}).selectOption("ETF");await textHas("PairFi markets are temporarily unavailable");await page.waitForTimeout(400);await noText(/No PairFi markets match/);assert.match(page.url(),/type=ETF/);result.browser.push("markets: obsolete filter response cannot replace current outage");
 // The real request deadline leaves loading even when fetch never settles in time.
 await page.clock.install();await page.evaluate(()=>{window.reset();window.delays["/api/pairs/A/chart"]=20000;window.responses["/api/pairs/A/chart"]={body:{candles:[],tradeCandles:[],publicData:{coverage:"complete"}}};window.navigate("/chart");});await page.locator('[data-query-state="LOADING"]').waitFor();await page.clock.fastForward(10001);await textHas("Chart data is temporarily unavailable");await noText(/No chart history/);result.browser.push("chart: 10-second deadline exits loading without false history");

 const doc=await context.newPage();for(const [path,status]of[["/narratives/unknown-theme",404],["/assets/0xabc/graph",503]]){const res=await doc.goto(`${origin}/document${path}`);assert.equal(res.status(),status);assert.equal(await doc.locator('meta[name="robots"]').getAttribute("content"),"noindex");}
 backend.setRegistry("outage");assert.equal((await doc.goto(`${origin}/document/narratives/unknown-theme`)).status(),503);result.browser.push("HTTP document fixtures: healthy unknown 404; registry outage 503; disabled graph 503; noindex");
 await page.setViewportSize({width:375,height:900});await page.screenshot({path:join(evidence,"outage-mobile.png"),fullPage:true});
 assert.deepEqual(errors,[],"Browser exceptions");assert.deepEqual(blocked,[],"Unexpected external resource requests");
 await context.close();
 await writeFile(join(evidence,"results.json"),JSON.stringify(result,null,2)+"\n");console.log(JSON.stringify(result,null,2));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
