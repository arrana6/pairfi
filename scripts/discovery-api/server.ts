import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pool } from './db';
import * as query from './queries';
import { createDiscoveryHandler } from './handler';

const token=readFileSync(process.env.PAIRFI_API_TOKEN_FILE??'/etc/pairfi-discovery-api/token','utf8').trim();
if(token.length<32)throw new Error('API token missing');
// The request handler lives in ./handler (testable without a socket, database or token file).
const server=createServer({maxHeaderSize:16384},createDiscoveryHandler({token,pool,query}));
server.requestTimeout=5000;server.headersTimeout=5000;server.timeout=5500;server.keepAliveTimeout=1000;server.maxConnections=20;
server.listen(Number(process.env.PORT??4188),'127.0.0.1',()=>console.log(JSON.stringify({ready:true,rssMiB:process.memoryUsage().rss/1048576})));
async function stop(){server.close();await pool.end();process.exit(0);}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
