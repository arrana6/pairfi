/** Repeated local HTTP acceptance of the real Discovery server bundle.
 * Start that bundle with a disposable replay DB and a local test token first.
 * Usage: node --import tsx scripts/measure-discovery-home-performance.ts OUTPUT.json
 * Requires PAIRFI_HOME_PROBE_URL (loopback only), PAIRFI_API_TOKEN_FILE.
 * Captured source data is HISTORICAL REPLAY, never LIVE acceptance.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

async function main() {
  const target = new URL(process.env.PAIRFI_HOME_PROBE_URL!);
  assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname));
  const output = process.argv[2]; assert.ok(output, 'Output path required');
  const token = readFileSync(process.env.PAIRFI_API_TOKEN_FILE!, 'utf8').trim();
  const attempts: object[] = [];
  const times: number[] = [];
  let successes = 0;
  let timeouts = 0;
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    try {
      const response = await fetch(new URL('/home', target), {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ board: 'all', venue: 'all', limit: 25, offset: 0 }), signal: AbortSignal.timeout(6000),
      });
      const body = await response.json();
      const latencyMs = performance.now() - start; times.push(latencyMs);
      const markets: { id: string; chainId: number; venueId: string; poolCount: number; metricsAsOf: string | null }[] = body.markets ?? [];
      if (response.ok) {
        assert.equal(markets.length, 25); assert.equal(body.count, null); assert.equal(body.discoveryCount, null);
        assert.equal(new Set(markets.map(m => m.id)).size, markets.length);
        for (const m of markets) {
          assert.equal(m.chainId, 4663); assert.match(m.id, /^discovery:4663:uniswap-v[24]:0x[0-9a-f]+$/);
          assert.ok(Number.isInteger(m.poolCount) && m.poolCount > 0);
        }
        successes++;
      }
      if (response.status === 504) timeouts++;
      attempts.push({ request: i + 1, status: response.status, latencyMs, rowCount: markets.length,
        count: body.count ?? null, discoveryCount: body.discoveryCount ?? null, pairFiCount: body.pairFiCount ?? null,
        nextOffset: body.nextOffset ?? null, v2: markets.filter(m => m.venueId === 'uniswap-v2').length,
        v4: markets.filter(m => m.venueId === 'uniswap-v4').length, error: body.error ?? null,
        rows: markets.map(m => ({ id: m.id, poolCount: m.poolCount, metricsAsOf: m.metricsAsOf })) });
    } catch (error) {
      const latencyMs = performance.now() - start;
      if (times.length < i + 1) times.push(latencyMs);
      const name = error instanceof Error ? error.name : 'unknown';
      if (name === 'TimeoutError') timeouts++;
      attempts.push({ request: i + 1, status: null, latencyMs, rowCount: null, error: name,
        message: error instanceof Error ? error.message : String(error),
        cause: error instanceof Error && error.cause instanceof Error ? error.cause.message : null });
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  const summary = { classification: 'HISTORICAL REPLAY', requests: 20, successes, failures: 20 - successes,
    httpOrClientTimeouts: timeouts, p50Ms: (sorted[9] + sorted[10]) / 2, p95Ms: sorted[18], maxMs: sorted[19],
    retries: 0, upstreamHttpCallsPerRequest: 0, statementTimeoutMs: 3500 };
  writeFileSync(output, JSON.stringify({ capturedAt: new Date().toISOString(), summary, attempts }, null, 2) + '\n');
  console.log(JSON.stringify(summary));
  if (successes !== 20) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
