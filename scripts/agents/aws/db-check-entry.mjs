// Read-only verification only. Never import Prisma migration/seed tooling here.
import pg from 'pg';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { credentialConfig, DATABASE } from './config.mjs';

export function validateDatabaseFacts({ identity, tables, ledger, index }, expected) {
  assert.equal(identity.database, DATABASE);
  assert.equal(identity.role, 'pairfi_terminal_agents');
  assert.equal(identity.address, '127.0.0.1');
  assert.equal(identity.port, 5432);
  assert.equal(identity.readonly, 'on');
  assert.equal(tables.length, 49);
  for (const table of expected.tables) assert.ok(tables.includes(table));
  assert.equal(ledger.length, 17);
  for (const migration of expected.migrations) {
    const rows = ledger.filter(row => row.migration_name === migration.name);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].checksum, migration.sha256);
    assert.ok(rows[0].finished_at);
    assert.equal(rows[0].rolled_back_at, null);
  }
  assert.ok(index?.indisunique && index.indisvalid && index.indisready);
  assert.match(index.definition, /ON public\."AgentRun" USING btree \("agentId"\)/);
  assert.match(index.predicate, /^\(status = 'RUNNING'::(?:"AgentRunStatus"|text)\)$/);
}

export async function main() {
  const config = credentialConfig();
  const expected = JSON.parse(readFileSync(new URL('./database-expectations.json', import.meta.url), 'utf8'));
  const client = new pg.Client({ connectionString: config.AGENTS_DATABASE_URL,
    connectionTimeoutMillis: 3000, query_timeout: 5000,
    options: '-c default_transaction_read_only=on -c statement_timeout=4000 -c application_name=terminal_aws_verify' });
  try {
    await client.connect();
    const identity = (await client.query(`SELECT current_database() AS database, current_user AS role,
      host(inet_server_addr()) AS address, inet_server_port() AS port, current_setting('transaction_read_only') AS readonly`)).rows[0];
    const tables = (await client.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`)).rows.map(row => row.tablename);
    const ledger = (await client.query('SELECT migration_name, checksum, finished_at, rolled_back_at FROM public._prisma_migrations')).rows;
    const index = (await client.query(`SELECT i.indisunique, i.indisvalid, i.indisready, pg_get_indexdef(i.indexrelid) AS definition,
      pg_get_expr(i.indpred, i.indrelid) AS predicate FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relname='AgentRun_one_running_per_agent' AND n.nspname='public'`)).rows[0];
    validateDatabaseFacts({ identity, tables, ledger, index }, expected);
    if (process.argv.includes('--worker-state')) {
      for (const query of [
        `SELECT status, count(*)::int AS count FROM "AgentRun" GROUP BY status`,
        `SELECT count(*)::int AS definitions, count("lastRunAt")::int AS previously_run, count("nextRunAt")::int AS scheduled FROM "AgentDefinition"`,
        `SELECT count(*)::int AS notifications FROM "AgentNotification"`,
        `SELECT status, count(*)::int AS count FROM "AgentEmailDelivery" GROUP BY status`,
        `SELECT "agentId", count(*)::int AS overlaps FROM "AgentRun" WHERE status='RUNNING' GROUP BY "agentId" HAVING count(*)>1`,
      ]) console.log(JSON.stringify((await client.query(query)).rows));
    }
    if (process.argv.includes('--expect-empty')) {
      for (const table of expected.applicationTables) {
        assert.equal((await client.query(`SELECT count(*)::text AS count FROM public."${table}"`)).rows[0].count, '0');
      }
    }
    console.log('PASS read-only DB identity, 49 tables, exact 17 migration checksums, overlap index' + (process.argv.includes('--expect-empty') ? ', 13 empty application tables' : ''));
  } finally { await client.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('FAIL database verification; connection details suppressed.'); process.exitCode = 1; });
}
