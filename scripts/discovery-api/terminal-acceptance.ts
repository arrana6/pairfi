import assert from 'node:assert/strict';
import { pool, rows } from './db';
import { home, search, detail, candles } from './queries';
const db=await pool.connect();
const evidence:unknown[]=[];
const timed=async<T>(name:string,fn:()=>Promise<T>)=>{const t=performance.now();console.log(JSON.stringify({start:name}));const value=await fn();const result={name,ms:Math.round(performance.now()-t)};evidence.push(result);console.log(JSON.stringify(result));return value;};
try {
  await db.query('BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ');
  for(const board of ['all','trending','new','volume','liquidity']) {
    const keys=new Set<string>();
    for(const offset of [0,25]) {
      const page=await timed(`${board}:${offset}`,()=>home(db,{board,offset,limit:25}));
      assert.equal(page.markets.length,25);
      for(const m of page.markets)if(m&&'base' in m){const key=[m.chainId,m.base.address.toLowerCase(),m.quote.address.toLowerCase()].join(':');assert(!keys.has(key),`duplicate pair ${key}`);keys.add(key);}
    }
  }
  await db.query('COMMIT');
  for(const venue of ['uniswap-v4','uniswap-v2']) {
    // Select actual retained, priced activity rather than trusting lifetime counts.
    const samples=await rows<{id:string}>(db,`SELECT m.id FROM "DiscoveredMarket" m WHERE m."venueId"=$1 AND m."chainId"=4663 AND m."priceQuote" IS NOT NULL AND m."lastSwapAt" IS NOT NULL AND EXISTS(SELECT 1 FROM "DiscoveredSwap" s WHERE s."marketId"=m.id LIMIT 1) ORDER BY m."lastSwapAt" DESC LIMIT 2`,[venue]);
    for(const sample of samples) {
      const d=await timed(venue+':detail',()=>detail(db,sample.id));assert(d);assert.equal(d.market.liquidity,null);
      const resolutions=[];
      for(const interval of ['5m','1h','1d']){const c=await timed(venue+':'+interval,()=>candles(db,sample.id,interval,400));assert(c);resolutions.push({interval,count:c.candles.length});assert(c.candles.length<=400);}
      evidence.push({market:d.market.marketKey,pair:d.market.pair,price:d.market.priceQuote,poolManager:d.market.poolManager,swaps:d.swaps.length,resolutions});
    }
    assert.equal(samples.length,2);
  }
  for(const q of ['HYPERCAT','HYPERCAT/USDG']){const result=await timed('search:'+q,()=>search(db,q));evidence.push({q,pools:result.markets.length,assets:result.assets.length});}
  console.log(JSON.stringify({pass:true,peakMiB:process.resourceUsage().maxRSS/1024,evidence}));
} catch(error) {console.log(JSON.stringify({pass:false,error:error instanceof Error?error.message:String(error),evidence}));process.exitCode=1;} finally {db.release();await pool.end();}
