import type { ChartObservation, InvestigationBundle, MarketKey, ProofProgress } from "./types";
import { parseNonNegativeInteger } from "./decimal";
import { isValidMarket } from "./verify";
import { assessIndexedCoverage } from "./coverage";

const HASH = /^0x[0-9a-fA-F]{64}$/;

export interface CanonicalProofRecord {
  txHash: string;
  logIndex: number;
  blockNumber: number;
  blockHash: string;
  verifiedBy: "rpc-receipt";
}

export interface DiscoveryEvidenceExtract {
  market: {
    chainId: number;
    venueId: string;
    poolId: string;
    quoteNormalizedAddress: string;
    quoteDecimals: number | null;
  } | null;
  indexer: { chainId: number; venueId: string; lastBlock: string | number | bigint; updatedAtMs: number } | null;
  safeHead: { blockNumber: number; blockHash: string; observedAtMs: number; source: "rpc" } | null;
  rawRetentionMs: number | null;
  canonicalProofs: CanonicalProofRecord[];
  swaps: Array<{ txHash: string; logIndex: number; blockNumber: string | number | bigint; timestampMs: number; quoteAmount: string }>;
  chart: ChartObservation | null;
  liquidity: InvestigationBundle["liquidity"];
  wallets: InvestigationBundle["wallets"];
  tokenRisk: InvestigationBundle["tokenRisk"];
  metricBuckets: Array<{ openTimeMs: number; quoteAmountRaw: string }> | null;
  metricCursor: { sinceMs: number | null; throughMs: number | null } | null;
  metricsSinceMs: number | null;
  metricRetentionMs: number | null;
  unverifiedSwapCount: number;
  truncated: boolean;
  reorganized: boolean;
  proofProgress: ProofProgress | null;
  recordedHistoryGaps?: number | null;
  latestCandleOpenMs?: number | null;
}

function asBlock(value: string | number | bigint): number | null {
  const text = typeof value === "bigint" ? value.toString() : String(value).trim();
  if (!/^\d+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function proofKey(txHash: string, logIndex: number): string {
  return `${txHash.toLowerCase()}:${logIndex}`;
}

/** Maps real Discovery columns. Caller-supplied hashes and gap flags are not coverage proof. */
export function bundleFromDiscovery(extract: DiscoveryEvidenceExtract, nowMs: number, windowMs: number): InvestigationBundle {
  const market = extract.market;
  if (!market) throw new Error("Unsupported market");
  if (market.chainId !== 4663) throw new Error("Invalid chain ID");
  const key: MarketKey = { chainId: 4663, venueId: market.venueId as MarketKey["venueId"], poolId: market.poolId };
  if (!isValidMarket(key)) throw new Error("Unsupported market");
  if (market.quoteDecimals === null || !/^0x[0-9a-fA-F]{40}$/.test(market.quoteNormalizedAddress)) {
    throw new Error("Invalid quote token metadata");
  }
  const lastIndexedBlock = extract.indexer ? asBlock(extract.indexer.lastBlock) : null;
  const proofs = new Map(extract.canonicalProofs.filter((proof) => proof.verifiedBy === "rpc-receipt").map((proof) => [proofKey(proof.txHash, proof.logIndex), proof]));
  let excluded = 0;
  const swaps = [];
  for (const swap of extract.swaps) {
    const blockNumber = asBlock(swap.blockNumber);
    const amount = parseNonNegativeInteger(swap.quoteAmount);
    if (blockNumber === null || amount === null || !HASH.test(swap.txHash) || !Number.isSafeInteger(swap.logIndex)) {
      throw new Error("Invalid swap on-chain proof");
    }
    const proof = proofs.get(proofKey(swap.txHash, swap.logIndex));
    if (!proof || proof.blockNumber !== blockNumber || !HASH.test(proof.blockHash)) {
      excluded += 1;
      continue;
    }
    swaps.push({
      proof: { chainId: 4663 as const, venueId: key.venueId, poolId: key.poolId, blockNumber, blockHash: proof.blockHash, transactionHash: swap.txHash, logIndex: swap.logIndex },
      timestampMs: swap.timestampMs,
      quoteToken: market.quoteNormalizedAddress,
      quoteDecimals: market.quoteDecimals ?? 0,
      amountQuoteRaw: amount.toString(),
    });
  }
  const rawRetentionStartMs = extract.rawRetentionMs && extract.rawRetentionMs > 0 ? nowMs - extract.rawRetentionMs : null;
  const metricRetentionStartMs = extract.metricRetentionMs && extract.metricRetentionMs > 0 ? nowMs - extract.metricRetentionMs : null;
  const cursor = extract.metricCursor;
  const shared = {
    bucketMs: 300_000,
    cursorSinceMs: cursor?.sinceMs ?? null,
    cursorThroughMs: cursor?.throughMs ?? null,
    metricsSinceMs: extract.metricsSinceMs,
    reorganized: extract.reorganized,
    recordedHistoryGaps: extract.recordedHistoryGaps ?? null,
  };
  const activityOpenTimes = extract.metricBuckets?.map((bucket) => bucket.openTimeMs) ?? [];
  const currentRaw = assessIndexedCoverage({
    ...shared,
    startMs: nowMs - windowMs,
    endMs: nowMs,
    activityOpenTimes,
    retentionStartMs: rawRetentionStartMs,
    unverifiedObservations: excluded + (extract.truncated ? 1 : 0) + (extract.unverifiedSwapCount ?? 0) + (extract.proofProgress && !extract.proofProgress.done ? extract.proofProgress.remaining : 0),
    claim: "raw-swaps",
  });
  const previousRaw = assessIndexedCoverage({
    ...shared,
    startMs: nowMs - windowMs * 2,
    endMs: nowMs - windowMs,
    activityOpenTimes,
    retentionStartMs: rawRetentionStartMs,
    unverifiedObservations: excluded + (extract.truncated ? 1 : 0) + (extract.unverifiedSwapCount ?? 0) + (extract.proofProgress && !extract.proofProgress.done ? extract.proofProgress.remaining : 0),
    claim: "raw-swaps",
  });
  const currentMetric = assessIndexedCoverage({
    ...shared,
    startMs: nowMs - windowMs,
    endMs: nowMs,
    activityOpenTimes,
    retentionStartMs: metricRetentionStartMs,
    unverifiedObservations: extract.metricBuckets === null || extract.truncated ? 1 : 0,
    claim: "metric-aggregate",
  });
  const previousMetric = assessIndexedCoverage({
    ...shared,
    startMs: nowMs - windowMs * 2,
    endMs: nowMs - windowMs,
    activityOpenTimes,
    retentionStartMs: metricRetentionStartMs,
    unverifiedObservations: extract.metricBuckets === null || extract.truncated ? 1 : 0,
    claim: "metric-aggregate",
  });
  const head = extract.safeHead?.source === "rpc" && HASH.test(extract.safeHead.blockHash) ? extract.safeHead : null;
  const candleAssessment = extract.chart
    ? assessIndexedCoverage({
        ...shared,
        startMs: extract.chart.windowStartMs,
        endMs: extract.chart.windowEndMs,
        bucketMs: extract.chart.interval === "5m" ? 300_000 : extract.chart.interval === "1h" ? 3_600_000 : 86_400_000,
        activityOpenTimes: extract.chart.bars.map((bar) => bar.openTimeMs),
        retentionStartMs: metricRetentionStartMs,
        unverifiedObservations: 0,
        claim: "candles",
      })
    : null;
  const notes = [
    "Quote amounts are the absolute values stored by the Discovery decoder. Signed raw amounts are rejected.",
    "DiscoveryIndexerState.safeBlock is not used as the chain head.",
    "A block hash is accepted only when an RPC receipt and block header agree.",
    "A missing metric bucket inside a proven Discovery cursor is a verified interval with no swaps.",
    "A missing candle is not treated as missing blockchain history.",
    currentRaw.historyGap || previousRaw.historyGap ? "Raw history is incomplete or outside retention." : "No expired raw-history gap was recorded.",
    rawRetentionStartMs === null ? "Raw swap retention is unknown, so raw coverage stays unknown." : `Raw swap retention starts at ${rawRetentionStartMs}.`,
    cursor?.sinceMs == null ? "Discovery metric cursor has not established contiguous coverage. Cursor existence alone is not coverage." : `Discovery metric cursor covers ${cursor.sinceMs} through ${cursor.throughMs}.`,
    extract.recordedHistoryGaps == null
      ? "DiscoveryHistoryGap was not read."
      : extract.recordedHistoryGaps === 0
        ? "DiscoveryHistoryGap has no rows. An empty gap table does not prove contiguous history."
        : `DiscoveryHistoryGap has ${extract.recordedHistoryGaps} recorded rows.`,
    extract.swaps.length === 0 ? "No raw DiscoveredSwap rows were in the requested windows, so receipt proofs could not be completed." : excluded > 0 || (extract.unverifiedSwapCount ?? 0) > 0 ? "Unverified swaps keep the raw window unknown." : "Every included swap has an RPC receipt proof.",
    extract.chart ? `${extract.chart.bars.length} indexed ${extract.chart.interval} candles were inside the requested window. No price calculation was made unless coverage is complete.` : "No indexed candles were inside the requested window.",
    extract.latestCandleOpenMs ? `The latest stored 5m candle opens at ${extract.latestCandleOpenMs}. Candles outside the requested window were not treated as current coverage.` : "No stored 5m candles were found for this market.",
    extract.metricBuckets ? `${extract.metricBuckets.length} metric buckets were read.` : "Metric buckets were not loaded.",
  ];
  const chart = extract.chart
    ? { ...extract.chart, coverage: candleAssessment?.coverage === "complete" ? "complete" as const : "unknown" as const }
    : null;
  return {
    snapshot: {
      market: key,
      checkpoint: extract.indexer && lastIndexedBlock !== null
        ? {
            chainId: 4663,
            venueId: key.venueId,
            lastIndexedBlock,
            checkpointUpdatedAtMs: extract.indexer.updatedAtMs,
            safeHeadBlock: head?.blockNumber ?? null,
            safeHeadObservedAtMs: head?.observedAtMs ?? null,
          }
        : null,
      current: { startMs: nowMs - windowMs, endMs: nowMs, coverage: windowMs % 300_000 === 0 ? currentRaw.coverage : "unknown" },
      previous: { startMs: nowMs - windowMs * 2, endMs: nowMs - windowMs, coverage: windowMs % 300_000 === 0 ? previousRaw.coverage : "unknown" },
      swaps: swaps.filter((swap) => swap.timestampMs >= nowMs - windowMs * 2 && swap.timestampMs < nowMs),
      hasHistoryGap: currentRaw.historyGap || previousRaw.historyGap,
    },
    chart,
    liquidity: extract.liquidity,
    wallets: extract.wallets,
    tokenRisk: extract.tokenRisk,
    metrics: extract.metricBuckets
      ? {
          market: key,
          bucketMs: 300_000,
          current: { startMs: nowMs - windowMs, endMs: nowMs, coverage: currentMetric.coverage },
          previous: { startMs: nowMs - windowMs * 2, endMs: nowMs - windowMs, coverage: previousMetric.coverage },
          buckets: extract.metricBuckets,
          verifiedEmptyOpenTimes: currentMetric.coverage === "complete" && previousMetric.coverage === "complete"
            ? [...previousMetric.verifiedEmptyOpenTimes, ...currentMetric.verifiedEmptyOpenTimes]
            : [],
        }
      : null,
    sourceNotes: notes,
    proofProgress: extract.proofProgress ?? null,
  };
}

