import assert from 'node:assert/strict';
import { nativeApiBase, loadNativeCatalog, nativeGet } from '../lib/agents/live/native-catalog';
import { oracleRead } from '../lib/discovery/remote';
import { listDiscoveryMarkets } from '../lib/discovery/queries';
import { agentsDatabaseUrl } from '../lib/agents/db';

async function main() {
  const saved = { ...process.env }, originalFetch = globalThis.fetch;
  const host = 'pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app';
  const seen: Array<{ url: URL; init?: RequestInit }> = [];
  try {
    process.env.PAIRFI_NATIVE_API_URL = 'https://native.fixture.example.org/';
    process.env.PAIRFI_NATIVE_API_TOKEN = 'fixture-native-'.repeat(4);
    process.env.PAIRFI_DISCOVERY_API_URL = 'https://discovery.fixture.example.org/';
    process.env.PAIRFI_DISCOVERY_API_TOKEN = 'fixture-discovery-'.repeat(4);
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input)); seen.push({ url, init });
      return Response.json(url.pathname === '/api/assets' ? { assets: [] } : { markets: [], nextCursor: null });
    };
    assert.equal((await loadNativeCatalog(host)).available, true);
    await oracleRead('markets?limit=1');
    assert.equal(seen.length, 3);
    for (const { url, init } of seen) {
      assert.equal(url.protocol, 'https:');
      assert.equal(init?.redirect, 'error');
      assert.ok(init?.signal);
      const headers = new Headers(init?.headers);
      assert.equal(headers.has('origin'), false);
      assert.equal(headers.get('authorization'), `Bearer ${url.hostname.startsWith('native.') ? process.env.PAIRFI_NATIVE_API_TOKEN : process.env.PAIRFI_DISCOVERY_API_TOKEN}`);
    }
    await assert.rejects(() => oracleRead('https://attacker.example.org/markets'), /origin/);
    await assert.rejects(() => nativeGet(nativeApiBase()!, 'https://attacker.example.org/api/markets', host, process.env), /origin/);
    globalThis.fetch = async () => { throw new Error('fixture outage'); };
    const missing = await loadNativeCatalog(host);
    assert.equal(missing.available, false); assert.deepEqual(missing.pairs, []);
    await assert.rejects(() => listDiscoveryMarkets({ chainId: 4663, limit: 1 }), /fixture outage/);
    globalThis.fetch = async () => new Response(null, { status: 302 });
    await assert.rejects(() => nativeGet(nativeApiBase()!, '/api/markets', host, process.env));
    await assert.rejects(() => oracleRead('markets'));
    process.env.VERCEL = '1';
    assert.throws(() => agentsDatabaseUrl(), /Hosted Preview/);
    delete process.env.PAIRFI_DISCOVERY_API_URL;
    await assert.rejects(() => listDiscoveryMarkets({ chainId: 4663, limit: 1 }), /not configured/);
    console.log('PASS HTTPS Native/Discovery fixtures, bearer headers, redirects, deadlines, origin protection, unavailable sources, no DB fallback and Preview isolation');
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
