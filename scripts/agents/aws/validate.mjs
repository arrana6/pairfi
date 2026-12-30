import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { checkedConfig, httpsEndpoint, PREVIEW_HOST, DATABASE } from './config.mjs';

// All inputs are synthetic. No test starts the API, worker, PostgreSQL or a mock listener.
const fixture = {
  AGENTS_DATABASE_URL: `postgresql://pairfi_terminal_agents:fixture@127.0.0.1:5432/${DATABASE}?schema=public`,
  TRANSFER_DATABASE_URL: `postgresql://pairfi_terminal_agents:fixture@127.0.0.1:5432/${DATABASE}?schema=public`,
  PAIRFI_NATIVE_API_URL: 'https://native.fixture.example.org/', PAIRFI_NATIVE_API_TOKEN: 'n'.repeat(64),
  PAIRFI_DISCOVERY_API_URL: 'https://discovery.fixture.example.org/', PAIRFI_DISCOVERY_API_TOKEN: 'd'.repeat(64),
  PAIRFI_AGENTS_PREVIEW_HOST: PREVIEW_HOST, AGENTS_POLL_MS: '30000', NEXT_PUBLIC_CHAIN_ID: '46630',
  NEXT_PUBLIC_RPC_URL: 'https://rpc.fixture.example.org/',
};
const bearer = 'a'.repeat(64);
const config = checkedConfig(fixture, bearer);
assert.equal(config.HOST, '127.0.0.1'); assert.equal(config.PORT, '4194');
for (const key of Object.keys(fixture)) {
  const missing = { ...fixture }; delete missing[key];
  assert.throws(() => checkedConfig(missing, bearer));
}
for (const key of ['DATABASE_URL', 'PRIVY_VERIFICATION_KEY', 'PRIVY_JWKS_URL', 'NEXT_PUBLIC_PRIVY_APP_ID', 'PRIVATE_KEY', 'PAIRFI_NATIVE_ORACLE', 'AGENTS_DATABASE_ALLOW_REMOTE', 'TRANSFER_DATABASE_ALLOW_REMOTE', 'PAIRFI_NATIVE_DATABASE_URL', 'DISCOVERY_DATABASE_URL', 'HOST', 'PORT']) {
  assert.throws(() => checkedConfig({ ...fixture, [key]: 'refused' }, bearer));
}
for (const target of [
  `postgresql://pairfi_terminal_agents:fixture@129.151.213.201:5432/${DATABASE}`,
  `postgresql://pairfi_terminal_agents:fixture@47.131.250.234:5432/${DATABASE}`,
  'postgresql://pairfi_terminal_agents:fixture@127.0.0.1:5432/pairfi_native_46630',
  `postgresql://postgres:fixture@127.0.0.1:5432/${DATABASE}`,
  `postgresql://pairfi_terminal_agents:fixture@localhost:5432/${DATABASE}`,
  `${fixture.AGENTS_DATABASE_URL}&host=oracle.example.org`,
  `${fixture.AGENTS_DATABASE_URL}&options=-csearch_path=other`,
]) assert.throws(() => checkedConfig({ ...fixture, AGENTS_DATABASE_URL: target, TRANSFER_DATABASE_URL: target }, bearer));
for (const url of ['http://127.0.0.1:4190', 'https://127.0.0.1', 'https://localhost', 'https://oracle.internal', 'https://native.invalid', 'https://user:pass@native.example.org', 'https://native.example.org/?token=x', 'https://native.example.org/#x', 'https://native.example.org:4190']) {
  assert.throws(() => httpsEndpoint(url));
  assert.throws(() => checkedConfig({ ...fixture, PAIRFI_NATIVE_API_URL: url }, bearer));
  assert.throws(() => checkedConfig({ ...fixture, PAIRFI_DISCOVERY_API_URL: url }, bearer));
}
for (const poll of ['0', '1', 'NaN', '-1', '1000']) assert.throws(() => checkedConfig({ ...fixture, AGENTS_POLL_MS: poll }, bearer));
for (const token of ['', 'short', 'n'.repeat(64), 'a'.repeat(63), 'A'.repeat(64)]) assert.throws(() => checkedConfig(fixture, token));
assert.throws(() => checkedConfig({ ...fixture, NEXT_PUBLIC_CHAIN_ID: '31337' }, bearer));
assert.throws(() => checkedConfig({ ...fixture, PAIRFI_AGENTS_PREVIEW_HOST: 'pairfi-git-v1-me-deb8.vercel.app' }, bearer));
assert.doesNotThrow(() => checkedConfig({ ...fixture, PAIRFI_AGENTS_ALLOWED_HOSTS: 'pairfi-funding-demo.vercel.app' }, bearer));
for (const hosts of ['*.vercel.app', 'vercel.app', 'https://pairfi-funding-demo.vercel.app', 'pairfi-funding-demo.vercel.app:443', 'Pairfi-Funding-Demo.vercel.app', 'pairfi-funding-demo.vercel.app,', ''])
  assert.throws(() => checkedConfig({ ...fixture, PAIRFI_AGENTS_ALLOWED_HOSTS: hosts }, bearer), undefined, hosts);
assert.doesNotThrow(() => checkedConfig({ ...fixture, PAIRFI_DYOR_CACHE_TTL_MS: '60000', PAIRFI_AGENTS_DYOR_MAX_INFLIGHT: '4' }, bearer));
for (const [key, value] of [['PAIRFI_DYOR_CACHE_TTL_MS', '300001'], ['PAIRFI_DYOR_CACHE_TTL_MS', '-1'], ['PAIRFI_AGENTS_DYOR_MAX_INFLIGHT', '0'], ['PAIRFI_AGENTS_DYOR_MAX_INFLIGHT', '33'], ['PAIRFI_AGENTS_DYOR_MAX_INFLIGHT', 'x']])
  assert.throws(() => checkedConfig({ ...fixture, [key]: value }, bearer), undefined, `${key}=${value}`);
assert.equal(JSON.parse(fs.readFileSync('vercel.json', 'utf8')).git.deploymentEnabled['integration/pairfi-terminal-next'], false);
console.log('PASS AWS config: required keys, V1/Oracle DB denial, HTTPS, bearer, poll, Preview context, no PEM/JWKS/runtime signer, Vercel branch safety');

const release = process.argv[2];
if (release) {
  const importRelease = name => import(pathToFileURL(path.resolve(release, name)).href);
  const api = await importRelease('server.mjs');
  const worker = await importRelease('worker.mjs');
  assert.equal(typeof api.startAgentsServer, 'function');
  assert.equal(typeof worker.startAgentWorker, 'function');
  assert.equal(await worker.withWorkerPreviewHost(PREVIEW_HOST, async () => 'context-action'), 'context-action');
  const request = (method, url, headers = {}) => ({ method, url, headers });
  assert.deepEqual(await api.handleAgentsRequest(request('GET', '/health'), undefined, config), { status: 200, body: { ok: true, service: 'pairfi-agents', database: DATABASE } });
  const auth = { authorization: `Bearer ${bearer}`, 'x-pairfi-preview-host': PREVIEW_HOST };
  for (const route of ['/api/agents/definitions', '/api/agents/my', '/api/agents/runs', '/api/agents/notifications']) {
    assert.equal((await api.handleAgentsRequest(request('GET', route), undefined, config)).status, 401);
    assert.equal((await api.handleAgentsRequest(request('GET', route, { ...auth, authorization: 'Bearer wrong' }), undefined, config)).status, 401);
    assert.equal((await api.handleAgentsRequest(request('GET', route, { ...auth, origin: 'https://browser.invalid' }), undefined, config)).status, 403);
    assert.equal((await api.handleAgentsRequest(request('GET', route, auth), undefined, config)).status, 401);
    assert.equal((await api.handleAgentsRequest(request('GET', route, { ...auth, 'x-pairfi-preview-host': 'attacker.example.org' }), undefined, config)).status, 403);
  }
  assert.equal((await api.handleAgentsRequest(request('GET', '/not-found', auth), undefined, config)).status, 404);
  console.log('PASS rebuilt API/worker bundle imports with sockets blocked, handler health/auth/browser/owner boundaries; start functions deliberately uncalled');
  const { validateDatabaseFacts } = await importRelease('db-check.mjs');
  const expected = JSON.parse(fs.readFileSync(path.join(release, 'database-expectations.json'), 'utf8'));
  const facts = { identity: { database: DATABASE, role: 'pairfi_terminal_agents', address: '127.0.0.1', port: 5432, readonly: 'on' },
    tables: expected.tables, ledger: expected.migrations.map(row => ({ migration_name: row.name, checksum: row.sha256, finished_at: 'fixture', rolled_back_at: null })),
    index: { indisunique: true, indisvalid: true, indisready: true, definition: 'CREATE UNIQUE INDEX "AgentRun_one_running_per_agent" ON public."AgentRun" USING btree ("agentId") WHERE (status = \'RUNNING\'::text)', predicate: "(status = 'RUNNING'::text)" } };
  validateDatabaseFacts(facts, expected);
  for (const key of ['indisunique', 'indisvalid', 'indisready']) assert.throws(() => validateDatabaseFacts({ ...facts, index: { ...facts.index, [key]: false } }, expected));
  assert.throws(() => validateDatabaseFacts({ ...facts, index: { ...facts.index, predicate: "(status <> 'RUNNING'::text)" } }, expected));
  assert.throws(() => validateDatabaseFacts({ ...facts, ledger: facts.ledger.slice(1) }, expected));
  assert.throws(() => validateDatabaseFacts({ ...facts, tables: facts.tables.slice(1) }, expected));
  console.log('PASS read-only DB verifier fixtures: table inventory, ledger checksums and valid unique partial overlap index');
}
