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
  details?: unknown;
};

export function isRateLimited(err: unknown): boolean {
  const e = err as RpcErrorLike & { cause?: RpcErrorLike; shortMessage?: string };
  const status = e?.status ?? (e as { statusCode?: number }).statusCode;
  const code = e?.code ?? e?.cause?.code;
  const message = `${e?.message ?? ""} ${e?.shortMessage ?? ""} ${e?.cause?.message ?? ""}`.toLowerCase();
  if (status === 429) return true;
  if (code === -32005 || code === "429" || code === 429) return true;
  return /rate limit|too many requests|429|over rate|capacity/.test(message);
}

export function isRetryableRpcError(err: unknown): boolean {
  if (isRateLimited(err)) return true;
  const e = err as RpcErrorLike & { shortMessage?: string; cause?: RpcErrorLike & { cause?: RpcErrorLike } };
  const nested = e?.cause;
  const deep = nested?.cause;
  const message = `${e?.message ?? ""} ${e?.shortMessage ?? ""} ${nested?.message ?? ""} ${nested?.code ?? ""} ${deep?.message ?? ""} ${deep?.code ?? ""}`.toLowerCase();
  const code = e?.code ?? nested?.code ?? deep?.code;
  if (code === -32000 || code === -32603 || code === "TIMEOUT" || code === "ECONNRESET" || code === "ENOTFOUND" || code === "EAI_AGAIN") return true;
  return /timeout|temporar|econnreset|socket hang|503|502|504|header not found|block range|fetch failed|http request failed|enotfound|eai_again|network|econnrefused|enettunreach/.test(message);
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
      const wait = exp + (jitter ? Math.floor(Math.random() * jitter) : 0);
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

export function isRangeTooLarge(err: unknown): boolean {
  const message = `${(err as Error)?.message ?? ""}`.toLowerCase();
  return /query returned more than|log response size|block range|too many results|limit exceeded|exceeds limit|more than \d+ results/.test(message);
}
