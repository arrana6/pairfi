/** Server transport only. Browser never receives PAIRFI_INTELLIGENCE_API_TOKEN or DB URLs. */
if (typeof window !== "undefined") throw new Error("Intelligence hosted transport is server-only");

import { intelligenceApiBase, INTELLIGENCE_API_TOKEN_ENV } from "./config";

export type IntelligenceApiInput = {
  method: string;
  path: string;
  previewHost: string;
  ownerId?: string | null;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxResponseBytes?: number;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
};

export async function callIntelligenceApi(input: IntelligenceApiInput): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      performIntelligenceApi(input, controller.signal),
      new Promise<{ status: number; body: unknown }>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ status: 503, body: { error: "Intelligence backend timed out", code: "INTELLIGENCE_API_TIMEOUT" } });
        }, input.timeoutMs ?? 8_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function performIntelligenceApi(input: IntelligenceApiInput, signal: AbortSignal): Promise<{ status: number; body: unknown }> {
  const env = input.env ?? process.env;
  const base = intelligenceApiBase(env);
  const token = env[INTELLIGENCE_API_TOKEN_ENV] ?? "";
  if (!base || token.length < 32) {
    return { status: 503, body: { error: "Intelligence API is not configured", code: "INTELLIGENCE_API_NOT_CONFIGURED" } };
  }
  const headers = new Headers({
    authorization: `Bearer ${token}`,
    "x-pairfi-preview-host": input.previewHost,
    accept: "application/json",
  });
  if (input.ownerId) headers.set("x-pairfi-agent-owner", input.ownerId);
  for (const [key, value] of Object.entries(input.headers ?? {})) {
    if (/^authorization$/i.test(key)) continue;
    if (/^x-pairfi-agent-owner$/i.test(key)) continue;
    headers.set(key, value);
  }
  const hasBody = input.body !== undefined && input.method !== "GET" && input.method !== "HEAD";
  if (hasBody) headers.set("content-type", "application/json");
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const target = new URL(input.path, base);
    if (target.origin !== base.origin || target.username || target.password) {
      return { status: 503, body: { error: "Intelligence API path refused", code: "INTELLIGENCE_API_REFUSED" } };
    }
    const response = await fetchImpl(target, {
      method: input.method,
      headers,
      body: hasBody ? JSON.stringify(input.body) : undefined,
      cache: "no-store",
      redirect: "error",
      signal,
    });
    const limit = input.maxResponseBytes ?? 2_000_000;
    if (Number(response.headers.get("content-length")) > limit) {
      await response.body?.cancel();
      return { status: 502, body: null };
    }
    const reader = response.body?.getReader();
    signal.addEventListener(
      "abort",
      () => {
        void reader?.cancel().catch(() => undefined);
      },
      { once: true },
    );
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          return { status: 502, body: null };
        }
        chunks.push(value);
      }
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return { status: response.status, body: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
    } catch {
      return { status: response.status >= 500 ? response.status : 502, body: null };
    }
  } catch {
    return { status: 503, body: { error: "DEXOMO intelligence service is temporarily unavailable", code: "INTELLIGENCE_API_UNAVAILABLE" } };
  }
}
