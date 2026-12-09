import type { RiskPolicy } from "@/lib/agents/paper/types";
import { isAddress, parseUsdMicro } from "@/lib/agents/paper/units";

export const POLICY_VERSION = "risk-policy.v1";

/** V1 caps. Users may tighten. They may not loosen. Not loss guarantees. */
export const CAPS = {
  maxSingleBuyBps: 500,
  maxPoolExposureBps: 2_000,
  maxTokenExposureBps: 2_000,
  dailyLossHaltBps: 300,
  drawdownHaltBps: 1_000,
  slippageBps: 100,
  minTradeIntervalSeconds: 60,
  maxAuthorizationTtlSeconds: 7 * 24 * 60 * 60,
  minAllocatedUsdMicro: 10_000_000n,
  maxAllocatedUsdMicro: 1_000_000_000_000n,
} as const;

export const DEFAULTS = {
  maxSingleBuyBps: 500,
  maxPoolExposureBps: 2_000,
  maxTokenExposureBps: 2_000,
  dailyLossHaltBps: 300,
  drawdownHaltBps: 1_000,
  slippageBps: 100,
  minTradeIntervalSeconds: 300,
  authorizationTtlSeconds: CAPS.maxAuthorizationTtlSeconds,
} as const;

export function resolvePolicy(input: unknown, pools: unknown, tokens: unknown, allocatedUsd: unknown, now: Date) {
  const raw = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const allowed = new Set([...Object.keys(DEFAULTS), "approvedPoolIds", "approvedTokenAddresses"]);
  for (const key of Object.keys(raw)) if (!allowed.has(key)) return fail(`Unknown policy field ${key}.`);
  const approvedPoolIds = parseAddresses(pools === undefined ? raw.approvedPoolIds : pools, "pool");
  if (!approvedPoolIds.ok) return approvedPoolIds;
  const approvedTokenAddresses = parseAddresses(tokens === undefined ? raw.approvedTokenAddresses : tokens, "token");
  if (!approvedTokenAddresses.ok) return approvedTokenAddresses;
  const allocated = typeof allocatedUsd === "string" ? parseUsdMicro(allocatedUsd) : null;
  if (allocated === null || allocated < CAPS.minAllocatedUsdMicro || allocated > CAPS.maxAllocatedUsdMicro) {
    return fail("Allocated virtual capital must be a USD decimal between 10 and 1,000,000.");
  }
  const maxSingleBuyBps = integer(raw, "maxSingleBuyBps", DEFAULTS.maxSingleBuyBps, 1, CAPS.maxSingleBuyBps, "Max single buy");
  if (typeof maxSingleBuyBps === "string") return fail(maxSingleBuyBps);
  const maxPoolExposureBps = integer(raw, "maxPoolExposureBps", DEFAULTS.maxPoolExposureBps, 1, CAPS.maxPoolExposureBps, "Max pool exposure");
  if (typeof maxPoolExposureBps === "string") return fail(maxPoolExposureBps);
  const maxTokenExposureBps = integer(raw, "maxTokenExposureBps", DEFAULTS.maxTokenExposureBps, 1, CAPS.maxTokenExposureBps, "Max token exposure");
  if (typeof maxTokenExposureBps === "string") return fail(maxTokenExposureBps);
  const dailyLossHaltBps = integer(raw, "dailyLossHaltBps", DEFAULTS.dailyLossHaltBps, 1, CAPS.dailyLossHaltBps, "Daily loss halt");
  if (typeof dailyLossHaltBps === "string") return fail(dailyLossHaltBps);
  const drawdownHaltBps = integer(raw, "drawdownHaltBps", DEFAULTS.drawdownHaltBps, 1, CAPS.drawdownHaltBps, "Drawdown halt");
  if (typeof drawdownHaltBps === "string") return fail(drawdownHaltBps);
  const slippageBps = integer(raw, "slippageBps", DEFAULTS.slippageBps, 0, CAPS.slippageBps, "Slippage");
  if (typeof slippageBps === "string") return fail(slippageBps);
  const minTradeIntervalSeconds = integer(raw, "minTradeIntervalSeconds", DEFAULTS.minTradeIntervalSeconds, CAPS.minTradeIntervalSeconds, CAPS.maxAuthorizationTtlSeconds, "Trade interval");
  if (typeof minTradeIntervalSeconds === "string") return fail(minTradeIntervalSeconds);
  const authorizationTtlSeconds = integer(raw, "authorizationTtlSeconds", DEFAULTS.authorizationTtlSeconds, 60 * 60, CAPS.maxAuthorizationTtlSeconds, "Authorization lifetime");
  if (typeof authorizationTtlSeconds === "string") return fail(authorizationTtlSeconds);
  const policy: RiskPolicy = {
    version: POLICY_VERSION,
    maxSingleBuyBps,
    maxPoolExposureBps,
    maxTokenExposureBps,
    dailyLossHaltBps,
    drawdownHaltBps,
    slippageBps,
    minTradeIntervalSeconds,
    authorizationTtlSeconds,
    approvedPoolIds: approvedPoolIds.ids,
    approvedTokenAddresses: approvedTokenAddresses.ids,
  };
  return { ok: true as const, policy, allocatedUsdMicro: allocated, expiresAt: new Date(now.getTime() + authorizationTtlSeconds * 1000) };
}

/** True when next allows more than previous. That requires a new authorization version. */
export function permissionExpanded(previous: RiskPolicy, next: RiskPolicy, previousAllocated: bigint, nextAllocated: bigint): boolean {
  if (nextAllocated > previousAllocated) return true;
  if (next.authorizationTtlSeconds > previous.authorizationTtlSeconds) return true;
  if (next.maxSingleBuyBps > previous.maxSingleBuyBps) return true;
  if (next.maxPoolExposureBps > previous.maxPoolExposureBps) return true;
  if (next.maxTokenExposureBps > previous.maxTokenExposureBps) return true;
  if (next.dailyLossHaltBps > previous.dailyLossHaltBps) return true;
  if (next.drawdownHaltBps > previous.drawdownHaltBps) return true;
  if (next.slippageBps > previous.slippageBps) return true;
  if (next.minTradeIntervalSeconds < previous.minTradeIntervalSeconds) return true;
  if (next.approvedPoolIds.some((id) => !previous.approvedPoolIds.includes(id))) return true;
  if (next.approvedTokenAddresses.some((id) => !previous.approvedTokenAddresses.includes(id))) return true;
  return false;
}

function parseAddresses(value: unknown, label: string): { ok: true; ids: string[] } | { ok: false; message: string } {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) return fail(`Choose 1 to 20 approved ${label}s.`);
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !isAddress(item)) return fail(`Each approved ${label} must be an address.`);
    const id = item.toLowerCase();
    if (!ids.includes(id)) ids.push(id);
  }
  return { ok: true, ids };
}

function integer(raw: Record<string, unknown>, key: string, fallback: number, min: number, max: number, label: string): number | string {
  if (raw[key] === undefined) return fallback;
  const value = raw[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    return `${label} must be an integer from ${min} to ${max}.`;
  }
  return value;
}

function fail(message: string) {
  return { ok: false as const, message };
}
