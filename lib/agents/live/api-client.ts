/** Server transport only. No session, private Agent, or database dependencies. */
if (typeof window !== "undefined") throw new Error("Agents transport is server-only");

export function agentsApiConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return agentsApiBase(env) != null;
}

export function agentsApiBase(env: Record<string, string | undefined> = process.env): URL | null {
  const raw = env.PAIRFI_AGENTS_API_URL?.trim();
  const token = env.PAIRFI_AGENTS_API_TOKEN ?? "";
  if (!raw || token.length < 32) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.hash) return null;
    if (url.protocol === "https:") return url;
    if (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost")) return url;
    return null;
  } catch {
    return null;
  }
}

/** Server-side Oracle call. The bearer is attached here and is not returned to the browser. */
type AgentsApiInput = {
  method: string;
  path: string;
  previewHost: string;
  ownerId?: string | null;
  body?: unknown;
  timeoutMs?: number;
  maxResponseBytes?: number;
};

export async function callAgentsApi(input: AgentsApiInput): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      performAgentsApi(input, controller.signal),
      new Promise<{ status: number; body: unknown }>(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve({ status: 503, body: null }); }, input.timeoutMs ?? 8000);
      }),
    ]);
  } finally { clearTimeout(timer); controller.abort(); }
}

async function performAgentsApi(input: AgentsApiInput, signal: AbortSignal): Promise<{ status: number; body: unknown }> {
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
    const target = new URL(input.path, base);
    if (target.origin !== base.origin || target.username || target.password) return { status: 503, body: null };
    const response = await fetch(target, {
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
    signal.addEventListener("abort", () => { void reader?.cancel().catch(() => undefined); }, { once: true });
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return { status: 502, body: null }; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    try { return { status: response.status, body: JSON.parse(new TextDecoder().decode(bytes)) as unknown }; }
    catch { return { status: response.status >= 500 ? response.status : 502, body: null }; }
  } catch {
    return { status: 503, body: { error: "PairFi Agents service is temporarily unavailable", code: "AGENTS_API_UNAVAILABLE" } };
  }
}
