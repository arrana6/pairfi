import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validateMigrationContract } from './migration-contract.mjs';

const release = path.resolve(process.argv[2]);
const read = name => fs.readFileSync(path.join(release, name));
const json = name => JSON.parse(read(name));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const { expectations, artifactManifest } = validateMigrationContract();
assert.deepEqual(json('database-expectations.json'), expectations);
assert.deepEqual(json('agents-migrations.json'), artifactManifest);
assert.equal(sha(read('database-expectations.json')), artifactManifest.acceptedExpectationsSha256);
const provenance = json('provenance.json');
assert.equal(provenance.migrationManifestSha256, sha(read('agents-migrations.json')));
assert.equal(provenance.migrationCount, 17);
assert.equal(provenance.schemaSha256, artifactManifest.repositorySchemaSha256);
assert.equal(json('dependency-manifest.json').lockSha256, provenance.lockSha256);
assert.ok(json('dependency-manifest.json').bundledPackageIdentities.length > 0);
assert.deepEqual(json('package.json').dependencies, {});
const files = fs.readdirSync(release, { recursive: true }).filter(name => fs.statSync(path.join(release, name)).isFile());
for (const file of files) {
  assert.ok(!fs.lstatSync(path.join(release, file)).isSymbolicLink());
  assert.ok(!/(^|\/)(\.env[^/]*|runtime\.json|api-bearer|node_modules|migration\.sql|schema\.prisma)$|\.(pem|key)$/.test(file), `Forbidden artifact: ${file}`);
  const content = read(file).toString();
  assert.ok(!/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(content));
  for (const marker of ['fixture-agents-bearer-never-public-123456', 'fixture-native-bearer-never-public-123456', 'fixture-discovery-bearer-never-public-123456', 'fixture-compatibility-service-bearer-123456']) assert.ok(!content.includes(marker));
}
const meta = JSON.parse(fs.readFileSync(`${release}.metafile.json`, 'utf8'));
const sourceInputs = Object.keys(meta.inputs).filter(file => !file.includes('node_modules'));
for (const file of ['scripts/agents/server.ts', 'scripts/agents/application.ts', 'scripts/agents/aws/worker-entry.ts', 'scripts/agents/aws/db-check-entry.mjs', 'lib/agents/live/dyor/native-report.ts', 'lib/agents/live/dyor/report.ts', 'lib/agents/live/dyor/report-sources.ts', 'lib/intel/report-contract.ts', 'lib/intel/legacy-dyor-contract.ts', 'lib/agents/db.ts', 'lib/intel/transfers/db.ts']) assert.ok(sourceInputs.includes(file), `Missing runtime input ${file}`);
assert.ok(!sourceInputs.some(file => /^(indexer\/|scripts\/hosted-migrate|prisma\/migrations)/.test(file)));
assert.ok(!Object.keys(meta.inputs).some(file => /node_modules\/prisma\/build/.test(file)));
for (const line of read('source-inputs.sha256').toString().trim().split('\n')) {
  const [digest, file] = line.split('  ');
  assert.equal(sha(fs.readFileSync(file)), digest);
}
console.log(`PASS AWS artifact: ${files.length} files; ask-v1 + legacy + existing API/worker; exact 17-migration contract; no migration SQL/CLI, env files, key files or synthetic credential markers`);
