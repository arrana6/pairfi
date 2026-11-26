import type { ActivitySnapshot, GatePolicy, IndexedSwap, MarketKey } from './types.js';
import { DEFAULT_POLICY } from './health.js';

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const V2POOL = ADDRESS;
const V4POOL = HASH;

export const swapEvidenceId = (swap: IndexedSwap): string => [
  swap.proof.chainId, swap.proof.venueId, swap.proof.poolId.toLowerCase(),
  swap.proof.transactionHash.toLowerCase(), swap.proof.logIndex,
].join(':');

function isValidMarket(key: MarketKey): boolean {
  return key.chainId === 4663 &&
    (key.venueId === 'uniswap-v2' || key.venueId === 'uniswap-v4') &&
    (key.venueId === 'uniswap-v2' ? V2POOL.test(key.poolId) : V4POOL.test(key.poolId));
}

/** Throws on untrustworthy input. Caller must convert exceptions to BLOCKED. */
export function validateSnapshot(snapshot: ActivitySnapshot, nowMs: number, policy: Readonly<GatePolicy> = DEFAULT_POLICY): void {
  if (!isValidMarket(snapshot.market)) throw new Error('Unsupported or invalid market identity');
  const { current, previous } = snapshot;
  for (const window of [current, previous]) {
    if (!Number.isSafeInteger(window.startMs) || !Number.isSafeInteger(window.endMs) || window.startMs >= window.endMs) throw new Error('Invalid time window');
  }
  if (previous.endMs !== current.startMs || current.endMs > nowMs + policy.maxFutureTimestampSkewMs) {
    throw new Error('Noncontiguous or future investigation windows');
  }
  // This version provides *current* investigations only. Historical replay will require a separate mode.
  if (current.endMs < nowMs - policy.maxWindowEndAgeMs) {
    throw new Error('Investigation window is too old for a current-market report');
  }
  if ((current.endMs - current.startMs) !== (previous.endMs - previous.startMs)) throw new Error('Comparison windows have unequal duration');
  if (snapshot.swaps.length > policy.maxRecords) throw new Error('Too many swaps for bounded verification');
  if (!snapshot.checkpoint) throw new Error('Missing checkpoint');
  const seen = new Set<string>();
  for (const swap of snapshot.swaps) {
    const p = swap.proof;
    if (p.chainId !== snapshot.market.chainId || p.venueId !== snapshot.market.venueId || p.poolId.toLowerCase() !== snapshot.market.poolId.toLowerCase()) {
      throw new Error('Swap proof market mismatch');
    }
    if (!HASH.test(p.transactionHash) || !HASH.test(p.blockHash) || !Number.isSafeInteger(p.blockNumber) || p.blockNumber < 0 ||
        !Number.isSafeInteger(p.logIndex) || p.logIndex < 0 || p.blockNumber > snapshot.checkpoint.lastIndexedBlock) {
      throw new Error('Invalid swap on-chain proof');
    }
    if (!ADDRESS.test(swap.quoteToken) || !Number.isSafeInteger(swap.quoteDecimals) || swap.quoteDecimals < 0 || swap.quoteDecimals > 36) {
      throw new Error('Invalid quote token metadata');
    }
    if (!/^\d+$/.test(swap.amountQuoteRaw) || BigInt(swap.amountQuoteRaw) < 0n || BigInt(swap.amountQuoteRaw) > (2n ** 256n) - 1n) {
      throw new Error('Invalid quote volume amount');
    }
    if (!Number.isSafeInteger(swap.timestampMs) || swap.timestampMs < previous.startMs || swap.timestampMs >= current.endMs) {
      throw new Error('Swap outside requested windows');
    }
    const id = swapEvidenceId(swap);
    if (seen.has(id)) throw new Error('Duplicate swap evidence');
    seen.add(id);
  }
  if (snapshot.swaps.length > 0) {
    const first = snapshot.swaps[0]!;
    for (const swap of snapshot.swaps) {
      if (swap.quoteToken.toLowerCase() !== first.quoteToken.toLowerCase() || swap.quoteDecimals !== first.quoteDecimals) {
        throw new Error('Cannot aggregate differing quote assets or decimals');
      }
    }
  }
}

export function validateEvidenceConsistency(snapshot: ActivitySnapshot): string[] {
  const issues: string[] = [];
  if (snapshot.hasHistoryGap) issues.push('Indexer reports a history gap');
  if (snapshot.current.coverage !== 'complete' || snapshot.previous.coverage !== 'complete') {
    issues.push('Historical coverage is not complete for both windows');
  }
  return issues;
}
