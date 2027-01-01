import { hostedEnvironment } from "@/lib/server/hosted-environment";

// Server-only settings. The browser talks to same-origin Next routes.
export function oracleConfigured() { return Boolean(process.env.PAIRFI_DISCOVERY_API_URL); }

export class DiscoveryReadError extends Error {
  constructor(public readonly status: number) { super("Discovery API read failed"); }
}

/**
 * Read failures stay errors. A missing Discovery API or database must not be
 * rewritten into an empty catalog or a zero count. Upstream 404 is "not found"
 * only when the caller names that case; every other upstream status is unavailable.
 */
export function discoveryFailure(
  error: unknown,
  fallback: string,
  options?: { notFound?: string },
): { message: string; status: number } {
  if (error instanceof DiscoveryReadError) {
    if (error.status === 404 && options?.notFound) return { message: options.notFound, status: 404 };
    // A rejected Discovery request stays a client error. It is not rewritten as
    // an unavailable catalog, an empty history, or a missing market.
    if (error.status === 400) return { message: "Invalid discovery request.", status: 400 };
    return { message: "Discovery data is unavailable.", status: 503 };
  }
  const message = error instanceof Error && error.message.trim() ? error.message : fallback;
  return { message, status: 503 };
}

function discoveryEndpoint(path: string, body?: unknown, signal?: AbortSignal) {
  // The native service may call the unchanged, authenticated discovery API on
  // the same VM. This fixed loopback origin is never enabled on a hosted runtime.
  const localNative = process.env.PAIRFI_NATIVE_ORACLE === "1" &&
    process.env.PAIRFI_NATIVE_DISCOVERY_LOOPBACK === "1" && !process.env.PAIRFI_NATIVE_API_URL &&
    !hostedEnvironment();
  const base=localNative ? "http://127.0.0.1:4188/" : process.env.PAIRFI_DISCOVERY_API_URL;
  const token=process.env.PAIRFI_DISCOVERY_API_TOKEN;
  if(!base||!token)throw new Error("Oracle discovery API is not configured");
  const url=new URL(path,base.endsWith("/")?base:base+"/");
  if((url.protocol!=="https:"&&!localNative)||url.origin!==new URL(base).origin)throw new Error("Invalid discovery API origin");
  // The standalone native API has a 4.2s deadline. Leave time to return its
  // native-only fallback if discovery stalls; direct Vercel discovery reads
  // keep their existing deadline and never access the native database.
  const timeout = process.env.PAIRFI_NATIVE_ORACLE === "1" && !process.env.PAIRFI_NATIVE_API_URL ? 2200 : 4800;
  const deadline = AbortSignal.timeout(timeout);
  return { url, init: { method: body===undefined?"GET":"POST", headers: { Authorization: `Bearer ${token}`, ...(body===undefined?{}:{"Content-Type":"application/json"}) }, body: body===undefined?undefined:JSON.stringify(body), cache: "no-store" as const, signal: signal ? AbortSignal.any([signal, deadline]) : deadline, redirect: "error" as const } };
}

export async function oracleRead<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const { url, init } = discoveryEndpoint(path, body, signal);
  const response=await fetch(url, init);
  if(!response.ok)throw new DiscoveryReadError(response.status);
  return await response.json() as T;
}
