/**
 * Independent execution gate for reviewed proposals. Fails closed.
 * Hosted environments stay locked even if an upstream config reports false or is unavailable.
 * This gate never unlocks Launch, Buy, Sell, Graduation, or Secondary-pair creation elsewhere.
 */
export type ExecutionGate = { state: "LOCKED" | "PERMITTED"; reason: string };

function truthy(value: string | undefined): boolean {
  const v = (value ?? "").toLowerCase().trim();
  return v === "true" || v === "1" || v === "yes";
}

export function reviewExecutionGate(env: Record<string, string | undefined> = process.env, upstream?: { previewLockTrading?: boolean | null } | null): ExecutionGate {
  if (env.VERCEL === "1" || truthy(env.PAIRFI_HOSTED_PREVIEW)) return { state: "LOCKED", reason: "Trading is locked in this preview." };
  if (truthy(env.PAIRFI_PREVIEW_LOCK_TRADING)) return { state: "LOCKED", reason: "Trading is locked in this preview." };
  if (upstream === null || (upstream !== undefined && upstream.previewLockTrading !== false)) return { state: "LOCKED", reason: "Execution configuration is locked or unavailable." };
  if (env.PAIRFI_REVIEW_EXECUTION_PERMITTED !== "1") return { state: "LOCKED", reason: "Execution is not permitted in this environment." };
  return { state: "PERMITTED", reason: "Execution permitted in this local environment." };
}
