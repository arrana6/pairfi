// Server-only settings. The browser talks to same-origin Next routes.
export function oracleConfigured() { return Boolean(process.env.PAIRFI_DISCOVERY_API_URL); }
export class DiscoveryReadError extends Error {
  constructor(public readonly status: number) { super("Discovery API read failed"); }
}
export async function oracleRead<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  // The native service may call the unchanged, authenticated discovery API on
  // the same VM. This fixed loopback origin is never enabled in Vercel.
  const localNative = process.env.PAIRFI_NATIVE_ORACLE === "1" &&
    process.env.PAIRFI_NATIVE_DISCOVERY_LOOPBACK === "1" && !process.env.PAIRFI_NATIVE_API_URL;
  const base=localNative ? "http://127.0.0.1:4188/" : process.env.PAIRFI_DISCOVERY_API_URL;
  const token=process.env.PAIRFI_DISCOVERY_API_TOKEN;
  if(!base||!token)throw new Error("Oracle discovery API is not configured");
  const url=new URL(path,base.endsWith("/")?base:base+"/");
  if((url.protocol!=="https:"&&!localNative)||url.origin!==new URL(base).origin)throw new Error("Invalid discovery API origin");
  // The standalone native API has a 4.2s deadline. Leave time to return its
  // native-only fallback if discovery stalls; direct Vercel discovery reads
  // keep their existing deadline and never access the native database.
  const timeout = process.env.PAIRFI_NATIVE_ORACLE === "1" && !process.env.PAIRFI_NATIVE_API_URL ? 2200 : 4800;
  const response=await fetch(url,{method:body===undefined?"GET":"POST",headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{"Content-Type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",signal:signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),redirect:"error"});
  if(!response.ok)throw new DiscoveryReadError(response.status);
  return await response.json() as T;
}
