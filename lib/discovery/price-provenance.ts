/**
 * Client-safe reading of the Discovery API `priceProvenance` field (scripts/discovery-api/queries.ts).
 * Descriptive only: it never alters a price. "verified" is shown only when the API itself says so;
 * the current API never certifies a price, so its best grade is "unverified". A missing or
 * unrecognised value is "missing", never upgraded.
 */
export type DiscoveryPriceReliability = "verified" | "unverified" | "unreliable" | "unavailable";

export type DiscoveryPriceProvenance = {
  basis?: string | null;
  usdBasis?: string | null;
  observedAt?: string | null;
  lastSwapNotionalUsd?: string | null;
  reliability: DiscoveryPriceReliability;
  reasons?: string[];
};

export type PriceProvenanceGrade = DiscoveryPriceReliability | "missing";

export type PriceProvenanceSummary = {
  grade: PriceProvenanceGrade;
  label: string;
  detail: string;
  observedAt: string | null;
  reasons: string[];
  /** FDV multiplies the price by supply; only a price the API has not flagged supports it. */
  fdvSupported: boolean;
};

const GRADES: readonly DiscoveryPriceReliability[] = ["verified", "unverified", "unreliable", "unavailable"];

const REASON_TEXT: Record<string, string> = {
  no_usd_price: "no USD price is indexed",
  no_indexed_swap: "no indexed swap supports the price",
  no_liquidity_data: "no liquidity data is indexed",
  dust_last_swap: "the last indexed swap was dust-sized",
  diverges_from_prior_swap: "the last swap price jumped away from the prior swap",
};

/** Board rows (/home) carry no per-market provenance, so the board states it once. */
export const BOARD_PRICE_PROVENANCE_WARNING =
  "Board USD prices are indexer-derived and are not individually verified; this list carries no per-market price provenance. Open a market to see its price evidence.";

export const FDV_SUPPRESSED_REASON: Record<Exclude<PriceProvenanceGrade, "verified" | "unverified">, string> = {
  unreliable: "FDV is not shown: Discovery flags this price as unreliable.",
  unavailable: "FDV is not shown: Discovery has no USD price for this market.",
  missing: "FDV is not shown: this response does not report price provenance.",
};

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function readPriceProvenance(raw: unknown): PriceProvenanceSummary {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const reliability = value?.reliability;
  const grade: PriceProvenanceGrade = typeof reliability === "string" && (GRADES as readonly string[]).includes(reliability)
    ? (reliability as DiscoveryPriceReliability)
    : "missing";
  const reasons = Array.isArray(value?.reasons) ? value.reasons.filter((item): item is string => typeof item === "string") : [];
  const observedAt = grade === "missing" ? null : isoOrNull(value?.observedAt);
  const why = reasons.map((reason) => REASON_TEXT[reason] ?? reason).join("; ");
  const evidence = observedAt ? ` Price evidence from ${observedAt.slice(0, 16).replace("T", " ")} UTC.` : " No evidence timestamp reported.";
  switch (grade) {
    case "verified":
      return { grade, label: "Price verified", detail: `Discovery certified this USD price.${evidence}`, observedAt, reasons, fdvSupported: true };
    case "unverified":
      return { grade, label: "Price unverified", detail: `Indexer-derived USD price; Discovery has not certified it.${why ? ` Notes: ${why}.` : ""}${evidence}`, observedAt, reasons, fdvSupported: true };
    case "unreliable":
      return { grade, label: "Price unreliable", detail: `Discovery flags this USD price as unreliable${why ? `: ${why}` : ""}.${evidence}`, observedAt, reasons, fdvSupported: false };
    case "unavailable":
      return { grade, label: "No USD price", detail: `Discovery has no USD price for this market.${evidence}`, observedAt, reasons, fdvSupported: false };
    default:
      return { grade: "missing", label: "Price provenance not reported", detail: "This Discovery response does not include price provenance, so the price is not verified.", observedAt: null, reasons: [], fdvSupported: false };
  }
}
