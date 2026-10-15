import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isMainModule } from './entrypoint.mjs';
import { DATABASE } from './config.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function validateMigrationContract(root = process.cwd()) {
  const read = name => fs.readFileSync(path.join(root, name));
  const manifest = JSON.parse(read('scripts/agents/aws/migrations.json'));
  assert.equal(manifest.manifestVersion, 1);
  assert.equal(manifest.target, 'agents');
  assert.deepEqual(manifest.schemaTarget, { database: DATABASE, role: 'pairfi_terminal_agents', schema: 'public', host: '127.0.0.1', port: 5432 });
  assert.equal(manifest.mode, 'verify-existing-only');
  assert.equal(manifest.newMigrationsRequired, 0);
  assert.equal(manifest.count, 17);
  assert.equal(manifest.migrations.length, manifest.count);
  assert.equal(manifest.latest, manifest.migrations.at(-1).name);
  const expectations = { tables: manifest.tables, applicationTables: manifest.applicationTables, migrations: manifest.migrations };
  assert.equal(digest(JSON.stringify(expectations, null, 2) + '\n'), manifest.acceptedExpectationsSha256, 'Accepted ledger/table inventory changed');
  const schema = read('prisma/schema.prisma');
  assert.equal(digest(schema), manifest.repositorySchemaSha256, 'Unreviewed schema change');
  let agentsSchema = schema.toString();
  for (const declaration of manifest.schemaDeclarationsExcludedFromAgents) {
    assert.equal(agentsSchema.split(declaration).length, 2, 'Excluded schema declaration must occur exactly once');
    agentsSchema = agentsSchema.replace(declaration, '');
  }
  assert.equal(digest(agentsSchema), manifest.acceptedSchemaSha256, 'Agents schema differs from accepted baseline');
  assert.deepEqual([...schema.toString().matchAll(/^model (\w+) \{/gm)].map(match => match[1]), manifest.tables);
  assert.equal(manifest.tables.length, 49);
  assert.equal(manifest.applicationTables.length, 13);
  const entries = fs.readdirSync(path.join(root, 'prisma/migrations')).sort();
  assert.ok(entries.includes('migration_lock.toml'));
  const all = [...manifest.migrations, ...manifest.excludedRepositoryMigrations];
  assert.equal(all.length, manifest.repositoryMigrationCount);
  assert.equal(new Set(all.map(row => row.name)).size, all.length);
  assert.deepEqual(manifest.migrations.map(row => row.name), manifest.migrations.map(row => row.name).sort());
  assert.deepEqual(entries.filter(name => name !== 'migration_lock.toml'), all.map(row => row.name).sort(), 'Unknown or missing migration: review target ownership before building');
  for (const row of all) {
    assert.match(row.name, /^\d{14}_[a-z0-9_]+$/);
    const directory = path.join(root, 'prisma/migrations', row.name);
    assert.ok(fs.lstatSync(directory).isDirectory(), 'Migration directories must not be symlinks');
    assert.deepEqual(fs.readdirSync(directory), ['migration.sql']);
    const file = path.join(directory, 'migration.sql');
    assert.ok(fs.lstatSync(file).isFile());
    assert.equal(digest(fs.readFileSync(file)), row.sha256, `Migration checksum mismatch: ${row.name}`);
  }
  for (const row of manifest.excludedRepositoryMigrations) assert.equal(row.target, 'discovery');
  // Transfer only the accepted contract, never SQL or unrelated target migrations.
  const artifactManifest = { ...manifest };
  delete artifactManifest.excludedRepositoryMigrations;
  delete artifactManifest.schemaDeclarationsExcludedFromAgents;
  delete artifactManifest.repositoryMigrationCount;
  return { expectations, artifactManifest };
}

if (isMainModule(import.meta.url)) {
  validateMigrationContract();
  console.log('PASS Agents: exact accepted 17 migrations; 18 repository migrations classified; zero new migrations');
}
