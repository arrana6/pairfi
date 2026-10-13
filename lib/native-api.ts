/** Server-only transport. No database credential or service token reaches the browser. */

export function nativeApiProxyConfigured(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env.PAIRFI_NATIVE_API_URL?.trim();
  const token = env.PAIRFI_NATIVE_API_TOKEN ?? "";
  if (!raw || token.length < 32) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

/** Hosted Preview must not write or read native 46630 state through local Prisma / Neon. */
export function shouldRefuseHostedLocalNative(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL === "1" && !nativeApiProxyConfigured(env);
}

export function hostedNativeUnavailableResponse(): Response {
  return Response.json(
    {
      error:
        "PairFi native 46630 API is not configured. Token details and creator data stay unavailable until PAIRFI_NATIVE_API_URL and PAIRFI_NATIVE_API_TOKEN are set.",
      code: "NATIVE_API_NOT_CONFIGURED",
    },
    { status: 503 },
  );
}

/** Server-side read of one native route. Never sends a browser Origin header. */
export async function readNativeJson(pathname: string, previewHost: string, signal?: AbortSignal): Promise<unknown | null> {
  if (!nativeApiProxyConfigured() || !/^pairfi-[a-z0-9-]+-me-deb8\.vercel\.app$/.test(previewHost)) return null;
  const base = new URL(process.env.PAIRFI_NATIVE_API_URL!.trim());
  const token = process.env.PAIRFI_NATIVE_API_TOKEN!;
  try {
    const response = await fetch(new URL(pathname, base), {
      headers: { authorization: `Bearer ${token}`, "x-pairfi-preview-host": previewHost },
      cache: "no-store",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(4500)]) : AbortSignal.timeout(4500),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export function withNativeApi<R extends Request, A extends unknown[]>(handler: (req: R, ...args: A) => Promise<Response>) {
  return async (req: R, ...args: A): Promise<Response> => {
    if (process.env.VERCEL === "1" && !nativeApiProxyConfigured()) return hostedNativeUnavailableResponse();
    if (!process.env.PAIRFI_NATIVE_API_URL) return handler(req, ...args);
    const base = new URL(process.env.PAIRFI_NATIVE_API_URL);
    const token = process.env.PAIRFI_NATIVE_API_TOKEN;
    if (base.protocol !== "https:" || !token || token.length < 32) return Response.json({ error: "Native API is not configured", code: "NATIVE_API_NOT_CONFIGURED" }, { status: 503 });
    const original = new URL(req.url);
    const headers = new Headers({ authorization: `Bearer ${token}`, "x-pairfi-preview-host": original.host });
    for (const name of ["content-type", "cookie", "user-agent"]) {
      const value = req.headers.get(name);
      if (value) headers.set(name, value);
    }
    // SIWE sees the actual Preview origin, never the tunnel origin or a caller's forwarded host.
    if (req.headers.get("origin")) headers.set("x-pairfi-browser-origin", req.headers.get("origin")!);
    try {
      const response = await fetch(new URL(original.pathname + original.search, base), {
        method: req.method, headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer(),
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4500),
      });
      const outputHeaders = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
      for (const cookie of response.headers.getSetCookie()) outputHeaders.append("set-cookie", cookie);
      const retry = response.headers.get("retry-after");
      if (retry) outputHeaders.set("retry-after", retry);
      return new Response(await response.arrayBuffer(), { status: response.status, headers: outputHeaders });
    } catch {
      return Response.json({ error: "PairFi native service is temporarily unavailable", code: "NATIVE_API_UNAVAILABLE" }, { status: 503 });
    }
  };
}
