export type MetricClass = "GLOBAL" | "RETENTION_LIMITED" | "SAMPLED" | "SOURCE_LIMITED";
export type MetricCoverage = {
  classification: MetricClass;
  source: string;
  universe: string;
  window: string;
  coverage: { included: number; total: number | null };
  completeness: "complete" | "partial" | "unknown" | "unavailable";
  note?: string;
};

export function scope(classification: MetricClass, source: string, universe: string, window: string,
  included: number, total: number | null, note?: string): MetricCoverage {
  return { classification, source, universe, window, coverage: { included, total },
    completeness: total === null ? "unknown" : included === total ? "complete" : "partial", note };
}

/** Sum only reported values. Missing observations are never substituted with zero. */
export function observedSum(values: (number | string | null)[]): number | null {
  const known = values.filter((v) => v !== null && Number.isFinite(Number(v)));
  return known.length ? known.reduce<number>((sum, v) => sum + Number(v), 0) : values.length ? null : 0;
}

/** The denominator includes only members with both a return and positive liquidity. */
export function weightedReturn(rows: { change24h: number | null; liquidityUsd: string | number | null }[]) {
  const eligible = rows.filter((r) => r.change24h !== null && Number.isFinite(r.change24h) && r.liquidityUsd !== null && Number(r.liquidityUsd) > 0);
  const weight = eligible.reduce((s, r) => s + Number(r.liquidityUsd), 0);
  return { value: weight > 0 ? eligible.reduce((s, r) => s + r.change24h! * Number(r.liquidityUsd), 0) / weight : null, included: eligible.length };
}

/** Indexer checkpoint freshness. A stale checkpoint means current-state totals may be out of date. */
export type IndexerFreshness = { lastBlock: string; updatedAt: string; ageSeconds: number; staleAfterSeconds: number; stale: boolean };

export const DEFAULT_INDEXER_STALE_SECONDS = 900;
export function indexerFreshness(lastBlock: bigint | number | string, updatedAt: Date, now: Date,
  staleAfterSeconds = DEFAULT_INDEXER_STALE_SECONDS): IndexerFreshness {
  const ageSeconds = Math.max(0, Math.floor((now.getTime() - updatedAt.getTime()) / 1000));
  return { lastBlock: String(lastBlock), updatedAt: updatedAt.toISOString(), ageSeconds, staleAfterSeconds, stale: ageSeconds > staleAfterSeconds };
}

/** A stale indexer cannot certify completeness: complete metrics become unknown and every metric discloses the lag. */
export function applyFreshness(metrics: Record<string, MetricCoverage>, freshness: IndexerFreshness | undefined): Record<string, MetricCoverage> {
  if (!freshness?.stale) return metrics;
  const lag = `Indexer stale: last checkpoint block ${freshness.lastBlock} at ${freshness.updatedAt} (${freshness.ageSeconds}s old).`;
  return Object.fromEntries(Object.entries(metrics).map(([key, m]) => [key, {
    ...m, completeness: m.completeness === "complete" ? "unknown" : m.completeness, note: m.note ? `${lag} ${m.note}` : lag,
  }]));
}

export type AnalyticsBoards = {
  freshness?: IndexerFreshness;
  metrics: Record<string, MetricCoverage>;
  lifecycle: Record<string, number>;
  byQuote: { address: string; symbol: string; markets: number }[];
  relative: { pairId: string; baseSymbol: string; quoteSymbol: string; change24h: number; quoteChange24h: number; relative24h: number }[];
};
