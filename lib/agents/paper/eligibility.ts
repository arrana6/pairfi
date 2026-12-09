import { parsePrice1e18, parseUsdMicro } from "@/lib/agents/paper/units";

export const ELIGIBILITY_VERSION = "liquidity-eligibility.v1";
export const MAX_EVIDENCE_AGE_MS = 15 * 60 * 1000;

/** Only trusted-server evidence can become Eligible. Fixture and client input cannot. */
export type EvidenceTrust = "trusted-server" | "fixture" | "client";

export type PoolEvidence = {
  trust: EvidenceTrust;
  poolId: string | null;
  tokenAddress: string | null;
  chainId: number | null;
  source: string | null;
  status: string | null;
  liquidityUsd: string | null;
  liquidityObservedAt: string | null;
  priceUsd: string | null;
  priceObservedAt: string | null;
  baseDecimals: number | null;
  indexedOnly: boolean;
};

export type EligibilityResult = {
  version: typeof ELIGIBILITY_VERSION;
  verdict: "ELIGIBLE" | "INELIGIBLE" | "UNKNOWN" | "STALE";
  reasons: string[];
  price1e18: bigint | null;
  baseDecimals: number | null;
};

/**
 * A discovered or indexed market is not eligible.
 * Missing or stale liquidity evidence blocks Auto Pilot entries.
 */
export function classifyPool(evidence: PoolEvidence, now: Date): EligibilityResult {
  if (evidence.trust !== "trusted-server") {
    return { version: ELIGIBILITY_VERSION, verdict: "UNKNOWN", reasons: ["EVIDENCE_NOT_TRUSTED"], price1e18: null, baseDecimals: null };
  }
  const reasons: { code: string; cls: "ineligible" | "unknown" | "stale" }[] = [];
  const price = evidence.priceUsd ? parsePrice1e18(evidence.priceUsd) : null;
  const liquidity = evidence.liquidityUsd ? parseUsdMicro(evidence.liquidityUsd) : null;

  if (evidence.indexedOnly || !evidence.poolId) reasons.push({ code: "NOT_EXPLICITLY_ELIGIBLE", cls: "unknown" });
  if (evidence.chainId === null) reasons.push({ code: "CHAIN_ID_MISSING", cls: "unknown" });
  if (!evidence.source) reasons.push({ code: "SOURCE_MISSING", cls: "unknown" });
  if (!evidence.tokenAddress) reasons.push({ code: "TOKEN_MISSING", cls: "unknown" });
  if (evidence.status !== "GRADUATED") {
    reasons.push({
      code: evidence.status === "ACTIVE_CURVE" || evidence.status === "CREATED" ? "NEW_LAUNCH" : "STATUS_NOT_ESTABLISHED",
      cls: evidence.status ? "ineligible" : "unknown",
    });
  }
  if (liquidity === null) reasons.push({ code: "LIQUIDITY_MISSING", cls: "unknown" });
  else if (liquidity <= 0n) reasons.push({ code: "NO_POSITIVE_LIQUIDITY", cls: "ineligible" });
  stamp(reasons, evidence.liquidityObservedAt, now, "LIQUIDITY_OBSERVED_AT");
  if (price === null || price <= 0n) reasons.push({ code: "PRICE_MISSING", cls: price === null ? "unknown" : "ineligible" });
  stamp(reasons, evidence.priceObservedAt, now, "PRICE_OBSERVED_AT");
  if (evidence.baseDecimals === null || evidence.baseDecimals < 0 || evidence.baseDecimals > 36) {
    reasons.push({ code: "BASE_DECIMALS_MISSING", cls: "unknown" });
  }

  const verdict = reasons.some((item) => item.cls === "ineligible")
    ? "INELIGIBLE"
    : reasons.some((item) => item.cls === "unknown")
      ? "UNKNOWN"
      : reasons.some((item) => item.cls === "stale")
        ? "STALE"
        : "ELIGIBLE";
  return {
    version: ELIGIBILITY_VERSION,
    verdict,
    reasons: reasons.map((item) => item.code),
    price1e18: price && price > 0n ? price : null,
    baseDecimals: evidence.baseDecimals,
  };
}

function stamp(reasons: { code: string; cls: "ineligible" | "unknown" | "stale" }[], raw: string | null, now: Date, code: string) {
  if (!raw) {
    reasons.push({ code: `${code}_MISSING`, cls: "unknown" });
    return;
  }
  const time = Date.parse(raw);
  if (!Number.isFinite(time) || time > now.getTime()) {
    reasons.push({ code: `${code}_INVALID`, cls: "unknown" });
    return;
  }
  if (now.getTime() - time > MAX_EVIDENCE_AGE_MS) reasons.push({ code: `${code}_STALE`, cls: "stale" });
}

export function indexedMarket(poolId: string): PoolEvidence {
  return {
    trust: "client",
    poolId,
    tokenAddress: null,
    chainId: null,
    source: null,
    status: null,
    liquidityUsd: null,
    liquidityObservedAt: null,
    priceUsd: null,
    priceObservedAt: null,
    baseDecimals: null,
    indexedOnly: true,
  };
}
