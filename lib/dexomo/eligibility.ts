import type { EligibilityCheck, EligibilityResult, PoolEvidence } from "@/lib/dexomo/records";
import { isAddress, parseIntegerDecimal, parseUsdPrice1e18 } from "@/lib/dexomo/units";

export const ELIGIBILITY_VERSION = "liquidity-eligibility.v1" as const;

/** Provisional freshness window. Not a guarantee that a pool can be sold. */
export const MAX_EVIDENCE_AGE_MS = 15 * 60 * 1000;

/**
 * Versioned liquidity checklist.
 * A pool is not eligible because it exists or is indexed.
 * Missing evidence is UNKNOWN. Contradictory evidence is INELIGIBLE. Old evidence is STALE.
 * Eligible means the checklist passed. It does not mean the token is safe or sellable.
 */
export function classifyPool(evidence: PoolEvidence, now: Date): EligibilityResult {
  const checks: EligibilityCheck[] = [];
  const price1e18 = evidence.priceUsd ? parseUsdPrice1e18(evidence.priceUsd) : null;
  const liquidityUsdMicro = evidence.liquidityUsd ? parseIntegerDecimal(evidence.liquidityUsd, 6) : null;

  if (evidence.lookupFailure) {
    checks.push({ code: evidence.lookupFailure, class: "unknown", detail: "Market data could not be loaded. Entries are blocked." });
  }

  requireText(checks, evidence.pairId, "PAIR_ID_MISSING", "Pair id is missing.");
  if (evidence.chainId === null || !Number.isInteger(evidence.chainId)) {
    checks.push({ code: "CHAIN_ID_MISSING", class: "unknown", detail: "Chain id was not part of the market evidence." });
  } else {
    checks.push({ code: "CHAIN_ID", class: "pass", detail: `Chain ${evidence.chainId}.` });
  }
  requireText(checks, evidence.source, "SOURCE_MISSING", "No market-data source was attached to this snapshot.");

  classifyStatus(checks, evidence.status);
  classifyFlag(checks, evidence.hidden, "HIDDEN", "Hidden flag is missing.", "Pool is hidden from discovery.");
  classifyFlag(checks, evidence.flagged, "FLAGGED", "Review flag is missing.", "Pool is flagged for review.");

  if (!evidence.poolAddress) {
    checks.push({ code: "POOL_ADDRESS_MISSING", class: "unknown", detail: "No AMM pool address was supplied. Index presence is not a pool." });
  } else if (!isAddress(evidence.poolAddress)) {
    checks.push({ code: "POOL_ADDRESS_INVALID", class: "unknown", detail: "Pool address is not a 20-byte hex address." });
  } else {
    checks.push({ code: "POOL_ADDRESS", class: "pass", detail: "AMM pool address is present." });
  }

  if (!evidence.quoteVerification) {
    checks.push({ code: "QUOTE_VERIFICATION_MISSING", class: "unknown", detail: "Quote verification level is missing." });
  } else if (evidence.quoteVerification !== "VERIFIED") {
    checks.push({ code: "UNVERIFIED_QUOTE", class: "ineligible", detail: `Quote verification is ${evidence.quoteVerification}, not VERIFIED.` });
  } else {
    checks.push({ code: "QUOTE_VERIFIED", class: "pass", detail: "Quote asset is marked VERIFIED in the existing registry data." });
  }

  if (!evidence.quoteStatus) {
    checks.push({ code: "QUOTE_STATUS_MISSING", class: "unknown", detail: "Quote status is missing." });
  } else if (evidence.quoteStatus !== "ACTIVE") {
    checks.push({ code: "QUOTE_NOT_ACTIVE", class: "ineligible", detail: `Quote status is ${evidence.quoteStatus}.` });
  } else {
    checks.push({ code: "QUOTE_ACTIVE", class: "pass", detail: "Quote asset status is ACTIVE." });
  }

  classifyOracle(checks, evidence.oracleStatus);
  classifyLiquidity(checks, evidence.liquidityUsd, liquidityUsdMicro);
  classifyTimestamp(checks, evidence.liquidityObservedAt, now, "LIQUIDITY_OBSERVED_AT", "Liquidity observation time is missing. Undated liquidity is not evidence.");
  classifyPrice(checks, evidence.priceUsd, price1e18);
  classifyTimestamp(checks, evidence.priceObservedAt, now, "PRICE_OBSERVED_AT", "Price observation time is missing.");
  classifyTimestamp(checks, evidence.lastTradeAt, now, "LAST_TRADE", "Last trade time is missing.");
  classifyTimestamp(checks, evidence.fetchedAt, now, "FETCHED_AT", "Fetch time is missing.");

  if (evidence.baseDecimals === null || !Number.isInteger(evidence.baseDecimals) || evidence.baseDecimals < 0 || evidence.baseDecimals > 36) {
    checks.push({ code: "BASE_DECIMALS_MISSING", class: "unknown", detail: "Base token decimals are not in the market payload. 18 is not assumed." });
  } else {
    checks.push({ code: "BASE_DECIMALS", class: "pass", detail: `Base decimals ${evidence.baseDecimals}.` });
  }

  const reasons = checks.filter((check) => check.class !== "pass").map((check) => check.code);
  const verdict = reasons.length === 0 ? "ELIGIBLE" : pickVerdict(checks);
  return {
    version: ELIGIBILITY_VERSION,
    verdict,
    reasons,
    checks,
    price1e18: price1e18 && price1e18 > 0n ? price1e18 : null,
    liquidityUsdMicro: liquidityUsdMicro && liquidityUsdMicro > 0n ? liquidityUsdMicro : null,
    baseDecimals: Number.isInteger(evidence.baseDecimals) ? evidence.baseDecimals : null,
  };
}

function pickVerdict(checks: EligibilityCheck[]): EligibilityResult["verdict"] {
  if (checks.some((check) => check.class === "ineligible")) return "INELIGIBLE";
  if (checks.some((check) => check.class === "unknown")) return "UNKNOWN";
  return "STALE";
}

function requireText(checks: EligibilityCheck[], value: string | null, code: string, detail: string) {
  if (!value || !value.trim()) checks.push({ code, class: "unknown", detail });
  else checks.push({ code: code.replace(/_MISSING$/, ""), class: "pass", detail: "Present." });
}

function classifyStatus(checks: EligibilityCheck[], status: string | null) {
  if (!status) {
    checks.push({ code: "STATUS_MISSING", class: "unknown", detail: "Market status is missing." });
    return;
  }
  if (status === "GRADUATED") {
    checks.push({ code: "ESTABLISHED_POOL", class: "pass", detail: "Market status is GRADUATED (not a new-launch curve)." });
    return;
  }
  if (status === "ACTIVE_CURVE" || status === "CREATED" || status === "GRADUATING") {
    checks.push({ code: "NEW_LAUNCH", class: "ineligible", detail: `${status} is not an established pool. Auto Pilot V1 does not enter new launches.` });
    return;
  }
  if (status === "PAUSED" || status === "DEPRECATED") {
    checks.push({ code: "MARKET_HALTED", class: "ineligible", detail: `Market status is ${status}.` });
    return;
  }
  checks.push({ code: "STATUS_NOT_ESTABLISHED", class: "ineligible", detail: `Market status ${status} is not an established graduated pool.` });
}

function classifyFlag(checks: EligibilityCheck[], value: boolean | null, code: string, missing: string, blocked: string) {
  if (value === null) checks.push({ code: `${code}_UNKNOWN`, class: "unknown", detail: missing });
  else if (value) checks.push({ code, class: "ineligible", detail: blocked });
  else checks.push({ code: `${code}_CLEAR`, class: "pass", detail: "Not set." });
}

function classifyOracle(checks: EligibilityCheck[], status: string | null) {
  if (!status) {
    checks.push({ code: "ORACLE_STATUS_MISSING", class: "unknown", detail: "Oracle status is missing." });
    return;
  }
  if (status === "HEALTHY") {
    checks.push({ code: "ORACLE_HEALTHY", class: "pass", detail: "Quote oracle status is HEALTHY. This is not an execution price." });
    return;
  }
  if (status === "STALE") {
    checks.push({ code: "ORACLE_STALE", class: "stale", detail: "Quote oracle status is STALE." });
    return;
  }
  if (status === "UNKNOWN") {
    checks.push({ code: "ORACLE_UNKNOWN", class: "unknown", detail: "Quote oracle status is UNKNOWN." });
    return;
  }
  checks.push({ code: "ORACLE_UNUSABLE", class: "ineligible", detail: `Quote oracle status is ${status}.` });
}

function classifyLiquidity(checks: EligibilityCheck[], raw: string | null, parsed: bigint | null) {
  if (raw === null || raw.trim() === "") {
    checks.push({ code: "LIQUIDITY_MISSING", class: "unknown", detail: "Liquidity figure is missing. Existence of a pool is not liquidity evidence." });
    return;
  }
  if (parsed === null) {
    checks.push({ code: "LIQUIDITY_UNPARSEABLE", class: "unknown", detail: "Liquidity figure could not be parsed as a decimal string." });
    return;
  }
  if (parsed <= 0n) {
    checks.push({ code: "NO_POSITIVE_LIQUIDITY", class: "ineligible", detail: "Liquidity figure is zero." });
    return;
  }
  checks.push({ code: "LIQUIDITY_PRESENT", class: "pass", detail: "A positive liquidity figure was supplied. This is not a sellability guarantee." });
}

function classifyPrice(checks: EligibilityCheck[], raw: string | null, parsed: bigint | null) {
  if (raw === null || raw.trim() === "") {
    checks.push({ code: "PRICE_MISSING", class: "unknown", detail: "Price is missing. No price was invented." });
    return;
  }
  if (parsed === null) {
    checks.push({ code: "PRICE_UNPARSEABLE", class: "unknown", detail: "Price could not be parsed as a decimal string." });
    return;
  }
  if (parsed <= 0n) {
    checks.push({ code: "PRICE_NOT_POSITIVE", class: "ineligible", detail: "Price is zero." });
    return;
  }
  checks.push({ code: "PRICE_PRESENT", class: "pass", detail: "A positive observed price string was supplied." });
}

function classifyTimestamp(checks: EligibilityCheck[], raw: string | null, now: Date, code: string, missingDetail: string) {
  if (!raw) {
    checks.push({ code: `${code}_MISSING`, class: "unknown", detail: missingDetail });
    return;
  }
  const time = Date.parse(raw);
  if (!Number.isFinite(time)) {
    checks.push({ code: `${code}_INVALID`, class: "unknown", detail: `${code} is not a parseable timestamp.` });
    return;
  }
  const age = now.getTime() - time;
  if (age < 0) {
    checks.push({ code: `${code}_IN_FUTURE`, class: "unknown", detail: `${code} is in the future.` });
    return;
  }
  if (age > MAX_EVIDENCE_AGE_MS) {
    checks.push({ code: `${code}_STALE`, class: "stale", detail: `${code} is older than ${MAX_EVIDENCE_AGE_MS}ms.` });
    return;
  }
  checks.push({ code, class: "pass", detail: "Within the freshness window." });
}
