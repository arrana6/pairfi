import { investigateSnapshot } from '../src/index.js';
import type { ActivitySnapshot } from '../src/index.js';

// Entirely fictional fixture — not current Robinhood Chain prices, trades or state.
const now = Date.UTC(2026, 10, 23, 6, 0, 0);
const market = { chainId: 4663 as const, venueId: 'uniswap-v2' as const, poolId: `0x${'a'.repeat(40)}` };
const snapshot: ActivitySnapshot = {
  market,
  checkpoint: { chainId: 4663, venueId: 'uniswap-v2', lastIndexedBlock: 10000,
    checkpointUpdatedAtMs: now - 10_000, safeHeadBlock: 10005, safeHeadObservedAtMs: now - 8_000 },
  current: { startMs: now - 3_600_000, endMs: now, coverage: 'complete' },
  previous: { startMs: now - 7_200_000, endMs: now - 3_600_000, coverage: 'complete' },
  hasHistoryGap: false,
  swaps: [
    { proof: { ...market, blockNumber: 9980, blockHash: `0x${'b'.repeat(64)}`,
      transactionHash: `0x${'1'.repeat(64)}`, logIndex: 0 },
      timestampMs: now - 5_000_000, quoteToken: `0x${'c'.repeat(40)}`, quoteDecimals: 6, amountQuoteRaw: '2000000' },
    { proof: { ...market, blockNumber: 9990, blockHash: `0x${'b'.repeat(64)}`,
      transactionHash: `0x${'2'.repeat(64)}`, logIndex: 1 },
      timestampMs: now - 900_000, quoteToken: `0x${'c'.repeat(40)}`, quoteDecimals: 6, amountQuoteRaw: '3000000' },
  ],
};
process.stdout.write('FICTIONAL TEST FIXTURE (not real PairFi data):\n');
process.stdout.write(JSON.stringify(investigateSnapshot(snapshot, now), null, 2) + '\n');
