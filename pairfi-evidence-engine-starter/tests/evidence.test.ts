import test from 'node:test';
import assert from 'node:assert/strict';
import { assessIndexerHealth, investigateSnapshot, investigateMarket } from '../src/index.js';
import type { ActivitySnapshot, IndexedSwap, MarketKey } from '../src/index.js';

const market: MarketKey = { chainId: 4663, venueId: 'uniswap-v2', poolId: `0x${'a'.repeat(40)}` };
const now = 1_800_000_000_000;
const start = now - 60 * 60_000;
const earlier = start - 60 * 60_000;

function swap(idx: number, timestampMs: number, amountQuoteRaw = '1000000'): IndexedSwap {
  return {
    proof: {
      chainId: 4663, venueId: 'uniswap-v2', poolId: market.poolId,
      blockNumber: 900, blockHash: `0x${'b'.repeat(64)}`,
      transactionHash: `0x${idx.toString(16).padStart(64, '0')}`, logIndex: idx,
    },
    timestampMs, quoteToken: `0x${'c'.repeat(40)}`, quoteDecimals: 6, amountQuoteRaw,
  };
}

function fixture(): ActivitySnapshot {
  return {
    market: { ...market },
    checkpoint: { chainId: 4663, venueId: 'uniswap-v2', lastIndexedBlock: 980,
      checkpointUpdatedAtMs: now - 10_000, safeHeadBlock: 985, safeHeadObservedAtMs: now - 10_000 },
    current: { startMs: start, endMs: now, coverage: 'complete' },
    previous: { startMs: earlier, endMs: start, coverage: 'complete' },
    hasHistoryGap: false,
    swaps: [swap(1, earlier + 2000), swap(2, start + 2000, '2000000'), swap(3, start + 3000, '3000000')],
  };
}

test('report contains reproducible quote-volume calculation and existing evidence references', () => {
  const report = investigateSnapshot(fixture(), now);
  assert.equal(report.status, 'COMPLETED');
  assert.equal(report.executionAllowed, false);
  assert.equal(report.health.status, 'HEALTHY');
  const calc = report.evidence.find(e => e.category === 'deterministic-calculation');
  assert.ok(calc);
  assert.equal(calc.data.currentQuoteVolume, '5');
  assert.equal(calc.data.previousQuoteVolume, '1');
  const comparison = report.findings.find(f => f.kind === 'quote-volume-change');
  assert.ok(comparison);
  assert.equal(comparison.status, 'VERIFIED');
  assert.equal(comparison.calculations.changeBps, '40000');
  const evidenceIds = new Set(report.evidence.map(e => e.id));
  assert.ok(report.findings.every(f => f.evidenceIds.every(id => evidenceIds.has(id))));
});

test('indexer 16 hours stale blocks findings', () => {
  const data = fixture();
  data.checkpoint!.checkpointUpdatedAtMs = now - 16 * 3_600_000;
  const report = investigateSnapshot(data, now);
  assert.equal(report.status, 'BLOCKED');
  assert.equal(report.health.status, 'STALE');
  assert.equal(report.findings.length, 0);
});

test('recent checkpoint but missing safe head is UNKNOWN, never HEALTHY', () => {
  const data = fixture();
  data.checkpoint!.safeHeadBlock = null;
  assert.equal(assessIndexerHealth(market, data.checkpoint, now).status, 'UNKNOWN');
  assert.equal(investigateSnapshot(data, now).status, 'BLOCKED');
});

test('recent checkpoint but behind safe head is LAGGING', () => {
  const data = fixture();
  data.checkpoint!.safeHeadBlock = 10_000;
  assert.equal(investigateSnapshot(data, now).health.status, 'LAGGING');
});

test('absence of recent trades does not mean stale indexer', () => {
  const data = fixture();
  data.swaps = [swap(7, earlier + 1_000)];
  const report = investigateSnapshot(data, now);
  assert.equal(report.health.status, 'HEALTHY');
  assert.equal(report.status, 'COMPLETED');
  assert.equal(report.findings.find(f => f.kind === 'swap-activity')?.calculations.currentSwaps, 0);
});

test('missing source coverage is not treated as zero volume', () => {
  const data = fixture();
  data.current.coverage = 'unknown';
  const report = investigateSnapshot(data, now);
  assert.equal(report.status, 'BLOCKED');
  assert.equal(report.findings.length, 0);
});

test('indexer history gap blocks report', () => {
  const data = fixture();
  data.hasHistoryGap = true;
  assert.equal(investigateSnapshot(data, now).status, 'BLOCKED');
});

test('duplicate transaction/log evidence blocks findings', () => {
  const data = fixture();
  data.swaps.push(data.swaps[0]!);
  assert.match(investigateSnapshot(data, now).warnings.join(' '), /Duplicate swap evidence/);
});

test('wrong market, malformed proof or mixed quotes blocks findings', () => {
  const data = fixture();
  data.swaps[0]!.proof.transactionHash = 'broken';
  assert.equal(investigateSnapshot(data, now).status, 'BLOCKED');
  const another = fixture();
  another.swaps[0]!.quoteToken = `0x${'d'.repeat(40)}`;
  assert.equal(investigateSnapshot(another, now).status, 'BLOCKED');
  const unsupported = fixture();
  unsupported.market.poolId = 'not-a-pool';
  assert.equal(investigateSnapshot(unsupported, now).status, 'BLOCKED');
});

test('zero previous-window volume WITHHOLDS percentage comparison', () => {
  const data = fixture();
  data.swaps = data.swaps.filter(s => s.timestampMs >= start);
  const report = investigateSnapshot(data, now);
  assert.equal(report.status, 'COMPLETED');
  assert.equal(report.findings.find(f => f.kind === 'quote-volume-change')?.status, 'WITHHELD');
});

test('provider exception fails closed without exposing secrets', async () => {
  const report = await investigateMarket(market, { getActivitySnapshot: async () => { throw new Error('upstream unavailable'); } }, now);
  assert.equal(report.status, 'BLOCKED');
  assert.equal(report.executionAllowed, false);
  assert.equal(report.health.status, 'UNKNOWN');
});

test('provider returned a different market fails closed', async () => {
  const report = await investigateMarket(market, {
    getActivitySnapshot: async () => ({ ...fixture(), market: { ...market, poolId: `0x${'d'.repeat(40)}` } }),
  }, now);
  assert.equal(report.status, 'BLOCKED');
});

test('old but complete historical window cannot masquerade as current', () => {
  const data = fixture();
  const shiftMs = 24 * 3_600_000;
  data.current.startMs -= shiftMs;
  data.current.endMs -= shiftMs;
  data.previous.startMs -= shiftMs;
  data.previous.endMs -= shiftMs;
  data.swaps = data.swaps.map(s => ({ ...s, timestampMs: s.timestampMs - shiftMs }));
  const report = investigateSnapshot(data, now);
  assert.equal(report.status, 'BLOCKED');
  assert.match(report.warnings.join(' '), /too old/);
});

test('live research cannot accidentally use testnet market identity', () => {
  const data = fixture();
  // Testnet 46630 intentionally unsupported in this mainnet Discovery MVP.
  data.market.chainId = 46630 as 4663;
  const report = investigateSnapshot(data, now);
  assert.equal(report.status, 'BLOCKED');
});
