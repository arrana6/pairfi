import type { EvidenceRecord, Finding, MetricObservation } from "./types";
import { changeBps, formatScaled, parseNonNegativeInteger } from "./decimal";

export function investigateMetrics(observation: MetricObservation | null): { evidence: EvidenceRecord[]; findings: Finding[] } {
  if (!observation) return { evidence: [], findings: [] };
  const step = observation.bucketMs;
  const windows = [observation.previous, observation.current];
  if (observation.current.coverage !== "complete" || observation.previous.coverage !== "complete" || step <= 0) {
    return {
      evidence: [],
      findings: [
        {
          id: "metrics:unavailable",
          status: "UNAVAILABLE",
          classification: "unavailable",
          kind: "metric-bucket-volume",
          statement: "Indexed metric buckets do not prove both comparison windows.",
          evidenceIds: [],
          calculations: {},
          limitations: ["A nonempty set of buckets is not treated as complete history."],
        },
      ],
    };
  }
  const expected = (observation.current.endMs - observation.current.startMs) / step;
  if (!Number.isInteger(expected) || expected <= 0) {
    return { evidence: [], findings: [] };
  }
  const byTime = new Map<number, bigint>();
  for (const bucket of observation.buckets) {
    const amount = parseNonNegativeInteger(bucket.quoteAmountRaw);
    if (amount === null || byTime.has(bucket.openTimeMs)) {
      return {
        evidence: [],
        findings: [
          {
            id: "metrics:invalid",
            status: "UNAVAILABLE",
            classification: "unavailable",
            kind: "metric-bucket-volume",
            statement: "A metric bucket amount is invalid or duplicated, so the aggregate was withheld.",
            evidenceIds: [],
            calculations: {},
            limitations: ["The underlying swap logs were not re-summed."],
          },
        ],
      };
    }
    byTime.set(bucket.openTimeMs, amount);
  }
  const sums = windows.map((window) => {
    let sum = 0n;
    for (let time = window.startMs; time < window.endMs; time += step) {
      const amount = byTime.get(time) ?? (observation.verifiedEmptyOpenTimes?.includes(time) ? 0n : undefined);
      if (amount === undefined) return null;
      sum += amount;
    }
    return sum;
  });
  if (sums[0] === null || sums[1] === null) {
    return {
      evidence: [],
      findings: [
        {
          id: "metrics:gap",
          status: "UNAVAILABLE",
          classification: "unavailable",
          kind: "metric-bucket-volume",
          statement: "One or more metric buckets are missing, so aggregate quote volume was withheld.",
          evidenceIds: [],
          calculations: {},
          limitations: ["Missing buckets are not filled with zero."],
        },
      ],
    };
  }
  const previous = sums[0];
  const current = sums[1];
  const evidence: EvidenceRecord[] = observation.buckets.map((bucket) => ({
    id: `metric:${observation.market.poolId.toLowerCase()}:${bucket.openTimeMs}`,
    category: "metric-bucket",
    market: observation.market,
    observedAtMs: bucket.openTimeMs,
    source: { chainId: observation.market.chainId, name: "DiscoveryMetricBucket" },
    description: "Indexer aggregate for one bucket. The underlying logs were not re-decoded here.",
    data: { quoteAmountRaw: bucket.quoteAmountRaw },
  }));
  const calcId = `calc:metrics:${observation.market.poolId.toLowerCase()}:${observation.current.startMs}`;
  const basis = changeBps(current, previous);
  evidence.push({
    id: calcId,
    category: "deterministic-calculation",
    market: observation.market,
    observedAtMs: observation.current.endMs,
    source: { chainId: observation.market.chainId, name: "DiscoveryMetricBucket" },
    description: "Sum of complete metric buckets for two equal windows",
    data: { currentQuoteRaw: current.toString(), previousQuoteRaw: previous.toString(), changeBps: basis === null ? null : basis.toString() },
  });
  return {
    evidence,
    findings: [
      {
        id: `${calcId}:finding`,
        status: previous > 0n ? "VERIFIED" : "WITHHELD",
        classification: previous > 0n ? "calculation" : "unavailable",
        kind: "metric-bucket-volume",
        statement:
          previous > 0n
            ? `Indexed metric buckets show quote raw volume ${formatScaled(current, 0)} versus ${formatScaled(previous, 0)} in the previous window.`
            : "Metric buckets are present, but the previous window total is zero so a change was withheld.",
        evidenceIds: evidence.map((record) => record.id),
        calculations: { currentQuoteRaw: current.toString(), previousQuoteRaw: previous.toString(), changeBps: basis === null ? null : basis.toString() },
        limitations: ["These are indexer aggregates, not a fresh decode of each swap log, and they are not dollars."],
      },
    ],
  };
}
