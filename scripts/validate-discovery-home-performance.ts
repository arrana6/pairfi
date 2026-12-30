/** Local PostgreSQL only. Temporary fixtures roll back; no deployed DB writes.
 * PAIRFI_API_DB_CONFIG must name pairfi_discovery_fixture on loopback:5432.
 * Run with: node --import tsx scripts/validate-discovery-home-performance.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { home } from './discovery-api/queries';
import { homePoolsQuery } from './discovery-api/home-pools';
import { metricWindow } from '@/lib/discovery/rolling-metrics';
import { USDG_ADDRESS } from '@/lib/discovery/constants';

async function main() {
// Match the deployed Node runtime when pg reads timestamp-without-time-zone.
process.env.TZ = 'UTC';
const config = JSON.parse(readFileSync(process.env.PAIRFI_API_DB_CONFIG!, 'utf8'));
assert.equal(config.database, 'pairfi_discovery_fixture', 'Use the disposable fixture DB');
const pool = new Pool({ ...config, host: '127.0.0.1', port: 5432, max: 1,
  options: '-c statement_timeout=3500 -c work_mem=1MB -c max_parallel_workers_per_gather=0 -c timezone=UTC' });
const db = await pool.connect();
const now = new Date();
const { start, end } = metricWindow(now);
const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const aid = (n: number) => `4663:${address(n)}`;
const quote = `4663:${USDG_ADDRESS.toLowerCase()}`;
const key = (n: number, venue: string, chain = 4663) => `${chain}:${venue}:0x${n.toString(16).padStart(venue === 'uniswap-v4' ? 64 : 40, '0')}`;
const fixtureRows: Record<string, unknown>[] = [];
let passed = 0;
function pass(name: string) { passed++; console.log(`PASS ${name}`); }
async function insert(table: string, record: Record<string, unknown>) {
  const columns = Object.keys(record);
  await db.query(`INSERT INTO "${table}" (${columns.map(c => `"${c}"`).join(',')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(record));
}
async function market(n: number, base: string, quoteId: string, venue: string, extra: Record<string, unknown> = {}) {
  const id = key(n, venue, Number(extra.chainId ?? 4663));
  const record = { id, marketKey: id, chainId: 4663, venueId: venue, venueRowId: `4663:${venue}`,
    poolId: id.split(':')[2], baseAssetId: base, quoteAssetId: quoteId, currency0: base.split(':')[1], currency1: quoteId.split(':')[1],
    createdBlock: n, createdAt: new Date(now.getTime() - n * 1000), discoveredAt: now, updatedAt: now,
    status: 'active', classification: 'external', tradeCount: 1, lastSwapAt: new Date(now.getTime() - n * 1000),
    liquidityUsd: null, metricsSince: null, ...extra };
  fixtureRows.push(record); await insert('DiscoveredMarket', record); return id;
}
try {
  await db.query('BEGIN');
  for (const table of ['DiscoveredMarket', 'DiscoveredAsset', 'MarketVenue', 'DiscoveryMetricBucket', 'DiscoveryMetricCursor', 'DiscoveredCandle', 'LiquiditySnapshot']) {
    await db.query(`CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING ALL) ON COMMIT DROP`);
  }
  for (const venue of ['uniswap-v2', 'uniswap-v4']) await insert('MarketVenue', { id: `4663:${venue}`, venueId: venue,
    name: venue, protocol: 'uniswap', chainId: 4663, factory: address(999), version: venue.slice(-2), updatedAt: now });
  for (const id of [quote, ...Array.from({ length: 75 }, (_, i) => aid(i + 1))]) await insert('DiscoveredAsset', {
    id, chainId: 4663, address: id.split(':')[1], normalizedAddress: id.split(':')[1], symbol: id.slice(-6), decimals: 18,
    firstSeenBlock: 1, firstSeenAt: now, source: 'fixture', metadataStatus: 'verified', updatedAt: now });
  for (let i = 1; i <= 70; i++) {
    await market(i * 10, aid(i), quote, 'uniswap-v2', { liquidityUsd: 100 + i });
    await market(i * 10 + 1, aid(i), quote, 'uniswap-v4', { liquidityUsd: 50 });
    await market(i * 10 + 2, aid(i), quote, 'uniswap-v4', { liquidityUsd: 40 });
  }
  // Different quote, reversed orientation, and a same-assets wrong-chain decoy.
  await market(1001, aid(1), aid(73), 'uniswap-v4');
  await market(1002, quote, aid(1), 'uniswap-v4');
  await market(1003, aid(1), quote, 'uniswap-v4', { chainId: 46630, liquidityUsd: 999999 });
  await market(1007, aid(1), quote, 'uniswap-v4', { createdAt: new Date(now.getTime() - 8 * 86400000) });
  // Complete volume wins a liquidity tie; incomplete volume must not win.
  const volumeWinner = await market(1004, aid(71), quote, 'uniswap-v4', { metricsSince: start, liquidityUsd: 5 });
  const lowerVolume = await market(1005, aid(71), quote, 'uniswap-v4', { metricsSince: start, liquidityUsd: 5 });
  const incomplete = await market(1006, aid(71), quote, 'uniswap-v4', { liquidityUsd: 5 });
  await insert('DiscoveryMetricCursor', { id: '4663:uniswap-v4', lastBlock: 1, since: start, through: end });
  for (const [id, amount] of [[volumeWinner, 200], [lowerVolume, 100], [incomplete, 10000]] as const) await insert('DiscoveryMetricBucket', {
    marketId: id, openTime: start, quoteAmount: amount, trades: 1, buys: 1, sells: 0 });

  for (const venue of ['all', 'uniswap-v2', 'uniswap-v4']) {
    const ids = [key(10, 'uniswap-v2'), key(20, 'uniswap-v2'), volumeWinner];
    const q = homePoolsQuery(ids, venue, now);
    const rows = (await db.query(q.text, q.values)).rows;
    for (const row of rows) {
      const peers = fixtureRows.filter(p => p.chainId === 4663 && p.baseAssetId === row.baseAssetId && p.quoteAssetId === row.quoteAssetId && (venue === 'all' || p.venueId === venue));
      assert.equal(row.poolCount, peers.length);
      assert.ok(row.poolCount > 0);
      assert.equal(row.chainId, 4663);
    }
    const first = rows.find(r => r.representativeId === ids[0]);
    assert.equal(first.poolCount, venue === 'all' ? 4 : venue === 'uniswap-v2' ? 1 : 3);
    assert.equal(first.id, key(venue === 'uniswap-v4' ? 11 : 10, venue === 'uniswap-v4' ? 'uniswap-v4' : 'uniswap-v2'));
    if (venue !== 'uniswap-v2') assert.equal(rows.find(r => r.representativeId === volumeWinner).id, volumeWinner);
    pass(`exact count, canonical pool, protocol and chain partition: ${venue}`);
  }
  const empty = homePoolsQuery([], 'all', now);
  assert.equal((await db.query(empty.text, empty.values)).rowCount, 0);
  pass('empty page has no invented pool counts');

  for (const venue of ['all', 'uniswap-v2', 'uniswap-v4']) {
    const returned: string[] = [];
    let offset: number | null = 0;
    do {
      const page = await home(db, { board: 'all', venue, offset, limit: 25 });
      assert.equal(page.count, null); assert.equal(page.discoveryCount, null);
      for (const row of page.markets) {
        assert.ok(row && 'chainId' in row); assert.equal(row.chainId, 4663);
        assert.match(row.id, /^discovery:4663:uniswap-v[24]:0x[0-9a-f]+$/);
        if (venue !== 'all') assert.equal(row.venueId, venue);
        returned.push(row.id);
      }
      assert.ok(page.markets.length <= 25);
      assert.ok(page.nextOffset === null || page.nextOffset > offset);
      offset = page.nextOffset;
    } while (offset !== null);
    assert.equal(returned.length, new Set(returned).size);
    assert.equal(returned.length, venue === 'uniswap-v2' ? 70 : 73);
    assert.equal(returned[0], `discovery:${key(venue === 'uniswap-v4' ? 11 : 10, venue === 'uniswap-v4' ? 'uniswap-v4' : 'uniswap-v2')}`);
    pass(`ranking and complete pagination without duplicates: ${venue}`);
  }
  for (const board of ['new', 'liquidity', 'volume', 'trending']) {
    const page = await home(db, { board, venue: 'all', limit: 25 });
    assert.equal(page.markets.length, 25);
    assert.equal(new Set(page.markets.map(r => r!.id)).size, 25);
    pass(`${board} first page with exact peer counts`);
  }
  const newPage = await home(db, { board: 'new', venue: 'all', limit: 50 });
  const firstPair = newPage.markets.find(r => r && 'base' in r && r.base.address === address(1) && r.quote.address === USDG_ADDRESS.toLowerCase());
  assert.ok(firstPair && 'poolCount' in firstPair);
  assert.equal(firstPair.poolCount, 4, 'New-board pool count includes older peers, as before');
  pass('new board preserves all-age peer-count semantics');
  // No count fallback if a selected representative disappears or cannot hydrate.
  const original = db.query.bind(db);
  db.query = (async (...args: Parameters<typeof db.query>) => {
    if (String(args[0]).includes('"poolCount"')) return { rows: [], rowCount: 0 };
    return original(...args);
  }) as typeof db.query;
  await assert.rejects(() => home(db, { venue: 'all', limit: 1 }), /discovery_home_pools_unavailable/);
  db.query = original;
  pass('missing count fails explicitly instead of becoming one or zero');
  console.log(JSON.stringify({ classification: 'FIXTURE', passed, failed: 0, statementTimeoutMs: 3500 }));
} finally {
  await db.query('ROLLBACK'); db.release(); await pool.end();
}
}
main().catch(error => { console.error(error); process.exitCode = 1; });
