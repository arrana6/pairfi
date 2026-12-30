import { PublicReadError, REQUEST_DEADLINE_MS } from "./query-state";

/** One logical attempt, including response parsing, has a single total deadline. No hidden retries. */
export async function publicJson<T>(path: string, signal?: AbortSignal, fetcher: typeof fetch = fetch, deadline = REQUEST_DEADLINE_MS): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const res = await fetcher(path, { credentials: "include", cache: "no-store", signal: controller.signal });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          const retry = res.headers.get("retry-after");
          const retryAt = retry ? (/^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry)) : 0;
          throw new PublicReadError(res.status, body?.code, Number.isFinite(retryAt) ? retryAt : 0, body?.identity);
        }
        return body as T;
      })(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => { abort(); reject(new PublicReadError(504, "TIMEOUT")); }, deadline); }),
    ]);
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}
