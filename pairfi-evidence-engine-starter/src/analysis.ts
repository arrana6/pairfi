import type { ActivitySnapshot, EvidenceRecord, Finding, IndexedSwap } from './types.js';
import { swapEvidenceId } from './verify.js';

function sumRaw(swaps: IndexedSwap[]): bigint {
  return swaps.reduce((sum, swap) => sum + BigInt(swap.amountQuoteRaw), 0n);
}

function toUnits(value: bigint, decimals: number): string {
  if (decimals === 0) return value.toString();
  const str = value.toString().padStart(decimals + 1, '0');
  const whole = str.slice(0, -decimals);
  const fraction = str.slice(-decimals).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

function isIn(startMs: number, endMs: number, timestampMs: number): boolean {
  return timestampMs >= startMs && timestampMs < endMs;
}

/** Derive calculations using BigInt; avoids precision loss in raw token amounts. */
export function deriveActivity(snapshot: ActivitySnapshot): { evidence: EvidenceRecord[]; findings: Finding[] } {
  const currentSwaps = snapshot.swaps.filter(s => isIn(snapshot.current.startMs, snapshot.current.endMs, s.timestampMs));
  const previousSwaps = snapshot.swaps.filter(s => isIn(snapshot.previous.startMs, snapshot.previous.endMs, s.timestampMs));
  const evidence: EvidenceRecord[] = snapshot.swaps.map(swap => ({
    id: swapEvidenceId(swap),
    category: 'onchain-swap',
    market: snapshot.market,
    observedAtMs: swap.timestampMs,
    source: {
      chainId: swap.proof.chainId,
      blockNumber: swap.proof.blockNumber,
      blockHash: swap.proof.blockHash,
      txHash: swap.proof.transactionHash,
      logIndex: swap.proof.logIndex,
    },
    description: 'Decoded quote-asset swap activity; trader attribution not inferred',
    data: {
      quoteToken: swap.quoteToken,
      quoteDecimals: swap.quoteDecimals,
      quoteAmountRaw: swap.amountQuoteRaw,
    },
  }));
  const currentRaw = sumRaw(currentSwaps);
  const previousRaw = sumRaw(previousSwaps);
  const decimals = snapshot.swaps[0]?.quoteDecimals ?? 0;
  const quoteToken = snapshot.swaps[0]?.quoteToken ?? null;
  const currentVolume = toUnits(currentRaw, decimals);
  const previousVolume = toUnits(previousRaw, decimals);

  const calcId = `calc:${snapshot.market.chainId}:${snapshot.market.venueId}:${snapshot.market.poolId.toLowerCase()}:${snapshot.current.startMs}:${snapshot.current.endMs}:quote-volume`;
  evidence.push({
    id: calcId,
    category: 'deterministic-calculation',
    market: snapshot.market,
    observedAtMs: snapshot.current.endMs,
    source: { chainId: snapshot.market.chainId },
    description: 'Sum of venue-decoded absolute quote-token swap amounts for equal-duration windows',
    data: {
      formula: 'sum(amountQuoteRaw) / 10^quoteDecimals',
      currentQuoteVolume: currentVolume,
      previousQuoteVolume: previousVolume,
      currentSwapCount: currentSwaps.length,
      previousSwapCount: previousSwaps.length,
      quoteToken,
      currentStartMs: snapshot.current.startMs,
      currentEndMs: snapshot.current.endMs,
      previousStartMs: snapshot.previous.startMs,
      previousEndMs: snapshot.previous.endMs,
    },
  });

  const countFinding: Finding = {
    id: `${calcId}:activity`,
    kind: 'swap-activity',
    status: 'VERIFIED',
    statement: `${currentSwaps.length} indexed swaps in the selected window (previous comparable window: ${previousSwaps.length}).`,
    evidenceIds: [calcId, ...currentSwaps.map(swapEvidenceId), ...previousSwaps.map(swapEvidenceId)],
    calculations: { currentSwaps: currentSwaps.length, previousSwaps: previousSwaps.length },
    limitations: ['This measures indexed swaps, not unique buyers or sellers.'],
  };

  const quoteFinding: Finding = {
    id: `${calcId}:comparison`,
    kind: 'quote-volume-change',
    status: previousRaw > 0n && quoteToken ? 'VERIFIED' : 'WITHHELD',
    statement: previousRaw > 0n && quoteToken
      ? 'Quote-asset volume comparison computed from source swaps; inspect the supporting calculation.'
      : 'Cannot compute a meaningful quote-volume percentage change without a nonzero previous-window volume and a known quote token.',
    evidenceIds: [calcId, ...snapshot.swaps.map(swapEvidenceId)],
    calculations: {
      currentQuoteVolume: currentVolume,
      previousQuoteVolume: previousVolume,
      quoteToken,
      // integer basis points, rounding toward zero; direct integer math avoids float precision loss
      changeBps: previousRaw > 0n ? ((currentRaw - previousRaw) * 10_000n / previousRaw).toString() : null,
    },
    limitations: ['Volume is denominated in the quote token, not USD.', 'No wallet ownership, price trend, or trade recommendation is inferred.'],
  };
  return { evidence, findings: [countFinding, quoteFinding] };
}
