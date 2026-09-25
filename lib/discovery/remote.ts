// Server-only settings. The browser talks to same-origin Next routes.
export function oracleConfigured() { return Boolean(process.env.PAIRFI_DISCOVERY_API_URL); }
export async function oracleRead<T>(path: string, body?: unknown): Promise<T> {
  const base=process.env.PAIRFI_DISCOVERY_API_URL;
  const token=process.env.PAIRFI_DISCOVERY_API_TOKEN;
  if(!base||!token)throw new Error("Oracle discovery API is not configured");
  const url=new URL(path,base.endsWith("/")?base:base+"/");
  if(url.protocol!=="https:"||url.origin!==new URL(base).origin)throw new Error("Invalid discovery API origin");
  const response=await fetch(url,{method:body===undefined?"GET":"POST",headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{"Content-Type":"application/json"})},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(4800),redirect:"error"});
  if(!response.ok)throw new Error("Oracle discovery temporarily unavailable");
  return await response.json() as T;
}
