import type { ActivitySnapshot, EvidenceRecord, Finding, IndexedSwap } from "./types";
import { swapEvidenceId } from "./verify";
import { changeBps, formatScaled } from "./decimal";

function sumRaw(swaps: IndexedSwap[]): bigint {
  return swaps.reduce((sum, swap) => sum + BigInt(swap.amountQuoteRaw), 0n);
}

function isIn(startMs: number, endMs: number, timestampMs: number): boolean {
  return timestampMs >= startMs && timestampMs < endMs;
}

export function deriveActivity(snapshot: ActivitySnapshot): { evidence: EvidenceRecord[]; findings: Finding[] } {
  const currentSwaps = snapshot.swaps.filter((swap) => isIn(snapshot.current.startMs, snapshot.current.endMs, swap.timestampMs));
  const previousSwaps = snapshot.swaps.filter((swap) => isIn(snapshot.previous.startMs, snapshot.previous.endMs, swap.timestampMs));
  const evidence: EvidenceRecord[] = snapshot.swaps.map((swap) => ({
    id: swapEvidenceId(swap),
    category: "onchain-swap",
    market: snapshot.market,
    observedAtMs: swap.timestampMs,
    source: {
      chainId: swap.proof.chainId,
      blockNumber: swap.proof.blockNumber,
      blockHash: swap.proof.blockHash,
      txHash: swap.proof.transactionHash,
      logIndex: swap.proof.logIndex,
    },
    description: "Decoded absolute quote-asset swap amount. Trader attribution is not inferred.",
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
  const currentVolume = formatScaled(currentRaw, decimals);
  const previousVolume = formatScaled(previousRaw, decimals);
  const basis = changeBps(currentRaw, previousRaw);
  const calcId = `calc:${snapshot.market.chainId}:${snapshot.market.venueId}:${snapshot.market.poolId.toLowerCase()}:${snapshot.current.startMs}:${snapshot.current.endMs}:quote-volume`;
  evidence.push({
    id: calcId,
    category: "deterministic-calculation",
    market: snapshot.market,
    observedAtMs: snapshot.current.endMs,
    source: { chainId: snapshot.market.chainId, name: "absolute-quote-sum" },
    description: "Sum of venue-decoded absolute quote-token amounts for equal-duration windows",
    data: {
      formula: "sum(amountQuoteRaw) / 10^quoteDecimals",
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
    kind: "swap-activity",
    status: "VERIFIED",
    classification: "calculation",
    statement: `${currentSwaps.length} indexed swaps in the selected window (previous comparable window: ${previousSwaps.length}).`,
    evidenceIds: [calcId, ...currentSwaps.map(swapEvidenceId), ...previousSwaps.map(swapEvidenceId)],
    calculations: { currentSwaps: currentSwaps.length, previousSwaps: previousSwaps.length },
    limitations: ["This measures indexed swaps, not unique buyers or sellers."],
  };
  const quoteFinding: Finding = {
    id: `${calcId}:comparison`,
    kind: "quote-volume-change",
    status: previousRaw > 0n && quoteToken ? "VERIFIED" : "WITHHELD",
    classification: previousRaw > 0n && quoteToken ? "calculation" : "unavailable",
    statement:
      previousRaw > 0n && quoteToken
        ? `Quote-token volume is ${currentVolume} in the current window and ${previousVolume} in the previous window.`
        : "Cannot compute a meaningful quote-volume percentage change without a nonzero previous-window volume and a known quote token.",
    evidenceIds: [calcId, ...snapshot.swaps.map(swapEvidenceId)],
    calculations: {
      currentQuoteVolume: currentVolume,
      previousQuoteVolume: previousVolume,
      quoteToken,
      changeBps: basis === null ? null : basis.toString(),
    },
    limitations: ["Volume is denominated in the quote token, not USD.", "No wallet ownership, price forecast, or trade instruction is inferred."],
  };
  return { evidence, findings: [countFinding, quoteFinding] };
}

export function auditActivityCalculations(snapshot: ActivitySnapshot, findings: Finding[]): string | null {
  const derived = deriveActivity(snapshot);
  for (const finding of findings) {
    const expected = derived.findings.find((item) => item.kind === finding.kind);
    if (!expected) return `Missing expected ${finding.kind} calculation`;
    if (finding.kind === "swap-activity" && finding.calculations.currentSwaps !== expected.calculations.currentSwaps) {
      return "Swap count does not match the evidence";
    }
    if (finding.kind === "quote-volume-change" && finding.calculations.changeBps !== expected.calculations.changeBps) {
      return "Quote-volume change does not match the evidence";
    }
  }
  const evidenceIds = new Set(derived.evidence.map((record) => record.id));
  if (findings.some((finding) => finding.evidenceIds.some((id) => !evidenceIds.has(id)))) return "Finding references missing evidence";
  return null;
}
