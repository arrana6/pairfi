import { redactRpcCredentials } from "@/lib/http/redact-rpc";

export const rpcRuntimeStats = { retries: 0, failures: 0, scheduled: 0, rateLimits: 0 };

export function resetRpcRuntimeStats() {
  rpcRuntimeStats.retries = 0;
  rpcRuntimeStats.failures = 0;
  rpcRuntimeStats.scheduled = 0;
  rpcRuntimeStats.rateLimits = 0;
}

type SchedulerState = {
  inFlight: number;
  queue: Array<() => void>;
  nextStartAt: number;
  pauseUntil: number;
};

const rpcScheduler: SchedulerState = { inFlight: 0, queue: [], nextStartAt: 0, pauseUntil: 0 };

function schedulerLimits() {
  const max = Number(process.env.DISCOVERY_RPC_MAX_INFLIGHT ?? 4);
  const gap = Number(process.env.DISCOVERY_RPC_MIN_INTERVAL_MS ?? 40);
  return {
    max: Number.isFinite(max) ? Math.max(1, Math.min(8, Math.floor(max))) : 2,
    gapMs: Number.isFinite(gap) ? Math.max(0, Math.min(5_000, Math.floor(gap))) : 80,
  };
}

/** Pause every queued discovery RPC after a 429. The retrying caller still uses its own backoff. */
export function noteRpcRateLimit(ms: number, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return;
  rpcRuntimeStats.rateLimits += 1;
  rpcScheduler.pauseUntil = Math.max(rpcScheduler.pauseUntil, now + Math.min(90_000, ms));
}

export function resetRpcSchedulerForTests() {
  rpcScheduler.inFlight = 0;
  rpcScheduler.queue = [];
  rpcScheduler.nextStartAt = 0;
  rpcScheduler.pauseUntil = 0;
}

function waitMs(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/**
 * One in-process gate for discovery HTTP. viem calls take a slot here so the
 * indexer cannot fan out one eth_getBlock per header beside getLogs.
 * A 429 pauses new starts until the shared deadline.
 */
export async function scheduleRpc<T>(fn: () => Promise<T>): Promise<T> {
  const { max, gapMs } = schedulerLimits();
  for (;;) {
    const pause = rpcScheduler.pauseUntil - Date.now();
    if (pause > 0) {
      await waitMs(pause);
      continue;
    }
    if (rpcScheduler.inFlight >= max) {
      await new Promise<void>((resolve) => rpcScheduler.queue.push(resolve));
      continue;
    }
    const gapWait = rpcScheduler.nextStartAt - Date.now();
    if (gapWait > 0) {
      await waitMs(gapWait);
      continue;
    }
    rpcScheduler.inFlight += 1;
    rpcScheduler.nextStartAt = Date.now() + gapMs;
    rpcRuntimeStats.scheduled += 1;
    break;
  }
  try {
    return await fn();
  } finally {
    rpcScheduler.inFlight -= 1;
    const next = rpcScheduler.queue.shift();
    if (next) next();
  }
}

/** Discovery transport fetch. Scheduling lives here so retries and getLogs share one limiter. */
export function scheduledDiscoveryFetch(input: RequestInfo | URL, init?: RequestInit, opts?: { rateLimitPauseMs?: number }): Promise<Response> {
  return scheduleRpc(async () => {
    const response = await fetch(input, init);
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const fallback = opts?.rateLimitPauseMs ?? 15_000;
      noteRpcRateLimit(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1_000 : fallback);
    }
    return response;
  });
}

export type RpcRetryOptions = {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

export type RpcErrorLike = {
  status?: number;
  code?: number | string;
  message?: string;
  shortMessage?: string;
  details?: unknown;
  name?: string;
  cause?: unknown;
};

const RANGE_TOO_LARGE =
  /query returned more than|log response size|block range|too many results|limit exceeded|exceeds limit|more than \d+ results|logs matched by query exceeds/;

/** Walk viem/provider wrappers so "An unknown RPC error occurred." still exposes the real cause. */
export function collectErrorText(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  const seen = new Set<unknown>();
  for (let i = 0; i < 6 && current && !seen.has(current); i += 1) {
    seen.add(current);
    if (typeof current === "string") {
      parts.push(current);
      break;
    }
    const e = current as RpcErrorLike;
    for (const value of [e.name, e.shortMessage, e.message, e.details, e.code, e.status]) {
      if (value == null || value === "") continue;
      parts.push(String(value));
    }
    current = e.cause;
  }
  return parts.join(" ");
}

const RPC_URL_PATTERN = /\b(?:https?|wss?):\/\/[^\s"'\\]+/gi;
const RPC_USERINFO_PATTERN = /\/\/[^/\s:@]+:[^/\s@]+@/g;
const ALCHEMY_HOST_PATTERN = /\b(?:[a-z0-9-]+\.)*alchemy\.com\b/gi;
const ALCHEMY_V2_PATH_PATTERN = /\/v2\/[A-Za-z0-9_-]{8,}/g;

function collectRpcUrlFields(err: unknown): string[] {
  const urls: string[] = [];
  let current: unknown = err;
  const seen = new Set<unknown>();
  for (let i = 0; i < 6 && current && !seen.has(current); i += 1) {
    seen.add(current);
    if (typeof current === "string") break;
    const url = (current as { url?: unknown }).url;
    if (typeof url === "string" && url) urls.push(url);
    current = (current as RpcErrorLike).cause;
  }
  return urls;
}

function rpcSecretFragments(url: string): string[] {
  const fragments = [url];
  try {
    const parsed = new URL(url);
    if (parsed.hostname) fragments.push(parsed.hostname);
    if (parsed.pathname && parsed.pathname !== "/") fragments.push(parsed.pathname);
    const credential = parsed.pathname.split("/").filter(Boolean).at(-1);
    if (credential && credential.length >= 8) fragments.push(credential);
  } catch {
    if (url.startsWith("/v2/")) fragments.push(url);
  }
  return fragments;
}

/** Strip RPC URLs and credentials so writer logs never carry the endpoint or key. */
export function redactRpcSecrets(text: string, extraUrls: string[] = []): string {
  let redacted = text;
  const configured = process.env.DISCOVERY_RPC_URL?.trim();
  const urls = [...extraUrls, configured].filter((value): value is string => Boolean(value));
  const fragments = [...new Set(urls.flatMap(rpcSecretFragments))].sort((left, right) => right.length - left.length);
  for (const fragment of fragments) {
    redacted = redacted.split(fragment).join("[redacted-rpc-url]");
  }
  return redacted
    .replace(RPC_URL_PATTERN, "[redacted-rpc-url]")
    .replace(RPC_USERINFO_PATTERN, "//[redacted]@")
    .replace(ALCHEMY_HOST_PATTERN, "[redacted-rpc-url]")
    .replace(ALCHEMY_V2_PATH_PATTERN, "[redacted-rpc-url]");
}

export function formatRpcError(err: unknown): string {
  const text = redactRpcSecrets(collectErrorText(err), collectRpcUrlFields(err)).replace(/\s+/g, " ").trim();
  if (!text) return "unknown_rpc_error";
  return redactRpcCredentials(text.slice(0, 400));
}

export function isRateLimited(err: unknown): boolean {
  const e = err as RpcErrorLike;
  const status = e?.status ?? (e as { statusCode?: number }).statusCode;
  const code = e?.code ?? (e.cause as RpcErrorLike | undefined)?.code;
  const message = collectErrorText(err).toLowerCase();
  if (status === 429) return true;
  if (code === -32005 || code === "429" || code === 429) return true;
  return /rate limit|too many requests|429|over rate|capacity/.test(message);
}

export function rateLimitResetMs(err: unknown): number | null {
  const text = collectErrorText(err);
  const match = text.match(/reset in (\d+) seconds/i);
  if (!match) return null;
  const sec = Number(match[1]);
  if (!Number.isFinite(sec) || sec <= 0) return null;
  return Math.min(90_000, sec * 1_000);
}

export function isRangeTooLarge(err: unknown): boolean {
  return RANGE_TOO_LARGE.test(collectErrorText(err).toLowerCase());
}

const ADDRESS_FILTER_TOO_LARGE =
  /exceed max addresses|addresses or topics per search position|specify less number of address|too many addresses/;

/** Provider rejected the address list. Split addresses; do not treat this as an empty range. */
export function isAddressFilterTooLarge(err: unknown): boolean {
  return ADDRESS_FILTER_TOO_LARGE.test(collectErrorText(err).toLowerCase());
}

export function isCloudflareChallenge(err: unknown): boolean {
  const e = err as RpcErrorLike;
  const status = e?.status ?? (e as { statusCode?: number }).statusCode;
  const message = collectErrorText(err).toLowerCase();
  if (status === 403) return true;
  return /just a moment|cloudflare|cf-ray|attention required/.test(message);
}

/**
 * DNS and connect failures. Narrow on purpose: rate limits, timeouts, and HTTP 5xx stay
 * retryable for the long-lived tail. `DISCOVERY_ONCE` uses this to stop instead of looping.
 */
export function isPersistentTransportRpcError(err: unknown): boolean {
  const e = err as RpcErrorLike;
  const nested = e?.cause as RpcErrorLike | undefined;
  const deep = nested?.cause as RpcErrorLike | undefined;
  const codes = [e?.code, nested?.code, deep?.code].filter((code) => code != null).map((code) => String(code));
  if (codes.some((code) => code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ECONNREFUSED" || code === "ENETUNREACH" || code === "EHOSTUNREACH")) {
    return true;
  }
  return /enotfound|eai_again|getaddrinfo|econnrefused|enettunreach|ehostunreach/.test(collectErrorText(err).toLowerCase());
}

/**
 * Outer-loop budget for `DISCOVERY_ONCE` after `withRpcRetry` has already given up.
 * Persistent DNS/connect errors stop on the first outer failure. Other retryable errors
 * get a few more outer attempts, then once-mode exits non-zero. Unset `DISCOVERY_ONCE`
 * does not consult this.
 */
export const DISCOVERY_ONCE_RETRY_LIMIT = 3;

export function onceModeShouldStop(err: unknown, consecutiveFailures: number, retryable: boolean): boolean {
  if (!retryable) return true;
  if (isPersistentTransportRpcError(err)) return true;
  return consecutiveFailures >= DISCOVERY_ONCE_RETRY_LIMIT;
}

export function isRetryableRpcError(err: unknown): boolean {
  if (isRangeTooLarge(err)) return false;
  if (isRateLimited(err)) return true;
  if (isCloudflareChallenge(err)) return true;
  const e = err as RpcErrorLike;
  const nested = e?.cause as RpcErrorLike | undefined;
  const deep = nested?.cause as RpcErrorLike | undefined;
  const message = collectErrorText(err).toLowerCase();
  const code = e?.code ?? nested?.code ?? deep?.code;
  const status = e?.status ?? (e as { statusCode?: number }).statusCode;
  if (status === 403 || status === 502 || status === 503 || status === 504) return true;
  if (code === -32000 || code === -32603 || code === "TIMEOUT" || code === "ECONNRESET" || code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ETIMEDOUT" || code === "ECONNABORTED") {
    return true;
  }
  return /timeout|temporar|econnreset|socket hang|503|502|504|403|header not found|fetch failed|http request failed|enotfound|eai_again|network|econnrefused|enettunreach|unknown rpc error|etimedout|econnaborted|just a moment|cloudflare/.test(message);
}

/** Split getLogs when the window is too wide. Do not split DNS or Cloudflare 403. */
export function shouldSplitGetLogs(err: unknown, span: bigint, minSpan = 50n): boolean {
  if (isCloudflareChallenge(err)) return false;
  const message = collectErrorText(err).toLowerCase();
  if (/enotfound|eai_again/.test(message) && !RANGE_TOO_LARGE.test(message)) return false;
  // Provider range caps such as Alchemy Free's 10-block eth_getLogs limit can
  // reject windows below the historical 50-block timeout floor. Split those
  // down to a single block.
  if (isRangeTooLarge(err)) return span >= 1n;
  if (span < minSpan) return false;
  return /timeout|http request failed|unknown rpc error|503|502|504|header not found/.test(message);
}

function delay(ms: number, sleep?: (ms: number) => Promise<void>): Promise<void> {
  if (sleep) return sleep(ms);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRpcRetry<T>(fn: () => Promise<T>, opts: RpcRetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 5;
  const base = opts.baseDelayMs ?? 200;
  const max = opts.maxDelayMs ?? 8_000;
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (attempt === retries || !isRetryableRpcError(err)) {
        rpcRuntimeStats.failures += 1;
        throw err;
      }
      rpcRuntimeStats.retries += 1;
      const exp = Math.min(max, base * 2 ** attempt);
      const jitter = Math.floor(exp / 4);
      let wait = exp + (jitter ? Math.floor(Math.random() * jitter) : 0);
      if (isRateLimited(err)) {
        const reset = rateLimitResetMs(err) ?? 15_000;
        wait = Math.min(90_000, Math.max(wait, reset));
        noteRpcRateLimit(wait);
      }
      await delay(wait, opts.sleep);
    }
  }
  throw last;
}

export function shrinkRange(fromBlock: bigint, toBlock: bigint): Array<{ from: bigint; to: bigint }> {
  if (toBlock <= fromBlock) return [{ from: fromBlock, to: toBlock }];
  const mid = fromBlock + (toBlock - fromBlock) / 2n;
  return [
    { from: fromBlock, to: mid },
    { from: mid + 1n, to: toBlock },
  ];
}
