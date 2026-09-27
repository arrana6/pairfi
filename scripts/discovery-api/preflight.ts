import { pool } from './db';
import { home,search,detail,candles,status } from './queries';
console.log(JSON.stringify({phase:'idle',rssMiB:process.memoryUsage().rss/1048576}));
const client=await pool.connect();
let failed=false;
try {
 for(const [name,input] of Object.entries({all:{},v4:{venue:'uniswap-v4'},v2:{venue:'uniswap-v2'},trending:{board:'trending'},new:{board:'new'},volume:{board:'volume'},liquidity:{board:'liquidity'}})) {
  if(process.env.PAIRFI_PREFLIGHT_BOARD && process.env.PAIRFI_PREFLIGHT_BOARD!==name)continue;
  const start=performance.now();
  try {const result=await home(client,input);const ms=performance.now()-start;console.log(JSON.stringify({name,ms,rows:result.markets.length,count:result.count,rssMiB:process.memoryUsage().rss/1048576}));if(ms>5000||result.markets.some(m=>!m))failed=true;
   if(name==='v4'||name==='v2') {const m=result.markets.find(m=>m&&'href' in m);if(m&&'href' in m){ const id=m.id.replace(/^discovery:/,'');let t=performance.now();const d=await detail(client,id);console.log(JSON.stringify({name:name+'-detail',ms:performance.now()-t,market:d?.market.marketKey,rssMiB:process.memoryUsage().rss/1048576}));t=performance.now();await candles(client,id,'5m',400);console.log(JSON.stringify({name:name+'-candles',ms:performance.now()-t}));}}
  }catch(e){failed=true;console.log(JSON.stringify({name,error:e instanceof Error?e.message:'failed'}));}
 }
 for(const q of ['USDG','Robinhood']) {const t=performance.now();const s=await search(client,q);console.log(JSON.stringify({name:'search',q,ms:performance.now()-t,count:s.markets.length}));}
 console.log(JSON.stringify(await status(client)));
} finally {client.release();await pool.end();}
console.log(JSON.stringify({phase:'done',failed,peakMiB:process.resourceUsage().maxRSS/1024}));
if(failed)process.exitCode=1;
