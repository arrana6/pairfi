import type { PermissionRow } from "../db/store.ts";

export type PolicyDecision =
  | { ok: true }
  | { ok: false; code: string; message: string; disposition: "SKIPPED" | "BLOCKED" };

const BLOCKED = new Set(["PERMISSION_REVOKED", "PERMISSION_EXPIRED", "DELEGATION_INVALID"]);

export function decideAutonomousPolicy(input: {
  permission: PermissionRow | null;
  pairId: string;
  side: "BUY" | "SELL";
  notionalUsdMicro: bigint;
  slippageBps: number;
  totalSpendUsdMicro: bigint;
  dailySpendUsdMicro: bigint;
  now: Date;
}): PolicyDecision {
  const { permission } = input;
  if (!permission) {
    return blocked("DELEGATION_INVALID", "Agent has no signed scoped delegation");
  }
  if (permission.revokedAt) {
    return blocked("PERMISSION_REVOKED", "Scoped delegation was revoked");
  }
  if (Date.parse(permission.expiresAt) <= input.now.getTime()) {
    return blocked("PERMISSION_EXPIRED", "Scoped delegation is expired");
  }
  if (!permission.allowedMarkets.map((item) => item.toLowerCase()).includes(input.pairId.toLowerCase())) {
    return skipped("MARKET_NOT_ALLOWED", "Market is outside the agent allowlist");
  }
  if (!permission.allowedSides.map((item) => item.toUpperCase()).includes(input.side)) {
    return skipped("SIDE_NOT_ALLOWED", `${input.side} is not an allowed side`);
  }
  if (input.slippageBps > permission.maxSlippageBps) {
    return skipped("SLIPPAGE_EXCEEDED", "Order slippage is above the delegation max");
  }
  if (input.notionalUsdMicro > BigInt(permission.maxNotionalUsdMicro)) {
    return skipped("MAX_NOTIONAL_EXCEEDED", "Order notional is above the per-order max");
  }
  if (input.side === "BUY" && input.totalSpendUsdMicro + input.notionalUsdMicro > BigInt(permission.totalSpendCapUsdMicro)) {
    return skipped("TOTAL_SPEND_CAP_EXCEEDED", "Order would exceed the total spend cap");
  }
  if (input.side === "BUY" && input.dailySpendUsdMicro + input.notionalUsdMicro > BigInt(permission.dailySpendCapUsdMicro)) {
    return skipped("DAILY_SPEND_CAP_EXCEEDED", "Order would exceed the daily spend cap");
  }
  return { ok: true };
}

function skipped(code: string, message: string): PolicyDecision {
  return { ok: false, code, message, disposition: "SKIPPED" };
}

function blocked(code: string, message: string): PolicyDecision {
  return { ok: false, code, message, disposition: BLOCKED.has(code) ? "BLOCKED" : "SKIPPED" };
}
