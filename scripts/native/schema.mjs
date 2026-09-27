// Derive only native models from the canonical schema; never connect to a database.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const source=readFileSync('prisma/schema.prisma','utf8');
const boundary=source.indexOf('model DiscoveredAsset {');
if(boundary<0) throw new Error('Native schema boundary missing');
const native=source.slice(0,boundary).replace(/\/\/[^\n]*\n\s*$/, '');
if(/model (Discovered|Discovery|MarketVenue|LiquiditySnapshot)/.test(native)) throw new Error('Discovery model leaked');
mkdirSync('.local/native',{recursive:true});
writeFileSync('.local/native/schema.prisma',native);
console.log('Native schema derived: '+[...native.matchAll(/^model (\w+)/gm)].map(x=>x[1]).join(', '));
