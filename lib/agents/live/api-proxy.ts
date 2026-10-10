import { agentRequestIdentity } from "@/lib/agents/live/identity-context";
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
    const { readAgentOwnerId } = await import("@/lib/agents/definitions/owner");
    const ownerId = await readAgentOwnerId();
    if (!agentsApiConfigured()) return agentRequestIdentity.run(ownerId, () => handler(req, ...args));
    return proxyAgentsApi(req, { ownerId });
  };
}

export async function proxyAgentsApi(req: Request, options: { adminWallet?: string; ownerId?: string | null; timeoutMs?: number } = {}): Promise<Response> {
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
  if (options.ownerId) headers.set("x-pairfi-agent-owner", options.ownerId);
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  try {
    const response = await fetch(new URL(original.pathname + original.search, base), {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer(),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 4500),
    });
    return new Response(await response.arrayBuffer(), {
      status: response.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch {
    return Response.json({ error: "PairFi Agents service is temporarily unavailable", code: "AGENTS_API_UNAVAILABLE" }, { status: 503 });
  }
}

/** Server-side Oracle call. The bearer is attached here and is not returned to the browser. */
export async function callAgentsApi(input: {
  method: string;
  path: string;
  previewHost: string;
  ownerId?: string | null;
  body?: unknown;
  timeoutMs?: number;
}): Promise<{ status: number; body: unknown }> {
  const base = agentsApiBase();
  const token = process.env.PAIRFI_AGENTS_API_TOKEN ?? "";
  if (!base || token.length < 32) {
    return { status: 503, body: { error: "Agents API is not configured", code: "AGENTS_API_NOT_CONFIGURED" } };
  }
  const headers = new Headers({
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": input.previewHost,
    accept: "application/json",
  });
  if (input.ownerId) headers.set("x-pairfi-agent-owner", input.ownerId);
  const hasBody = input.body !== undefined && input.method !== "GET" && input.method !== "HEAD";
  if (hasBody) headers.set("content-type", "application/json");
  try {
    const response = await fetch(new URL(input.path, base), {
      method: input.method,
      headers,
      body: hasBody ? JSON.stringify(input.body) : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(input.timeoutMs ?? 8000),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) as unknown : null };
  } catch {
    return { status: 503, body: { error: "PairFi Agents service is temporarily unavailable", code: "AGENTS_API_UNAVAILABLE" } };
  }
}
