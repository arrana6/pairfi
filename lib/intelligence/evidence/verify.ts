import type { ActivitySnapshot, GatePolicy, IndexedSwap, MarketKey } from "./types";
import { DEFAULT_POLICY } from "./health";
import { parseNonNegativeInteger } from "./decimal";

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export const swapEvidenceId = (swap: IndexedSwap): string =>
  [swap.proof.chainId, swap.proof.venueId, swap.proof.poolId.toLowerCase(), swap.proof.transactionHash.toLowerCase(), swap.proof.logIndex].join(":");

export function isValidMarket(key: MarketKey): boolean {
  return (
    key.chainId === 4663 &&
    (key.venueId === "uniswap-v2" || key.venueId === "uniswap-v4") &&
    (key.venueId === "uniswap-v2" ? ADDRESS.test(key.poolId) : HASH.test(key.poolId))
  );
}

export function validateSnapshot(snapshot: ActivitySnapshot, nowMs: number, policy: Readonly<GatePolicy> = DEFAULT_POLICY): void {
  if (!isValidMarket(snapshot.market)) throw new Error("Unsupported or invalid market identity");
  const { current, previous } = snapshot;
  for (const window of [current, previous]) {
    if (!Number.isSafeInteger(window.startMs) || !Number.isSafeInteger(window.endMs) || window.startMs >= window.endMs) {
      throw new Error("Invalid time window");
    }
  }
  if (previous.endMs !== current.startMs || current.endMs > nowMs + policy.maxFutureTimestampSkewMs) {
    throw new Error("Noncontiguous or future investigation windows");
  }
  if (current.endMs < nowMs - policy.maxWindowEndAgeMs) throw new Error("Investigation window is too old for a current-market report");
  if (current.endMs - current.startMs !== previous.endMs - previous.startMs) throw new Error("Comparison windows have unequal duration");
  if (snapshot.swaps.length > policy.maxRecords) throw new Error("Too many swaps for bounded verification");
  if (!snapshot.checkpoint) throw new Error("Missing checkpoint");
  const seen = new Set<string>();
  for (const swap of snapshot.swaps) {
    const proof = swap.proof;
    if (
      proof.chainId !== snapshot.market.chainId ||
      proof.venueId !== snapshot.market.venueId ||
      proof.poolId.toLowerCase() !== snapshot.market.poolId.toLowerCase()
    ) {
      throw new Error("Swap proof market mismatch");
    }
    if (
      !HASH.test(proof.transactionHash) ||
      !HASH.test(proof.blockHash) ||
      !Number.isSafeInteger(proof.blockNumber) ||
      proof.blockNumber < 0 ||
      !Number.isSafeInteger(proof.logIndex) ||
      proof.logIndex < 0 ||
      proof.blockNumber > snapshot.checkpoint.lastIndexedBlock
    ) {
      throw new Error("Invalid swap on-chain proof");
    }
    if (!ADDRESS.test(swap.quoteToken) || !Number.isSafeInteger(swap.quoteDecimals) || swap.quoteDecimals < 0 || swap.quoteDecimals > 36) {
      throw new Error("Invalid quote token metadata");
    }
    if (parseNonNegativeInteger(swap.amountQuoteRaw) === null) throw new Error("Invalid quote volume amount");
    if (!Number.isSafeInteger(swap.timestampMs) || swap.timestampMs < previous.startMs || swap.timestampMs >= current.endMs) {
      throw new Error("Swap outside requested windows");
    }
    const id = swapEvidenceId(swap);
    if (seen.has(id)) throw new Error("Duplicate swap evidence");
    seen.add(id);
  }
  if (snapshot.swaps.length > 0) {
    const first = snapshot.swaps[0]!;
    for (const swap of snapshot.swaps) {
      if (swap.quoteToken.toLowerCase() !== first.quoteToken.toLowerCase() || swap.quoteDecimals !== first.quoteDecimals) {
        throw new Error("Cannot aggregate differing quote assets or decimals");
      }
    }
  }
}

export function validateEvidenceConsistency(snapshot: ActivitySnapshot): string[] {
  const issues: string[] = [];
  if (snapshot.hasHistoryGap) issues.push("Indexer reports a history gap");
  if (snapshot.current.coverage !== "complete" || snapshot.previous.coverage !== "complete") {
    issues.push("Historical coverage is not complete for both windows");
  }
  return issues;
}
