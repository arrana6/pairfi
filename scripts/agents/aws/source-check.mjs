// FUTURE MANUAL ACCEPTANCE ONLY: real authenticated HTTPS reads. Never run in phase one.
import assert from 'node:assert/strict';
import { credentialConfig } from './config.mjs';
try {
  const config = credentialConfig();
  for (const source of ['NATIVE', 'DISCOVERY']) {
    const base = config[`PAIRFI_${source}_API_URL`];
    const route = source === 'NATIVE' ? '/api/markets?limit=1' : 'markets?chainId=4663&limit=1';
    const response = await fetch(new URL(route, base.endsWith('/') ? base : base + '/'), {
      headers: { authorization: `Bearer ${config[`PAIRFI_${source}_API_TOKEN`]}`, 'x-pairfi-preview-host': config.PAIRFI_AGENTS_PREVIEW_HOST },
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    assert.ok(Array.isArray((await response.json()).markets));
    console.log(`PASS authenticated ${source} HTTPS market read`);
  }
} catch { console.error('FAIL HTTPS source acceptance; response/credentials suppressed.'); process.exitCode = 1; }
