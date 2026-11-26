import { callIntelligenceApi } from "./client";
import { intelligenceBackendMode, intelligenceUnavailableMessage, INTELLIGENCE_API_TOKEN_ENV } from "./config";
import { assertIntelligenceHostedSurface, sanitizeIntelligenceProxyBody } from "./security";

/**
 * Browser stays on the PairFi app origin. This BFF forwards owner-scoped research
 * requests to a separately hosted intelligence backend when configured.
 * No DB URLs are read here. Trading/signing stay off.
 */
export async function proxyIntelligenceRequest(input: {
  method: string;
  path: string;
  previewHost: string;
  ownerId: string;
  body?: unknown;
  headers?: Record<string, string>;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<{ status: number; body: unknown }> {
  assertIntelligenceHostedSurface({ executionAllowed: false, researchOnly: true });
  const env = input.env ?? process.env;
  const mode = intelligenceBackendMode(env);
  if (mode !== "remote-https") {
    return { status: 503, body: { error: intelligenceUnavailableMessage(mode), code: "INTELLIGENCE_BACKEND_UNAVAILABLE", executionAllowed: false } };
  }
  if (!input.ownerId) {
    return { status: 401, body: { error: "Sign in required.", executionAllowed: false } };
  }

  const result = await callIntelligenceApi({
    method: input.method,
    path: input.path,
    previewHost: input.previewHost,
    ownerId: input.ownerId,
    body: input.body,
    headers: input.headers,
    env,
    fetchImpl: input.fetchImpl,
  });

  const token = env[INTELLIGENCE_API_TOKEN_ENV] ?? "";
  const body = sanitizeIntelligenceProxyBody(result.body, [token]);
  if (body && typeof body === "object") {
    assertIntelligenceHostedSurface({ ...(body as object), executionAllowed: false });
  }
  return { status: result.status, body };
}
