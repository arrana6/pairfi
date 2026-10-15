import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateMigrationContract } from './migration-contract.mjs';

const root = process.cwd();
const { expectations, artifactManifest } = validateMigrationContract(root);
assert.equal(expectations.migrations.length, 17);
assert.equal(artifactManifest.migrations.some(row => row.name.includes('discovery_home_pair_lookup')), false);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-migration-contract-'));
try {
  fs.cpSync('prisma', path.join(temp, 'prisma'), { recursive: true });
  fs.mkdirSync(path.join(temp, 'scripts/agents/aws'), { recursive: true });
  fs.copyFileSync('scripts/agents/aws/migrations.json', path.join(temp, 'scripts/agents/aws/migrations.json'));
  const check = () => validateMigrationContract(temp);
  check();
  const sql = path.join(temp, 'prisma/migrations', expectations.migrations[0].name, 'migration.sql');
  const original = fs.readFileSync(sql);
  fs.appendFileSync(sql, '\n-- unexpected edit'); assert.throws(check, /checksum mismatch/); fs.writeFileSync(sql, original);
  const extra = path.join(temp, 'prisma/migrations/20261016000000_unreviewed');
  fs.mkdirSync(extra); assert.throws(check, /Unknown or missing/); fs.rmSync(extra, { recursive: true });
  fs.renameSync(sql, sql + '.missing'); assert.throws(check); fs.renameSync(sql + '.missing', sql);
  const schema = path.join(temp, 'prisma/schema.prisma'), schemaBytes = fs.readFileSync(schema);
  fs.appendFileSync(schema, '\n// unreviewed schema'); assert.throws(check, /Unreviewed schema/); fs.writeFileSync(schema, schemaBytes);
  const excluded = path.join(temp, 'prisma/migrations/20261013140000_discovery_home_pair_lookup/migration.sql');
  fs.appendFileSync(excluded, '\n-- changed exclusion'); assert.throws(check, /checksum mismatch/);
  // The actual builder must stop at the contract before output or dependencies are touched.
  const output = path.join(temp, 'refused-release');
  const failed = spawnSync(process.execPath, [path.join(root, 'scripts/agents/aws/build.mjs'), output, 'a'.repeat(40), 'b'.repeat(64)], { cwd: temp, encoding: 'utf8' });
  assert.notEqual(failed.status, 0); assert.match(failed.stderr, /checksum mismatch/); assert.equal(fs.existsSync(output), false);
  fs.writeFileSync(excluded, fs.readFileSync(path.join(root, 'prisma/migrations/20261013140000_discovery_home_pair_lookup/migration.sql')));
  const manifestPath = path.join(temp, 'scripts/agents/aws/migrations.json'), originalManifest = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(originalManifest); manifest.target = 'discovery'; fs.writeFileSync(manifestPath, JSON.stringify(manifest)); assert.throws(check);
  fs.writeFileSync(manifestPath, originalManifest); check();
  console.log('PASS migration contract: accepted ledger, source exclusions, changed/missing/unknown migrations, schema drift, wrong target, builder fails before output');
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
