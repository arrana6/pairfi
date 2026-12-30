import { previewLockTrading } from "@/lib/data/mode";

export const HOSTED_TRADING_LOCK_MESSAGE = "Trading is locked in this preview.";

/** Inlined into the browser bundle by next.config when VERCEL=1. Client code cannot read VERCEL itself. */
export const HOSTED_TRADING_LOCK_PUBLIC_ENV = "NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK";

const LOCKED_WRITES = new Set([
  "launch",
  "buy",
  "sell",
  "graduate",
  "launchSecondaryPair",
  "swapExactTokensForTokens",
  "execute",
]);

function flagOn(value: string | undefined): boolean {
  const v = (value ?? "").toLowerCase().trim();
  return v === "true" || v === "1" || v === "yes";
}

/**
 * Hosted lock. A direct `process.env.NEXT_PUBLIC_…` read is required so Next can inline it
 * into client bundles. Dynamic `process.env[name]` is not inlined and would fail open in the browser.
 * Callers that pass an explicit env (tests, server stamping) use that object instead.
 */
export function hostedTradingLocked(env?: Record<string, string | undefined>): boolean {
  if (env) {
    if (flagOn(env.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK)) return true;
    return previewLockTrading(env);
  }
  if (flagOn(process.env.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK)) return true;
  return previewLockTrading();
}

/**
 * UI and handler gate.
 * On a hosted lock, a proxied false value and a missing config both stay closed.
 * Off-host, only an explicit true config flag locks, so local trading proofs stay open.
 */
export function tradingPathLocked(
  configPreviewLock: boolean | undefined,
  env?: Record<string, string | undefined>,
): boolean {
  if (hostedTradingLocked(env)) return true;
  return configPreviewLock === true;
}

/** Refuse a wallet write batch when it contains Launch, Buy, Sell, graduation, or secondary-pair signing. */
export function hostedWriteBlocked(functionNames: readonly string[], env?: Record<string, string | undefined>): boolean {
  if (!hostedTradingLocked(env)) return false;
  return functionNames.some((name) => LOCKED_WRITES.has(name));
}

/** Force previewLockTrading on a proxied /api/config body. Leaves non-JSON and off-host responses unchanged. */
export async function stampHostedConfigResponse(
  response: Response,
  env?: Record<string, string | undefined>,
): Promise<Response> {
  if (!hostedTradingLocked(env)) return response;
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("json")) return response;
  let body: unknown;
  try {
    body = await response.clone().json();
  } catch {
    return response;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return response;
  const headers = new Headers(response.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  return new Response(JSON.stringify({ ...body, previewLockTrading: true }), {
    status: response.status,
    headers,
  });
}
