import type { PoolClient } from 'pg';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type * as Queries from './queries';
import { createAdmission } from './admission';
import { parseCandlesQuery, parseMarketsQuery, parseSwapsQuery, RequestError } from './params';

/**
 * The Discovery API request handler. It lives apart from server.ts so tests can drive it with fake
 * request/response objects, a fake pool and a fake query module: no socket, database or token file.
 * server.ts wires the real pool, queries and token.
 */
export type DiscoveryLimits = {
  /** Requests running at once. The pool still holds ONE database connection. */
  maxActive: number;
  /** Requests allowed to wait (FIFO) for a running slot; more than this is refused with 429. */
  maxQueued: number;
  /** Longest a queued request waits before it is refused with 429. */
  maxQueueWaitMs: number;
  /** Authenticated requests per rolling minute, global. */
  perMinute: number;
  /** Total deadline per request, queue wait included. */
  deadlineMs: number;
};
export const DEFAULT_LIMITS: DiscoveryLimits = { maxActive: 2, maxQueued: 4, maxQueueWaitMs: 1500, perMinute: 240, deadlineMs: 4800 };

export type DiscoveryHandlerDeps = {
  token: string;
  pool: { connect(): Promise<PoolClient> };
  query: typeof Queries;
  limits?: Partial<DiscoveryLimits>;
  log?: (line: string) => void;
  logError?: (line: string) => void;
};

const native=z.object({id:z.string().max(200),volume:z.string().regex(/^\d+(\.\d+)?$/).max(100),liquidity:z.string().regex(/^\d+(\.\d+)?$/).max(100).nullable(),created:z.iso.datetime(),last:z.iso.datetime().nullable(),trades:z.number().int().nonnegative()});
export const homeSchema=z.object({board:z.string().max(20).optional(),venue:z.string().max(30).optional(),offset:z.number().int().min(0).max(5000).optional(),limit:z.number().int().min(1).max(50).optional(),nativeRows:z.array(native).max(200).optional()}).strict();

type Route =
  | { kind: 'home'; get?: Queries.HomeInput }
  | { kind: 'search'; q: string }
  | { kind: 'status' }
  | { kind: 'markets' }
  | { kind: 'asset'; address: string }
  | { kind: 'detail'; id: string }
  | { kind: 'swaps'; id: string; cursor: string | null; limit: number; minUsd: number | null }
  | { kind: 'candles'; id: string; interval: string; limit: number }
  | { kind: 'contract'; address: string }
  | { kind: 'market-evidence'; id: string };

/** Pure routing + parameter validation. Throws RequestError (400) for a malformed request; null for an unknown path. */
function resolveRoute(url: URL): Route | null {
  const p = url.pathname, sp = url.searchParams;
  if (p === '/home') return { kind: 'home', get: homeSchema.parse({ board: sp.get('board') ?? undefined, venue: sp.get('venue') ?? undefined, offset: Number(sp.get('offset') ?? 0), limit: Number(sp.get('limit') ?? 25) }) };
  if (p === '/search') {
    const values = sp.getAll('q');
    if (values.length > 1) throw new RequestError(400, 'invalid_request');
    return { kind: 'search', q: values[0] ?? '' };
  }
  if (p === '/status') return { kind: 'status' };
  if (p === '/markets') { parseMarketsQuery(sp); return { kind: 'markets' }; }
  if (/^\/assets\/0x[a-fA-F0-9]{40}$/.test(p)) return { kind: 'asset', address: p.split('/')[2] };
  const contract = p.match(/^\/contracts\/(0x[a-fA-F0-9]{40})$/);
  if (contract) return { kind: 'contract', address: contract[1] };
  const evidence = p.match(/^\/markets\/(4663)\/(uniswap-v[234])\/(0x[0-9a-fA-F]{40}|0x[0-9a-fA-F]{64})\/evidence$/);
  if (evidence) return { kind: 'market-evidence', id: `${evidence[1]}:${evidence[2]}:${evidence[3].toLowerCase()}` };
  const market = p.match(/^\/markets\/(4663)\/(uniswap-v[234])\/(0x[0-9a-fA-F]{40}|0x[0-9a-fA-F]{64})(?:\/(swaps|candles))?$/);
  if (!market) return null;
  const id = `${market[1]}:${market[2]}:${market[3].toLowerCase()}`;
  if (market[4] === 'swaps') return { kind: 'swaps', id, ...parseSwapsQuery(sp) };
  if (market[4] === 'candles') return { kind: 'candles', id, ...parseCandlesQuery(sp) };
  return { kind: 'detail', id };
}

export function createDiscoveryHandler({ token, pool, query, limits: overrides, log = console.log, logError = console.error }: DiscoveryHandlerDeps) {
  const limits: DiscoveryLimits = { ...DEFAULT_LIMITS, ...overrides };
  const admission = createAdmission(limits);
  let requests = 0, windowStart = Date.now();
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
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
  const busy=()=>{res.setHeader('Retry-After','1');return send(429,{error:'temporarily_busy'});};
  if(++requests>limits.perMinute)return busy();
  const finish=()=>log(JSON.stringify({path:url.pathname,status:res.statusCode,ms:Math.round(performance.now()-start),rssMiB:Math.round(process.memoryUsage().rss/1048576)}));
  // Routing and parameter validation need no database and no slot: a malformed or unknown request is answered here.
  let route:Route|null;
  try { route=resolveRoute(url); }
  catch(error){
    if(error instanceof RequestError)send(error.status,{error:error.code,...error.extra});
    else if(error instanceof z.ZodError)send(400,{error:'invalid_request'});
    else {send(503,{error:'discovery_read_unavailable'});logError(JSON.stringify({path:url.pathname,error:'read_failed'}));}
    return finish();
  }
  if(!route){send(404,{error:'not_found'});return finish();}
  // Bounded wait for one of `maxActive` running slots; a client that disconnects while queued gives its place back.
  const gone=new AbortController();
  res.on('close',()=>gone.abort());
  const slot=await admission.acquire(gone.signal);
  if(!slot){if(!gone.signal.aborted)busy();return finish();}
  let client:PoolClient|undefined;
  let expired=false;
  const timer=setTimeout(()=>{expired=true;send(504,{error:'discovery_timeout'});client?.release(true);client=undefined;},Math.max(1,limits.deadlineMs-slot.waitedMs));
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
    const sp=url.searchParams;
    let value:unknown;
    switch(route.kind){
      case 'home': value=await query.home(client,req.method==='POST'?input as Queries.HomeInput:route.get!);break;
      case 'search': value=await query.search(client,route.q);break;
      case 'status': value=await query.status(client);break;
      case 'markets': value=await query.list(client,sp);break;
      case 'asset': value=await query.asset(client,route.address);break;
      case 'swaps': value=await query.swaps(client,route.id,route.cursor,route.limit,route.minUsd);break;
      case 'candles': value=await query.candles(client,route.id,route.interval,route.limit);break;
      case 'detail': value=await query.detail(client,route.id);break;
      case 'contract': value=await query.contract(client,route.address);break;
      case 'market-evidence': value=await query.marketEvidence(client,route.id);break;
    }
    if(expired)return;
    await client.query('COMMIT');send(value===null?404:200,value===null?{error:'not_found'}:value);
  }catch(error){
    if(client)await client.query('ROLLBACK').catch(()=>{});
    if(error instanceof RequestError)send(error.status,{error:error.code,...error.extra});
    else if(error instanceof z.ZodError||error instanceof SyntaxError)send(400,{error:'invalid_request'});
    else {send(503,{error:'discovery_read_unavailable'});logError(JSON.stringify({path:url.pathname,error:'read_failed'}));}
  }finally{clearTimeout(timer);client?.release();slot.release();finish();}
  };
}
