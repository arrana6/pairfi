import assert from 'node:assert/strict';
import { credentialConfig, DATABASE } from './config.mjs';
try {
  const config = credentialConfig();
  const get = (path, headers = {}) => fetch(`http://127.0.0.1:4194${path}`, { headers, redirect: 'error', signal: AbortSignal.timeout(5000) });
  const response = await get('/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: 'pairfi-agents', database: DATABASE });
  assert.equal((await get('/api/agents/definitions')).status, 401);
  assert.equal((await get('/api/agents/definitions', { authorization: 'Bearer wrong' })).status, 401);
  const auth = { authorization: `Bearer ${config.PAIRFI_AGENTS_API_TOKEN}`, 'x-pairfi-preview-host': config.PAIRFI_AGENTS_PREVIEW_HOST };
  assert.equal((await get('/api/agents/definitions', { ...auth, origin: 'https://browser.invalid' })).status, 403);
  // Correct service token without forwarded authenticated ownership must not gain access.
  assert.equal((await get('/api/agents/definitions', auth)).status, 401);
  console.log('PASS API health, DB target, missing/wrong bearer, browser rejection and owner boundary');
} catch { console.error('FAIL API health/auth verification; credentials suppressed.'); process.exitCode = 1; }
