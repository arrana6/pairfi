import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

// Run only against a clean git-archive export, after prisma generate and validation.
// Usage: node scripts/agents/aws/build.mjs ABSOLUTE_NEW_OUTPUT SOURCE_COMMIT SOURCE_ARCHIVE_SHA256
const [output, commit, archiveSha] = process.argv.slice(2);
if (!path.isAbsolute(output ?? '') || !/^[a-f0-9]{40}$/.test(commit ?? '') || !/^[a-f0-9]{64}$/.test(archiveSha ?? '')) throw new Error('Explicit output and source provenance required');
if (fs.existsSync(output)) throw new Error('Refusing to overwrite an existing release');
const root = process.cwd();
const require = createRequire(path.join(root, 'package.json'));
const esbuild = createRequire(require.resolve('tsx'))('esbuild');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
fs.mkdirSync(output, { recursive: true });
const result = await esbuild.build({
  absWorkingDir: root,
  entryPoints: { server: 'scripts/agents/server.ts', worker: 'scripts/agents/aws/worker-entry.ts', 'db-check': 'scripts/agents/aws/db-check-entry.mjs' },
  outdir: output, outExtension: { '.js': '.mjs' }, bundle: true, minify: true,
  platform: 'node', target: 'node22', format: 'esm', external: ['pg-native'], metafile: true,
  banner: { js: 'import {createRequire} from "node:module"; import {fileURLToPath} from "node:url"; import {dirname} from "node:path"; const require=createRequire(import.meta.url); const __filename=fileURLToPath(import.meta.url); const __dirname=dirname(__filename);' },
});
const files = ['config.mjs', 'entrypoint.mjs', 'runtime.mjs', 'worker-runtime.mjs', 'isolation-check.mjs', 'health-check.mjs',
  'source-check.mjs', 'check-headroom.py', 'preinstall.sh', 'postinstall.sh', 'configure.py',
  'verify-checksums.py', 'pairfi-terminal-agents-api.service', 'pairfi-terminal-agents-worker.service'];
for (const name of files) fs.copyFileSync(path.join('scripts/agents/aws', name), path.join(output, name));
for (const name of ['INSTALL.md', 'ROLLBACK.md', 'ARCHITECTURE.md', 'SELF-PAIR-FIX.md']) fs.copyFileSync(path.join('docs/agents/aws', name), path.join(output, name));
fs.mkdirSync(path.join(output, 'contracts/deployments'), { recursive: true });
fs.copyFileSync('contracts/deployments/46630.json', path.join(output, 'contracts/deployments/46630.json'));
const tables = [...fs.readFileSync('prisma/schema.prisma', 'utf8').matchAll(/^model (\w+) \{/gm)].map(match => match[1]);
const applicationTables = tables.filter(name => /^Agent|^AssetObservation$|^PoolObservation$|^WalletObservation$/.test(name));
const migrations = fs.readdirSync('prisma/migrations').filter(name => fs.existsSync(`prisma/migrations/${name}/migration.sql`)).sort()
  .map(name => ({ name, sha256: sha(`prisma/migrations/${name}/migration.sql`) }));
if (tables.length !== 49 || applicationTables.length !== 13 || migrations.length !== 17) throw new Error('Unexpected schema provenance');
fs.writeFileSync(path.join(output, 'database-expectations.json'), JSON.stringify({ tables, applicationTables, migrations }, null, 2) + '\n');
const imports = [...new Set(Object.values(result.metafile.outputs).flatMap(file => file.imports.filter(item => item.external).map(item => item.path)))];
const sourceInputs = Object.keys(result.metafile.inputs).filter(file => !file.includes('node_modules')).sort();
fs.writeFileSync(path.join(output, 'source-inputs.sha256'), sourceInputs.map(file => `${sha(file)}  ${file}`).join('\n') + '\n');
fs.writeFileSync(path.join(output, 'provenance.json'), JSON.stringify({ sourceCommit: commit, sourceArchiveSha256: archiveSha,
  branch: 'integration/pairfi-terminal-next', node: process.version, esbuild: esbuild.version,
  lockSha256: sha('pnpm-lock.yaml'), schemaSha256: sha('prisma/schema.prisma'), externalImports: imports,
  entryPoints: Object.values(result.metafile.outputs).flatMap(file => file.entryPoint ? [file.entryPoint] : []).sort(),
  servicesStarted: false, pushed: false }, null, 2) + '\n');
fs.writeFileSync(path.join(output, 'package.json'), JSON.stringify({ name: 'pairfi-terminal-next-aws', private: true, type: 'module', engines: { node: '22.23.2' }, dependencies: {} }, null, 2) + '\n');
// Metadata is build evidence, outside the transferable release directory.
fs.writeFileSync(`${output}.metafile.json`, JSON.stringify(result.metafile));
console.log('PASS API, worker and read-only DB verifier rebuilt from', commit);
