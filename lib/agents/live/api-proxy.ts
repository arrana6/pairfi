/** Server-only proxy. The browser never receives PAIRFI_AGENTS_API_TOKEN. */

export function agentsApiConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return agentsApiBase(env) != null;
}

export function agentsApiBase(env: Record<string, string | undefined> = process.env): URL | null {
  const raw = env.PAIRFI_AGENTS_API_URL?.trim();
  const token = env.PAIRFI_AGENTS_API_TOKEN ?? "";
  if (!raw || token.length < 32) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") return url;
    if (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost")) return url;
    return null;
  } catch {
    return null;
  }
}

export function withAgentsApi<R extends Request, A extends unknown[]>(handler: (req: R, ...args: A) => Promise<Response>) {
  return async (req: R, ...args: A): Promise<Response> => {
    if (!agentsApiConfigured()) return handler(req, ...args);
    return proxyAgentsApi(req);
  };
}

export async function proxyAgentsApi(req: Request, options: { adminWallet?: string } = {}): Promise<Response> {
  const base = agentsApiBase();
  const token = process.env.PAIRFI_AGENTS_API_TOKEN ?? "";
  if (!base || token.length < 32) {
    return Response.json({ error: "Agents API is not configured", code: "AGENTS_API_NOT_CONFIGURED" }, { status: 503 });
  }
  const original = new URL(req.url);
  const headers = new Headers({
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": original.host,
  });
  if (options.adminWallet) headers.set("x-pairfi-admin-wallet", options.adminWallet);
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  try {
    const response = await fetch(new URL(original.pathname + original.search, base), {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer(),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(4500),
    });
    return new Response(await response.arrayBuffer(), {
      status: response.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch {
    return Response.json({ error: "PairFi Agents service is temporarily unavailable", code: "AGENTS_API_UNAVAILABLE" }, { status: 503 });
  }
}
