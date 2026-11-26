import { isRecoveryStorageError } from "@/lib/indexer/recovery";
import { isQuarantineStorageError } from "@/lib/indexer/public-quarantine";
import { collectErrorText } from "./rpc";

export type DbRetryOptions = {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

export function isStorageFullError(err: unknown): boolean {
  return /53100|disk_full|could not extend file|project.*storage.*limit/i.test(collectErrorText(err));
}

export function isTransientDbError(err: unknown): boolean {
  if (isQuarantineStorageError(err) || isRecoveryStorageError(err)) return false;
  const code = (err as { code?: string })?.code;
  if (code === "P1001" || code === "P1017" || code === "P2024" || code === "53100") return true;
  const text = collectErrorText(err).toLowerCase();
  return /p1001|p1017|53100|08p01|disk_full|could not extend file|can't reach database|databasenotreachable|connection terminated|server closed the connection|econnreset|etimedout|too many connections|connection timed out|authentication timed out/.test(
    text,
  );
}

function delay(ms: number, sleep?: (ms: number) => Promise<void>): Promise<void> {
  if (sleep) return sleep(ms);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Transient Neon/pooler failures must pause, not abort a multi-day catalog scan. */
export async function withDbRetry<T>(fn: () => Promise<T>, opts: DbRetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 8;
  const base = opts.baseDelayMs ?? 500;
  const max = opts.maxDelayMs ?? 30_000;
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      // Capacity does not recover through rapid retries. The worker owns retention/backoff.
      if (isStorageFullError(err) || attempt === retries || !isTransientDbError(err)) throw err;
      const exp = Math.min(max, base * 2 ** attempt);
      const jitter = Math.floor(exp / 5);
      const wait = exp + (jitter ? Math.floor(Math.random() * jitter) : 0);
      console.warn(`[discovery] db retry attempt=${attempt + 1} waitMs=${wait} ${String((err as Error).message ?? err).split("\n")[0]}`);
      await delay(wait, opts.sleep);
    }
  }
  throw last;
}
