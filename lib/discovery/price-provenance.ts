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
  /** FDV multiplies the price by supply; only a verified, timestamped price supports it (see decideFdv). */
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

/** Why numeric FDV is suppressed for each non-verified price grade. */
export const FDV_SUPPRESSED_REASON: Record<Exclude<PriceProvenanceGrade, "verified">, string> = {
  unverified: "FDV unavailable — price not verified.",
  unreliable: "FDV unavailable — price flagged unreliable.",
  unavailable: "FDV unavailable — no USD price.",
  missing: "FDV unavailable — price provenance not reported.",
};

/** Why numeric FDV is suppressed when the price grade alone would allow it. */
export const FDV_UNAVAILABLE = {
  untimestamped: "FDV unavailable — price evidence has no timestamp.",
  noPrice: "FDV unavailable — no USD price.",
  noUsdRate: "FDV unavailable — no trusted USD rate for the quote token.",
  supplyMissing: "FDV unavailable — total supply not reported.",
  supplyUnsupported: "FDV unavailable — total supply or decimals not supported.",
} as const;

export type FdvDecision =
  | { show: true; supplyRaw: string; decimals: number; priceUsd: string; observedAt: string }
  | { show: false; reason: string };

/** Raw on-chain totalSupply: a positive base-10 integer of at most 78 digits (uint256). */
const SUPPLY_RAW = /^\d{1,78}$/;
const PLAIN_DECIMAL = /^\d+(?:\.\d+)?$/;
const nonZero = (value: string) => /[1-9]/.test(value);

/**
 * Numeric FDV gate. FDV is shown only when BOTH the USD price is verified by the API with an
 * evidence timestamp AND the raw total supply and decimals are reported and well-formed.
 * Anything else (unverified, unreliable, unavailable, missing provenance, untimestamped evidence,
 * missing or malformed supply) suppresses it with a plain reason. Never substitutes a fallback
 * price or an assumed supply.
 */
export function decideFdv(input: {
  provenance: PriceProvenanceSummary;
  priceUsd: string | null | undefined;
  totalSupply: string | null | undefined;
  decimals: number | null | undefined;
}): FdvDecision {
  const { provenance } = input;
  if (provenance.grade !== "verified") return { show: false, reason: FDV_SUPPRESSED_REASON[provenance.grade] };
  if (!provenance.observedAt) return { show: false, reason: FDV_UNAVAILABLE.untimestamped };
  const priceUsd = typeof input.priceUsd === "string" ? input.priceUsd.trim() : "";
  if (!PLAIN_DECIMAL.test(priceUsd) || !nonZero(priceUsd)) return { show: false, reason: FDV_UNAVAILABLE.noPrice };
  const supplyRaw = typeof input.totalSupply === "string" ? input.totalSupply.trim() : "";
  if (!supplyRaw) return { show: false, reason: FDV_UNAVAILABLE.supplyMissing };
  const decimals = input.decimals;
  if (!SUPPLY_RAW.test(supplyRaw) || !nonZero(supplyRaw) || decimals == null || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    return { show: false, reason: FDV_UNAVAILABLE.supplyUnsupported };
  }
  return { show: true, supplyRaw, decimals, priceUsd, observedAt: provenance.observedAt };
}

/** "YYYY-MM-DD HH:MM UTC" for an evidence timestamp; never the current time. */
export function utcMinuteLabel(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC` : "unknown time";
}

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
      return { grade, label: "Price verified", detail: `Discovery certified this USD price.${evidence}`, observedAt, reasons, fdvSupported: observedAt != null };
    case "unverified":
      return { grade, label: "Price unverified", detail: `Indexer-derived USD price; Discovery has not certified it.${why ? ` Notes: ${why}.` : ""}${evidence}`, observedAt, reasons, fdvSupported: false };
    case "unreliable":
      return { grade, label: "Price unreliable", detail: `Discovery flags this USD price as unreliable${why ? `: ${why}` : ""}.${evidence}`, observedAt, reasons, fdvSupported: false };
    case "unavailable":
      return { grade, label: "No USD price", detail: `Discovery has no USD price for this market.${evidence}`, observedAt, reasons, fdvSupported: false };
    default:
      return { grade: "missing", label: "Price provenance not reported", detail: "This Discovery response does not include price provenance, so the price is not verified.", observedAt: null, reasons: [], fdvSupported: false };
  }
}
