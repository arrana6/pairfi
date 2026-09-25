import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const root=process.cwd(), resolve=createRequire(path.join(root,'package.json'));
const esbuild=createRequire(resolve.resolve('tsx'))('esbuild');
const entry=process.argv[2]||'server';
fs.mkdirSync('.local/discovery-api',{recursive:true});
esbuild.build({entryPoints:[`scripts/discovery-api/${entry}.ts`],outfile:`.local/discovery-api/${entry}.mjs`,bundle:true,minify:true,platform:'node',target:'node22',format:'esm',
 alias:{'@/lib/generated/prisma/client':path.join(root,'scripts/discovery-api/sql-runtime.ts')},
 external:['pg-native'],banner:{js:'import {createRequire} from "node:module"; const require=createRequire(import.meta.url);'},metafile:true}).then(r=>{
 fs.writeFileSync(`.local/discovery-api/${entry}-meta.json`,JSON.stringify(r.metafile));console.log('Built',entry);
}).catch(()=>process.exitCode=1);
