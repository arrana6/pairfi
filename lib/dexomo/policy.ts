import type { RiskPolicy } from "@/lib/dexomo/records";
import { isPairId, parseUsdMicro } from "@/lib/dexomo/units";

export const POLICY_VERSION = "risk-policy.v1" as const;

/**
 * Provisional product limits, not guaranteed loss caps.
 * Users may tighten these. They may not loosen them past the caps.
 */
export const CONSERVATIVE_DEFAULTS = {
  maxSingleBuyBps: 500,
  maxExposureBps: 2_500,
  dailyLossHaltBps: 300,
  drawdownHaltBps: 1_000,
  slippageBps: 100,
  minTradeIntervalSeconds: 300,
  authorizationTtlSeconds: 7 * 24 * 60 * 60,
  protectiveExit: "HALT_ENTRIES_AND_SIMULATE_FULL_EXIT",
} as const;

const CAPS = {
  maxSingleBuyBps: 500,
  maxExposureBps: 2_500,
  dailyLossHaltBps: 300,
  drawdownHaltBps: 1_000,
  slippageBps: 100,
  minTradeIntervalSeconds: 60,
  maxTradeIntervalSeconds: 7 * 24 * 60 * 60,
  minAuthorizationTtlSeconds: 60 * 60,
  maxAuthorizationTtlSeconds: 7 * 24 * 60 * 60,
  minAllocatedUsdMicro: 10_000_000n,
  maxAllocatedUsdMicro: 1_000_000_000_000n,
  maxPairs: 20,
};

const POLICY_KEYS = new Set([
  "maxSingleBuyBps",
  "maxExposureBps",
  "dailyLossHaltBps",
  "drawdownHaltBps",
  "slippageBps",
  "minTradeIntervalSeconds",
  "authorizationTtlSeconds",
  "protectiveExit",
  "approvedPairIds",
]);

export type PolicyDraft = {
  policy: RiskPolicy;
  allocatedUsdMicro: bigint;
  expiresAt: Date;
};

export function resolvePolicy(
  input: unknown,
  approvedPairIds: unknown,
  allocatedUsd: unknown,
  now: Date,
): { ok: true; value: PolicyDraft } | { ok: false; message: string } {
  if (input !== undefined && (typeof input !== "object" || input === null || Array.isArray(input))) {
    return { ok: false, message: "Risk policy must be an object." };
  }
  const raw = (input ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!POLICY_KEYS.has(key)) return { ok: false, message: `Unknown policy field "${key}".` };
  }

  const pairs = approvedPairIds === undefined ? raw.approvedPairIds : approvedPairIds;
  const pairResult = parsePairs(pairs);
  if (!pairResult.ok) return pairResult;

  const allocated = typeof allocatedUsd === "string" ? parseUsdMicro(allocatedUsd) : null;
  if (allocated === null) return { ok: false, message: "Allocated virtual capital must be a USD decimal string." };
  if (allocated < CAPS.minAllocatedUsdMicro || allocated > CAPS.maxAllocatedUsdMicro) {
    return { ok: false, message: "Allocated virtual capital must be between 10 and 1,000,000 paper USD." };
  }

  const maxSingleBuyBps = integerField(raw, "maxSingleBuyBps", CONSERVATIVE_DEFAULTS.maxSingleBuyBps, 1, CAPS.maxSingleBuyBps, "Max single buy");
  if (typeof maxSingleBuyBps === "string") return { ok: false, message: maxSingleBuyBps };
  const maxExposureBps = integerField(raw, "maxExposureBps", CONSERVATIVE_DEFAULTS.maxExposureBps, 1, CAPS.maxExposureBps, "Max exposure");
  if (typeof maxExposureBps === "string") return { ok: false, message: maxExposureBps };
  const dailyLossHaltBps = integerField(raw, "dailyLossHaltBps", CONSERVATIVE_DEFAULTS.dailyLossHaltBps, 1, CAPS.dailyLossHaltBps, "Daily loss halt");
  if (typeof dailyLossHaltBps === "string") return { ok: false, message: dailyLossHaltBps };
  const drawdownHaltBps = integerField(raw, "drawdownHaltBps", CONSERVATIVE_DEFAULTS.drawdownHaltBps, 1, CAPS.drawdownHaltBps, "Drawdown halt");
  if (typeof drawdownHaltBps === "string") return { ok: false, message: drawdownHaltBps };
  const slippageBps = integerField(raw, "slippageBps", CONSERVATIVE_DEFAULTS.slippageBps, 0, CAPS.slippageBps, "Slippage");
  if (typeof slippageBps === "string") return { ok: false, message: slippageBps };
  const minTradeIntervalSeconds = integerField(
    raw,
    "minTradeIntervalSeconds",
    CONSERVATIVE_DEFAULTS.minTradeIntervalSeconds,
    CAPS.minTradeIntervalSeconds,
    CAPS.maxTradeIntervalSeconds,
    "Trade interval",
  );
  if (typeof minTradeIntervalSeconds === "string") return { ok: false, message: minTradeIntervalSeconds };
  const authorizationTtlSeconds = integerField(
    raw,
    "authorizationTtlSeconds",
    CONSERVATIVE_DEFAULTS.authorizationTtlSeconds,
    CAPS.minAuthorizationTtlSeconds,
    CAPS.maxAuthorizationTtlSeconds,
    "Authorization lifetime",
  );
  if (typeof authorizationTtlSeconds === "string") return { ok: false, message: authorizationTtlSeconds };

  if (raw.protectiveExit !== undefined && raw.protectiveExit !== CONSERVATIVE_DEFAULTS.protectiveExit) {
    return { ok: false, message: "Protective exit must be HALT_ENTRIES_AND_SIMULATE_FULL_EXIT." };
  }

  const expiresAt = new Date(now.getTime() + authorizationTtlSeconds * 1000);
  return {
    ok: true,
    value: {
      allocatedUsdMicro: allocated,
      expiresAt,
      policy: {
        version: POLICY_VERSION,
        maxSingleBuyBps,
        maxExposureBps,
        dailyLossHaltBps,
        drawdownHaltBps,
        slippageBps,
        minTradeIntervalSeconds,
        authorizationTtlSeconds,
        protectiveExit: CONSERVATIVE_DEFAULTS.protectiveExit,
        approvedPairIds: pairResult.ids,
      },
    },
  };
}

function parsePairs(value: unknown): { ok: true; ids: string[] } | { ok: false; message: string } {
  if (!Array.isArray(value) || value.length < 1 || value.length > CAPS.maxPairs) {
    return { ok: false, message: "Choose between 1 and 20 approved pools." };
  }
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !isPairId(item)) {
      return { ok: false, message: "Approved pools must be 20-byte addresses or 32-byte pair ids." };
    }
    const id = item.toLowerCase();
    if (!ids.includes(id)) ids.push(id);
  }
  if (!ids.length) return { ok: false, message: "Choose at least one approved pool." };
  return { ok: true, ids };
}

function integerField(raw: Record<string, unknown>, key: string, fallback: number, min: number, max: number, label: string): number | string {
  if (raw[key] === undefined) return fallback;
  const value = raw[key];
  if (typeof value !== "number" || !Number.isInteger(value)) return `${label} must be an integer.`;
  if (value < min || value > max) return `${label} must be from ${min} to ${max}. Looser than the provisional cap is rejected.`;
  return value;
}

export function pairAllowed(policy: RiskPolicy, pairId: string): boolean {
  return policy.approvedPairIds.includes(pairId.toLowerCase());
}
