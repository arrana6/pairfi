export class ProviderError extends Error {
  constructor(
    message: string,
    public status?: number,
    public provider?: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export type FetchJsonOptions = {
  timeoutMs?: number;
  attempts?: number;
  headers?: Record<string, string>;
  provider?: string;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Server-side JSON fetch: timeout, at most one retry with backoff, never infinite.
 * 4xx (except 429) is not retried.
 */
export async function fetchJson<T>(url: string, opts: FetchJsonOptions = {}): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const attempts = Math.min(Math.max(opts.attempts ?? 2, 1), 3);
  let last: Error | undefined;

  for (let i = 0; i < attempts; i++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ac.signal,
        headers: { accept: "application/json", ...(opts.headers ?? {}) },
        cache: "no-store",
      });
      if (res.status === 429 || res.status >= 500) {
        last = new ProviderError(`${opts.provider ?? "http"} ${res.status}`, res.status, opts.provider);
        if (i < attempts - 1) await sleep(400 * 2 ** i);
        continue;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new ProviderError(
          `${opts.provider ?? "http"} ${res.status}${body ? `: ${body.slice(0, 180)}` : ""}`,
          res.status,
          opts.provider,
        );
      }
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof ProviderError && err.status && err.status < 500 && err.status !== 429) throw err;
      last = err instanceof Error ? err : new Error(String(err));
      if (i < attempts - 1) await sleep(400 * 2 ** i);
    } finally {
      clearTimeout(timer);
    }
  }
  throw last ?? new ProviderError("request failed", undefined, opts.provider);
}

export async function fetchJsonOrNull<T>(url: string, opts: FetchJsonOptions = {}): Promise<T | null> {
  try {
    return await fetchJson<T>(url, opts);
  } catch {
    return null;
  }
}
