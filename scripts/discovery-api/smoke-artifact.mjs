#!/usr/bin/env node
/**
 * Offline Discovery API artifact smoke (local only).
 * Builds server.mjs, checks syntax, four-file metafile inputs, and
 * layer1:terminal-windows tag count. No network, no DB, no systemd.
 */
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, '.local/discovery-api');
const bundle = path.join(outDir, 'server.mjs');
const metaPath = path.join(outDir, 'server-meta.json');
const four = [
  'scripts/discovery-api/queries.ts',
  'lib/discovery/terminal-metrics-sql.ts',
  'lib/discovery/terminal-metrics.ts',
  'lib/discovery/view.ts',
];

const build = spawnSync(process.execPath, ['scripts/discovery-api/build.mjs', 'server'], {
  cwd: root,
  encoding: 'utf8',
});
if (build.status !== 0) {
  console.error(build.stdout || '');
  console.error(build.stderr || '');
  console.error('SMOKE FAIL: build exited', build.status);
  process.exit(1);
}

const check = spawnSync(process.execPath, ['--check', bundle], {cwd: root, encoding: 'utf8'});
if (check.status !== 0) {
  console.error(check.stderr || check.stdout || '');
  console.error('SMOKE FAIL: node --check');
  process.exit(1);
}

const source = fs.readFileSync(bundle, 'utf8');
const tagCount = (source.match(/layer1:terminal-windows/g) || []).length;
if (tagCount < 1) {
  console.error('SMOKE FAIL: layer1:terminal-windows count', tagCount);
  process.exit(1);
}

const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
const inputs = Object.keys(meta.inputs || {});
for (const rel of four) {
  const hit = inputs.some((i) => i === rel || i.endsWith('/' + rel) || i.includes(rel));
  if (!hit) {
    console.error('SMOKE FAIL: metafile missing', rel);
    process.exit(1);
  }
}

console.log(JSON.stringify({
  ok: true,
  offline: true,
  bundle,
  bytes: fs.statSync(bundle).size,
  tagCount,
  fourFiles: four,
  metaInputs: inputs.length,
}, null, 2));
