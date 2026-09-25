import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const root=process.cwd(),resolve=createRequire(path.join(root,'package.json'));
const esbuild=createRequire(resolve.resolve('tsx'))('esbuild');
const entry=process.argv[2]||'server';
fs.mkdirSync('.local/native',{recursive:true});
const routes=JSON.parse(fs.readFileSync('scripts/native/routes.json','utf8'));
const imports=routes.map((r,i)=>`import * as r${i} from ${JSON.stringify("@/"+r.file.replace(/\.ts$/, ""))};`).join('\n');
const entries=routes.map((r,i)=>`{path:${JSON.stringify(r.path)},module:r${i}}`).join(',');
fs.writeFileSync('scripts/native/routes.generated.ts',`${imports}\nexport const routes=[${entries}];\n`);
await esbuild.build({entryPoints:[`scripts/native/${entry}.ts`],outfile:`.local/native/${entry}.mjs`,bundle:true,minify:true,platform:'node',target:'node22',format:'esm',
 alias:{'next/headers':path.join(root,'scripts/native/request-context.ts')},external:['pg-native'],banner:{js:'import {createRequire} from "node:module"; import {fileURLToPath} from "node:url"; import {dirname} from "node:path"; const require=createRequire(import.meta.url); const __filename=fileURLToPath(import.meta.url); const __dirname=dirname(__filename);'}});
console.log('Built native',entry);
