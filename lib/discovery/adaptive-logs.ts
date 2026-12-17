import { CacheCapacityError } from "./lru";
import type { Log, PublicClient } from "viem";
import { shouldSplitGetLogs, shrinkRange, withRpcRetry, type RpcRetryOptions } from "./rpc";

/** Public Robinhood RPC rejects eth_getLogs above this match count (probed 2026-09-20). */
export const PROVIDER_GETLOGS_LIMIT = 10_000;

export const HISTORY_DEFAULT_RANGE = 500_000n;
export const HISTORY_MIN_RANGE = 1_000n;
export const HISTORY_MAX_RANGE = 2_000_000n;

export function historyInitialRange(): bigint {
  const raw = Number(process.env.DISCOVERY_HISTORY_RANGE ?? HISTORY_DEFAULT_RANGE.toString());
  if (!Number.isFinite(raw) || raw <= 0) return HISTORY_DEFAULT_RANGE;
  return clampRange(BigInt(Math.floor(raw)));
}

export function clampRange(value: bigint): bigint {
  if (value < HISTORY_MIN_RANGE) return HISTORY_MIN_RANGE;
  if (value > HISTORY_MAX_RANGE) return HISTORY_MAX_RANGE;
  return value;
}

export function estimateRpcCalls(span: bigint, batch: bigint): number {
  if (batch <= 0n || span <= 0n) return 0;
  return Number((span + batch - 1n) / batch);
}

export function catalogScanImpractical(span: bigint, batch: bigint): boolean {
  return estimateRpcCalls(span, batch) > 5_000;
}

export const LIVE_MIN_RANGE = 50n;
export const LIVE_MAX_RANGE = 2_000n;
export const LIVE_DEFAULT_RANGE = 800n;
export const CATCH_UP_BEHIND_BLOCKS = 10_000n;
/** Grow after success unless the window is already near the 10k getLogs ceiling. */
export const LIVE_GROW_BELOW_LOGS = 5_000;

export function clampLiveRange(value: bigint): bigint {
  if (value < LIVE_MIN_RANGE) return LIVE_MIN_RANGE;
  if (value > LIVE_MAX_RANGE) return LIVE_MAX_RANGE;
  return value;
}

/** Live catch-up windows grow after sparse success and shrink on dense/10k-limit sections. */
export class LiveAdaptiveRange {
  preferred: bigint;

  constructor(initial = LIVE_DEFAULT_RANGE) {
    this.preferred = clampLiveRange(initial);
  }

  next(from: bigint, cap: bigint): { from: bigint; to: bigint } | null {
    if (from >= cap) return null;
    const last = cap - 1n;
    const to = from + this.preferred - 1n > last ? last : from + this.preferred - 1n;
    if (to < from) return null;
    return { from, to };
  }

  observe(logCount: number, span: bigint) {
    if (span <= 0n) return;
    if (logCount >= PROVIDER_GETLOGS_LIMIT * 0.8) {
      this.preferred = clampLiveRange(this.preferred / 2n);
      return;
    }
    if (logCount < LIVE_GROW_BELOW_LOGS && span >= this.preferred / 2n) {
      this.preferred = clampLiveRange(this.preferred + this.preferred / 2n);
    }
  }

  shrink() {
    this.preferred = clampLiveRange(this.preferred / 2n);
  }
}

export class AdaptiveRange {
  preferred: bigint;

  constructor(initial = historyInitialRange()) {
    this.preferred = clampRange(initial);
  }

  next(from: bigint, cap: bigint): { from: bigint; to: bigint } | null {
    if (from >= cap) return null;
    const last = cap - 1n;
    const to = from + this.preferred - 1n > last ? last : from + this.preferred - 1n;
    if (to < from) return null;
    return { from, to };
  }

  observe(logCount: number, span: bigint) {
    if (span <= 0n) return;
    if (logCount >= PROVIDER_GETLOGS_LIMIT * 0.8) {
      this.preferred = clampRange(this.preferred / 2n);
      return;
    }
    if (logCount < 400 && span >= this.preferred / 2n) {
      this.preferred = clampRange(this.preferred + this.preferred / 2n);
    }
  }

  shrink() {
    this.preferred = clampRange(this.preferred / 2n);
  }
}

/**
 * One eth_getLogs range. A thrown timeout, provider limit, or over-capacity
 * response fails the caller. A successful split returns both halves.
 * An HTTP 200 body is the full result only if the provider says so: this
 * function cannot detect a silently truncated log list.
 */
export async function getLogsSafe(
  client: PublicClient,
  params: {
    maxLogs?: number;
    address?: `0x${string}` | `0x${string}`[];
    events: unknown[];
    args?: Record<string, unknown>;
    fromBlock: bigint;
    toBlock: bigint;
    retry?: RpcRetryOptions;
  },
): Promise<Log[]> {
  try {
    const logs = (await withRpcRetry(
      () =>
        client.getLogs({
          ...(params.address ? { address: params.address } : {}),
          events: params.events as never,
          ...(params.args ? { args: params.args as never } : {}),
          fromBlock: params.fromBlock,
          toBlock: params.toBlock,
        }),
      { retries: 6, baseDelayMs: 500, maxDelayMs: 8_000, ...params.retry },
    )) as Log[];
    if (params.maxLogs != null && logs.length > params.maxLogs) throw new CacheCapacityError();
    return logs;
  } catch (err) {
    if (err instanceof CacheCapacityError) throw err;
    const span = params.toBlock - params.fromBlock;
    const timeoutOrRange = shouldSplitGetLogs(err, span, 50n);
    if (!timeoutOrRange) throw err;
    const parts = shrinkRange(params.fromBlock, params.toBlock);
    const out: Log[] = [];
    for (const part of parts) {
      out.push(
        ...(await getLogsSafe(client, {
          ...params,
          fromBlock: part.from,
          toBlock: part.to,
        })),
      );
      if (params.maxLogs != null && out.length > params.maxLogs) throw new CacheCapacityError();
    }
    return out;
  }
}
