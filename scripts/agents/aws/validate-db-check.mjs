import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { DATABASE, PREVIEW_HOST } from './config.mjs';
import { main, validateDatabaseFacts } from './db-check-entry.mjs';

// Offline only: exercise the real verifier entry point with a mocked pg client.
// The inet text and host() results are separate fixtures; assert the actual SQL
// projection so reverting to inet_server_addr()::text fails this regression.
const release = process.argv[2];
const expected = release ? JSON.parse(fs.readFileSync(path.join(release, 'database-expectations.json'), 'utf8')) : {
  tables: Array.from({ length: 49 }, (_, i) => `Table${i}`),
  applicationTables: Array.from({ length: 13 }, (_, i) => `Table${i}`),
  migrations: Array.from({ length: 17 }, (_, i) => ({ name: `migration${i}`, sha256: String(i).padStart(64, '0') })),
};
const validators = [validateDatabaseFacts];
if (release) {
  validators.push((await import(pathToFileURL(path.resolve(release, 'db-check.mjs')).href)).validateDatabaseFacts);
  assert.match(fs.readFileSync(path.join(release, 'db-check.mjs'), 'utf8'), /host\(inet_server_addr\(\)\) AS address/);
}
const facts = {
  identity: { database: DATABASE, role: 'pairfi_terminal_agents', address: '127.0.0.1', port: 5432, readonly: 'on' },
  tables: expected.tables,
  ledger: expected.migrations.map(row => ({ migration_name: row.name, checksum: row.sha256, finished_at: 'fixture', rolled_back_at: null })),
  index: { indisunique: true, indisvalid: true, indisready: true,
    definition: 'CREATE UNIQUE INDEX "AgentRun_one_running_per_agent" ON public."AgentRun" USING btree ("agentId")',
    predicate: "(status = 'RUNNING'::text)" },
};
const url = `postgresql://pairfi_terminal_agents:fixture@127.0.0.1:5432/${DATABASE}?schema=public`;
const fixture = {
  AGENTS_DATABASE_URL: url, TRANSFER_DATABASE_URL: url,
  PAIRFI_NATIVE_API_URL: 'https://native.fixture.example.org/', PAIRFI_NATIVE_API_TOKEN: 'n'.repeat(64),
  PAIRFI_DISCOVERY_API_URL: 'https://discovery.fixture.example.org/', PAIRFI_DISCOVERY_API_TOKEN: 'd'.repeat(64),
  PAIRFI_AGENTS_PREVIEW_HOST: PREVIEW_HOST, AGENTS_POLL_MS: '30000', NEXT_PUBLIC_CHAIN_ID: '46630',
  NEXT_PUBLIC_RPC_URL: 'https://rpc.fixture.example.org/',
};
let config = fixture, identity = facts.identity, emptyCount = '0', connections = 0, endings = 0, counts = 0;
const originalRead = fs.readFileSync;
const originalDirectory = process.env.CREDENTIALS_DIRECTORY;
const originalArgv = [...process.argv];
try {
  process.env.CREDENTIALS_DIRECTORY = '/synthetic-aws-verifier-credentials';
  process.argv.push('--expect-empty');
  mock.method(fs, 'readFileSync', (file, ...args) => {
    if (String(file).endsWith('/database-expectations.json')) return JSON.stringify(expected);
    if (file === '/synthetic-aws-verifier-credentials/runtime.json') return JSON.stringify(config);
    if (file === '/synthetic-aws-verifier-credentials/api-bearer') return 'a'.repeat(64);
    return originalRead(file, ...args);
  });
  syncBuiltinESMExports();
  mock.method(pg.Client.prototype, 'connect', async function () {
    assert.equal(this.connectionParameters.host, '127.0.0.1');
    assert.equal(this.connectionParameters.database, DATABASE);
    assert.equal(this.connectionParameters.user, 'pairfi_terminal_agents');
    assert.equal(this.connectionParameters.options, '-c default_transaction_read_only=on -c statement_timeout=4000 -c application_name=terminal_aws_verify');
    connections++;
  });
  mock.method(pg.Client.prototype, 'end', async () => { endings++; });
  mock.method(pg.Client.prototype, 'query', async sql => {
      assert.match(sql, /^SELECT /);
      if (sql.includes('current_database()')) {
        assert.match(sql, /host\(inet_server_addr\(\)\) AS address/);
        return { rows: [identity] };
      }
      if (sql.includes('FROM pg_tables')) return { rows: facts.tables.map(tablename => ({ tablename })) };
      if (sql.includes('FROM public._prisma_migrations')) return { rows: facts.ledger };
      if (sql.includes('FROM pg_index')) return { rows: [facts.index] };
      assert.ok(expected.applicationTables.some(table => sql === `SELECT count(*)::text AS count FROM public."${table}"`));
      counts++;
      return { rows: [{ count: emptyCount }] };
  });
  for (const [inetText, hostAddress, accepted] of [
    ['127.0.0.1', '127.0.0.1', true],
    ['127.0.0.1/32', '127.0.0.1', true],
    ['::1', '::1', false],
    ['::1/128', '::1', false],
    ['203.0.113.9', '203.0.113.9', false],
    ['203.0.113.9/32', '203.0.113.9', false],
    ['2001:db8::9', '2001:db8::9', false],
    ['2001:db8::9/128', '2001:db8::9', false],
    ['::ffff:127.0.0.1/128', '::ffff:127.0.0.1', false],
    [null, null, false],
  ]) {
    identity = { ...facts.identity, address: hostAddress };
    for (const validate of validators) {
      const run = () => validate({ ...facts, identity }, expected);
      if (accepted) assert.doesNotThrow(run); else assert.throws(run);
    }
    if (accepted) {
      counts = 0;
      await main();
      assert.equal(counts, 13);
    } else await assert.rejects(main());
    console.log(`PASS inet ${inetText} -> host ${hostAddress}: ${accepted ? 'accepted' : 'rejected (exact IPv4 loopback required)'}`);
  }
  for (const change of [{ database: 'pairfi_native_46630' }, { role: 'postgres' }, { port: 5433 }, { readonly: 'off' }]) {
    identity = { ...facts.identity, ...change };
    for (const validate of validators) assert.throws(() => validate({ ...facts, identity }, expected));
    await assert.rejects(main());
  }
  identity = facts.identity;
  emptyCount = '1';
  await assert.rejects(main());
  emptyCount = '0';
  for (const target of [
    url.replace('127.0.0.1', '203.0.113.9'), url.replace('127.0.0.1', '[2001:db8::9]'),
    url.replace('127.0.0.1', '[::1]'), url.replace('127.0.0.1', '129.151.213.201'),
    url.replace('127.0.0.1', 'oracle.example.org'), url.replace(DATABASE, 'pairfi_native_46630'),
    url.replace('pairfi_terminal_agents:', 'postgres:'), `${url}&host=oracle.example.org`,
  ]) {
    config = { ...fixture, AGENTS_DATABASE_URL: target, TRANSFER_DATABASE_URL: target };
    const before = connections;
    await assert.rejects(main());
    assert.equal(connections, before, 'Invalid URL must fail before connecting');
  }
  config = { ...fixture, TRANSFER_DATABASE_URL: url.replace('fixture@', 'different@') };
  const before = connections;
  await assert.rejects(main());
  assert.equal(connections, before);
  assert.equal(endings, connections, 'Every connected client is closed');
  console.log('PASS wrong DB/user/port, read-write mode, nonempty preinstall tables, remote/Oracle/unexpected/mismatched URLs rejected; no database contacted');
} finally {
  mock.restoreAll();
  syncBuiltinESMExports();
  process.argv = originalArgv;
  if (originalDirectory === undefined) delete process.env.CREDENTIALS_DIRECTORY;
  else process.env.CREDENTIALS_DIRECTORY = originalDirectory;
}
