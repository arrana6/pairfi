/** Server-only transport. No database credential or service token reaches the browser. */
export function withNativeApi<R extends Request, A extends unknown[]>(handler: (req: R, ...args: A) => Promise<Response>) {
  return async (req: R, ...args: A): Promise<Response> => {
    if (!process.env.PAIRFI_NATIVE_API_URL) return handler(req, ...args);
    const base = new URL(process.env.PAIRFI_NATIVE_API_URL);
    const token = process.env.PAIRFI_NATIVE_API_TOKEN;
    if (base.protocol !== "https:" || !token || token.length < 32) return Response.json({ error: "Native API is not configured" }, { status: 503 });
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
