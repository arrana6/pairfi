import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DATABASE, PREVIEW_HOST } from './config.mjs';

// Offline CLI regression: no API/worker starts and no database is contacted.
// Accept a rebuilt release to test the actual bundled DB verifier as well.
const release = path.resolve(process.argv[2] ?? path.dirname(fileURLToPath(import.meta.url)));
const dbEntry = process.argv[2] ? 'db-check.mjs' : 'db-check-entry.mjs';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pairfi-startup-'));
const url = `postgresql://pairfi_terminal_agents:fixture@127.0.0.1:5432/${DATABASE}?schema=public`;
const fixture = {
  AGENTS_DATABASE_URL: url, TRANSFER_DATABASE_URL: url,
  PAIRFI_NATIVE_API_URL: 'https://native.fixture.example.org/', PAIRFI_NATIVE_API_TOKEN: 'n'.repeat(64),
  PAIRFI_DISCOVERY_API_URL: 'https://discovery.fixture.example.org/', PAIRFI_DISCOVERY_API_TOKEN: 'd'.repeat(64),
  PAIRFI_AGENTS_PREVIEW_HOST: PREVIEW_HOST, AGENTS_POLL_MS: '30000', NEXT_PUBLIC_CHAIN_ID: '46630',
  NEXT_PUBLIC_RPC_URL: 'https://rpc.fixture.example.org/',
};
const env = { PATH: process.env.PATH, HOME: process.env.HOME,
  CREDENTIALS_DIRECTORY: tmp, NODE_OPTIONS: `--require=${path.resolve('scripts/agents/aws/no-network.cjs')}` };
const run = (args, cwd) => spawnSync(process.execPath, args, { env, cwd, encoding: 'utf8', timeout: 10_000 });
try {
  fs.writeFileSync(path.join(tmp, 'api-bearer'), 'a'.repeat(64));
  fs.symlinkSync(release, path.join(tmp, 'current'), 'dir');
  if (!process.argv[2]) fs.symlinkSync(path.resolve('node_modules'), path.join(tmp, 'node_modules'), 'dir');
  for (const entry of ['runtime.mjs', 'worker-runtime.mjs', dbEntry]) {
    fs.symlinkSync(path.join(release, entry), path.join(tmp, entry));
    const variants = [
      [path.join(release, entry)], [path.join(tmp, 'current', entry)],
      [path.join(tmp, entry)], ['current/' + entry],
      ['--preserve-symlinks-main', path.join(tmp, 'current', entry)],
    ];
    for (const [name, config] of [
      ['valid', fixture], ['oracle', { ...fixture, AGENTS_DATABASE_URL: url.replace('127.0.0.1', '129.151.213.201') }],
      ['unknown-fallback', { ...fixture, DATABASE_URL: url }], ['mismatch', { ...fixture, TRANSFER_DATABASE_URL: url.replace('fixture@', 'different@') }],
    ]) {
      fs.writeFileSync(path.join(tmp, 'runtime.json'), JSON.stringify(config));
      for (const args of variants) {
        // DB verifier has no config-only bypass: invalid credentials must fail
        // before connecting. Its positive read-only facts are tested separately.
        if (entry === dbEntry && name === 'valid') continue;
        const result = run([...args, '--check-config'], tmp);
        assert.equal(result.status, name === 'valid' ? 0 : 1, `${entry}/${name}: ${result.stdout}${result.stderr}`);
        if (name === 'valid') assert.match(result.stdout, /isolation configuration: PASS \(no (service|worker) started\)/);
        else assert.match(result.stderr, /bootstrap failed|FAIL database verification/);
        assert.doesNotMatch(result.stdout + result.stderr, /fixture@|129\.151\.213\.201/);
      }
    }
    // Imports must remain inert even when credentials are invalid.
    const imported = run(['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(path.join(tmp, 'current', entry)).href)}); console.log('IMPORT_ONLY');`], tmp);
    assert.equal(imported.status, 0, imported.stderr);
    assert.equal(imported.stdout.trim(), 'IMPORT_ONLY');
    assert.equal(imported.stderr, '');
    console.log(`PASS ${entry}: real release, current directory symlink, file symlink, relative path, preserve-symlinks-main, inert import`);
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
