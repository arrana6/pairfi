export const rpcRuntimeStats = { retries: 0, failures: 0 };

export function resetRpcRuntimeStats() {
  rpcRuntimeStats.retries = 0;
  rpcRuntimeStats.failures = 0;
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
  return text.slice(0, 400);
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
