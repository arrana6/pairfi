import type { PoolClient } from 'pg';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type * as Queries from './queries';

/**
 * The Discovery API request handler, extracted from server.ts so it can be driven in tests with fake
 * request/response objects, a fake pool and a fake query module: no socket, database or token file.
 * server.ts wires the real pool, the real queries and the real token. Behaviour is unchanged by the extraction.
 */
export type DiscoveryHandlerDeps = {
  token: string;
  pool: { connect(): Promise<PoolClient> };
  query: typeof Queries;
  log?: (line: string) => void;
  logError?: (line: string) => void;
};

const native=z.object({id:z.string().max(200),volume:z.string().regex(/^\d+(\.\d+)?$/).max(100),liquidity:z.string().regex(/^\d+(\.\d+)?$/).max(100).nullable(),created:z.iso.datetime(),last:z.iso.datetime().nullable(),trades:z.number().int().nonnegative()});
export const homeSchema=z.object({board:z.string().max(20).optional(),venue:z.string().max(30).optional(),offset:z.number().int().min(0).max(5000).optional(),limit:z.number().int().min(1).max(50).optional(),nativeRows:z.array(native).max(200).optional()}).strict();

export function createDiscoveryHandler({token,pool,query,log=console.log,logError=console.error}:DiscoveryHandlerDeps) {
  let busy=0, requests=0,windowStart=Date.now();
  return async function handle(req:IncomingMessage,res:ServerResponse):Promise<void> {
  const start=performance.now();
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  const send=(code:number,value:unknown)=>{if(!res.writableEnded){res.writeHead(code);res.end(JSON.stringify(value,(_,v)=>typeof v==='bigint'?v.toString():v));}};
  if((req.url?.length??0)>2048)return send(414,{error:'request_too_large'});
  const url=new URL(req.url??'/','http://localhost');
  if(req.method==='GET'&&url.pathname==='/health')return send(200,{ok:true,service:'pairfi-discovery',readOnly:true});
  const auth=Buffer.from(req.headers.authorization??''),expected=Buffer.from(`Bearer ${token}`);
  if(auth.length!==expected.length||!timingSafeEqual(auth,expected))return send(401,{error:'unauthorized'});
  // Only Vercel server-side calls are supported. No browser CORS access is needed.
  if(req.headers.origin)return send(403,{error:'origin_not_allowed'});
  if(req.method!=='GET'&&!(req.method==='POST'&&url.pathname==='/home'))return send(405,{error:'method_not_allowed'});
  if(Date.now()-windowStart>60000){requests=0;windowStart=Date.now();}
  if(++requests>240||busy>=2){res.setHeader('Retry-After','1');return send(429,{error:'temporarily_busy'});}
  busy++;
  let client:PoolClient|undefined;
  let expired=false;
  const timer=setTimeout(()=>{expired=true;send(504,{error:'discovery_timeout'});client?.release(true);client=undefined;},4800);
  try {
    let input:unknown={};
    if(req.method==='POST'){
      if(!req.headers['content-type']?.startsWith('application/json'))return send(415,{error:'json_required'});
      const chunks:Buffer[]=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>65536){send(413,{error:'request_too_large'});return;}chunks.push(chunk);}
      input=homeSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } else if(Number(req.headers['content-length']??0)>0||req.headers['transfer-encoding'])return send(413,{error:'body_not_allowed'});
    client=await pool.connect();
    if(expired){client.release();client=undefined;return;}
    await client.query('BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ');
    const p=url.pathname, sp=url.searchParams;
    const market=p.match(/^\/markets\/(4663)\/(uniswap-v[234])\/(0x[0-9a-fA-F]{40}|0x[0-9a-fA-F]{64})(?:\/(swaps|candles))?$/);
    let value:unknown;
    if(p==='/home')value=await query.home(client,req.method==='POST'?input as Queries.HomeInput:homeSchema.parse({board:sp.get('board')??undefined,venue:sp.get('venue')??undefined,offset:Number(sp.get('offset')??0),limit:Number(sp.get('limit')??25)}));
    else if(p==='/search')value=await query.search(client,sp.get('q')??'');
    else if(p==='/status')value=await query.status(client);
    else if(p==='/markets')value=await query.list(client,sp);
    else if(/^\/assets\/0x[a-fA-F0-9]{40}$/.test(p))value=await query.asset(client,p.split('/')[2]);
    else if(market){const id=`${market[1]}:${market[2]}:${market[3].toLowerCase()}`;
      value=market[4]==='swaps'?await query.swaps(client,id,sp.get('cursor'),Number(sp.get('limit')??25)):
        market[4]==='candles'?await query.candles(client,id,['1m','5m','1h','1d'].includes(sp.get('interval')??'')?sp.get('interval')!:'5m',Number(sp.get('limit')??400)):await query.detail(client,id);
    } else {await client.query('ROLLBACK');send(404,{error:'not_found'});return;}
    if(expired)return;
    await client.query('COMMIT');send(value===null?404:200,value===null?{error:'not_found'}:value);
  }catch(error){
    if(client)await client.query('ROLLBACK').catch(()=>{});
    send(error instanceof z.ZodError||error instanceof SyntaxError?400:503,{error:'discovery_read_unavailable'});
    logError(JSON.stringify({path:url.pathname,error:'read_failed'}));
  }finally{clearTimeout(timer);client?.release();busy--;log(JSON.stringify({path:url.pathname,status:res.statusCode,ms:Math.round(performance.now()-start),rssMiB:Math.round(process.memoryUsage().rss/1048576)}));}
  };
}
