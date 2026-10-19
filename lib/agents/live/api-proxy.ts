import { agentRequestIdentity } from "@/lib/agents/live/identity-context";
/** Server-only proxy. The browser never receives PAIRFI_AGENTS_API_TOKEN. */

import { agentsApiBase, agentsApiConfigured } from "./api-client";
export { agentsApiBase, agentsApiConfigured, callAgentsApi } from "./api-client";

export function withAgentsApi<R extends Request, A extends unknown[]>(handler: (req: R, ...args: A) => Promise<Response>) {
  return async (req: R, ...args: A): Promise<Response> => {
    const { readAgentOwnerId } = await import("@/lib/agents/definitions/owner");
    const ownerId = await readAgentOwnerId();
    if (!agentsApiConfigured()) return agentRequestIdentity.run(ownerId, () => handler(req, ...args));
    return proxyAgentsApi(req, { ownerId });
  };
}

export async function proxyAgentsApi(req: Request, options: { adminWallet?: string; ownerId?: string | null; timeoutMs?: number; reviewerContext?: string; requestId?: string } = {}): Promise<Response> {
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
  // Signed, request-bound reviewer context. A bare wallet header is never review authority.
  if (options.reviewerContext) headers.set("x-pairfi-reviewer-context", options.reviewerContext);
  if (options.requestId) headers.set("x-pairfi-request-id", options.requestId);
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
