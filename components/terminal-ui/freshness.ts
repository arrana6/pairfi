/**
 * Freshness and coverage vocabulary for FreshnessPill. Pure helpers: callers pass facts, never fetch here.
 */

export type FreshnessStatus = "fresh" | "stale" | "unknown";

/**
 * How complete the data is *within its stated scope* (what PairFi has indexed), never a claim about the whole chain.
 * "unknown" mirrors the public data contract (coverage may be undeclared).
 */
export type CoverageNote = "complete" | "partial" | "unavailable" | "unknown";

export const FRESHNESS_LABEL: Record<FreshnessStatus, string> = {
  fresh: "Fresh",
  stale: "Stale",
  unknown: "Freshness unknown",
};

export const FRESHNESS_DETAIL: Record<FreshnessStatus, string> = {
  fresh: "Recently observed by PairFi.",
  stale: "Not refreshed recently. Values may be out of date.",
  unknown: "PairFi cannot tell how recent this data is.",
};

export const COVERAGE_LABEL: Record<CoverageNote, string> = {
  complete: "Complete in scope",
  partial: "Partial coverage",
  unavailable: "Coverage unavailable",
  unknown: "Coverage unknown",
};

export const COVERAGE_DETAIL: Record<CoverageNote, string> = {
  complete: "Everything PairFi has indexed for this scope is included. This is not a claim of full-chain coverage.",
  partial: "Some pools or metrics in this scope are missing, so totals may be understated.",
  unavailable: "PairFi cannot report how complete this data is.",
  unknown: "The source did not state how complete this data is.",
};

/** "12s", "5m", "3h", "2d". Invalid, negative or non-finite ages return null (never "0s" or "NaN"). */
export function formatAge(seconds: number | null | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
  const s = Math.floor(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/**
 * Convenience mapping from an observation age to a status. Unknown age is "unknown", never "fresh".
 * The threshold is explicit on purpose: freshness policy belongs to the page, not to the primitive.
 */
export function freshnessFromAge(ageSeconds: number | null | undefined, staleAfterSeconds: number): FreshnessStatus {
  if (typeof ageSeconds !== "number" || !Number.isFinite(ageSeconds) || ageSeconds < 0) return "unknown";
  if (!Number.isFinite(staleAfterSeconds) || staleAfterSeconds < 0) return "unknown";
  return ageSeconds <= staleAfterSeconds ? "fresh" : "stale";
}
