/**
 * Minimal market provenance helpers required by Discovery freshness classifiers.
 * Full compare/parseMarketKey surfaces remain Window 1 working-tree WIP and are not imported here.
 */

const STALE_MS = 15 * 60 * 1000;

export type Freshness = "fresh" | "stale" | "unknown" | "unavailable";

/** A missing timestamp stays unknown. Unavailable means the source itself is closed. */
export function classifyFreshness(asOf: string | null | undefined, available: boolean, now = Date.now()): Freshness {
  if (!available) return "unavailable";
  if (!asOf) return "unknown";
  const time = Date.parse(asOf);
  if (!Number.isFinite(time)) return "unknown";
  return now - time > STALE_MS ? "stale" : "fresh";
}
