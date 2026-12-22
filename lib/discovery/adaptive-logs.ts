import { CacheCapacityError } from "./lru";
import { keccak256, toBytes, type Log, type PublicClient } from "viem";
import { shouldSplitGetLogs, shrinkRange, withRpcRetry, type RpcRetryOptions } from "./rpc";
import { discoveryGetLogsBlockLimit } from "./writer-rpc";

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
 * HTTP 200 is not proof that eth_getLogs returned every matching log.
 * A non-array body, a null entry, or a page that fills the known provider cap
 * is an incomplete result. Cap-sized pages split when the range covers more
 * than one block. A single block at the cap fails instead of advancing a cursor.
 */
export class IncompleteGetLogsError extends Error {
  readonly capped: boolean;
  constructor(message: string, capped = false) {
    super(message);
    this.name = "IncompleteGetLogsError";
    this.capped = capped;
  }
}

export function assertCompleteLogPage(logs: unknown, maxLogs?: number): Log[] {
  if (!Array.isArray(logs)) {
    throw new IncompleteGetLogsError(
      "eth_getLogs returned a non-array payload. Refusing to treat it as an empty range.",
    );
  }
  for (const log of logs) {
    if (log == null || typeof log !== "object") {
      throw new IncompleteGetLogsError(
        "eth_getLogs returned a malformed log entry. Refusing to treat the page as complete.",
      );
    }
  }
  if (logs.length >= PROVIDER_GETLOGS_LIMIT) {
    throw new IncompleteGetLogsError(
      `eth_getLogs returned ${logs.length} logs at the provider cap of ${PROVIDER_GETLOGS_LIMIT}. A 200 response at the cap can omit later logs.`,
      true,
    );
  }
  if (maxLogs != null && logs.length > maxLogs) throw new CacheCapacityError();
  return logs as Log[];
}

const HASH_64 = /^0x[0-9a-f]{64}$/;

export type LogIdentity = { blockHash: string; transactionHash: string; logIndex: number };

/**
 * Agreement between a page and its halves, or between a page and filtered receipts,
 * detects a provider that returns different sets. It does not detect a provider that
 * omits the same log from every method.
 */
export class GetLogsInconsistentError extends IncompleteGetLogsError {
  constructor(message: string) {
    super(message, false);
    this.name = "GetLogsInconsistentError";
  }
}

function blockNumberOf(log: Log): bigint | null {
  if (typeof log.blockNumber === "bigint") return log.blockNumber;
  if (typeof log.blockNumber === "number" && Number.isInteger(log.blockNumber)) return BigInt(log.blockNumber);
  return null;
}

export function logIdentity(log: Log): LogIdentity | null {
  const blockHash = typeof log.blockHash === "string" ? log.blockHash.toLowerCase() : "";
  const transactionHash = typeof log.transactionHash === "string" ? log.transactionHash.toLowerCase() : "";
  const logIndex = typeof log.logIndex === "number" && Number.isInteger(log.logIndex) ? log.logIndex : null;
  if (!HASH_64.test(blockHash) || !HASH_64.test(transactionHash) || logIndex == null || logIndex < 0) return null;
  return { blockHash, transactionHash, logIndex };
}

function identityKey(identity: LogIdentity): string {
  return `${identity.blockHash}:${identity.transactionHash}:${identity.logIndex}`;
}

function identityMap(logs: readonly Log[], fromBlock: bigint, toBlock: bigint): Map<string, Log> {
  const identities = new Map<string, Log>();
  for (const log of logs) {
    const number = blockNumberOf(log);
    if (number == null || number < fromBlock || number > toBlock) {
      throw new GetLogsInconsistentError(
        "eth_getLogs returned a log outside the requested block range. The event checkpoint was not moved.",
      );
    }
    const identity = logIdentity(log);
    if (!identity) {
      throw new GetLogsInconsistentError(
        "eth_getLogs entry has no blockHash, transactionHash, and logIndex. The event checkpoint was not moved.",
      );
    }
    const key = identityKey(identity);
    if (identities.has(key)) {
      throw new GetLogsInconsistentError(
        "eth_getLogs repeated a log identity. The event checkpoint was not moved.",
      );
    }
    identities.set(key, log);
  }
  return identities;
}

function sameIdentities(left: Map<string, Log>, right: Map<string, Log>): boolean {
  if (left.size !== right.size) return false;
  for (const key of left.keys()) if (!right.has(key)) return false;
  return true;
}

/** Overlap the midpoint when the range has a middle block. Two-block ranges stay adjacent. */
export function verificationHalves(fromBlock: bigint, toBlock: bigint): Array<{ from: bigint; to: bigint }> {
  const mid = fromBlock + (toBlock - fromBlock) / 2n;
  if (toBlock - fromBlock >= 2n) return [{ from: fromBlock, to: mid }, { from: mid, to: toBlock }];
  return [{ from: fromBlock, to: mid }, { from: mid + 1n, to: toBlock }];
}

function eventTopic0(event: unknown): string | null {
  if (!event || typeof event !== "object") return null;
  const record = event as { type?: string; name?: string; inputs?: Array<{ type?: string }> };
  if (record.type !== "event" || !record.name || !record.inputs) return null;
  if (record.inputs.some((input) => !input.type)) return null;
  const signature = `${record.name}(${record.inputs.map((input) => input.type).join(",")})`;
  return keccak256(toBytes(signature));
}

function addressSet(address?: `0x${string}` | `0x${string}`[]): Set<string> | null {
  if (!address) return null;
  const list = Array.isArray(address) ? address : [address];
  return new Set(list.map((item) => item.toLowerCase()));
}

function topicSet(events: readonly unknown[]): Set<string> | null {
  if (events.length === 0) return null;
  const topics = new Set<string>();
  for (const event of events) {
    const topic = eventTopic0(event);
    if (!topic) {
      throw new GetLogsInconsistentError(
        "eth_getLogs event filter has no topic0. Receipt logs cannot be matched. The event checkpoint was not moved.",
      );
    }
    topics.add(topic.toLowerCase());
  }
  return topics;
}

function matchesFilter(log: Log, addresses: Set<string> | null, topics: Set<string> | null): boolean {
  if (addresses) {
    const address = typeof log.address === "string" ? log.address.toLowerCase() : "";
    if (!addresses.has(address)) return false;
  }
  if (topics) {
    const topic = Array.isArray(log.topics) && typeof log.topics[0] === "string" ? log.topics[0].toLowerCase() : "";
    if (!topics.has(topic)) return false;
  }
  return true;
}

type ReceiptBlock = { logs?: readonly Log[] };

async function filteredReceiptLogs(
  client: PublicClient,
  params: { address?: `0x${string}` | `0x${string}`[]; events: unknown[]; fromBlock: bigint },
): Promise<Log[]> {
  const read = (client as { getBlockReceipts?: (args: { blockNumber: bigint }) => Promise<readonly ReceiptBlock[] | null> }).getBlockReceipts;
  if (typeof read !== "function") {
    throw new GetLogsInconsistentError(
      "Single-block eth_getLogs has no independent receipt set. The event checkpoint was not moved.",
    );
  }
  let receipts: readonly ReceiptBlock[] | null;
  try {
    receipts = await read.call(client, { blockNumber: params.fromBlock });
  } catch (error) {
    throw new GetLogsInconsistentError(
      `Single-block receipt read failed: ${error instanceof Error ? error.message : String(error)}. The event checkpoint was not moved.`,
    );
  }
  if (!receipts) {
    throw new GetLogsInconsistentError(
      "Single-block receipt read returned no receipt set. The event checkpoint was not moved.",
    );
  }
  const addresses = addressSet(params.address);
  const topics = topicSet(params.events);
  return receipts.flatMap((receipt) => [...(receipt.logs ?? [])]).filter((log) => matchesFilter(log, addresses, topics));
}

type LogQuery = {
  maxLogs?: number;
  address?: `0x${string}` | `0x${string}`[];
  events: unknown[];
  args?: Record<string, unknown>;
  fromBlock: bigint;
  toBlock: bigint;
  retry?: RpcRetryOptions;
  /** One overlapping split. Nested calls turn this off so the check stays bounded. */
  reconcile?: boolean;
  /** Single-block receipt check. Error splits turn this off after the full page was already refused. */
  verifyReceipts?: boolean;
};

/**
 * One eth_getLogs range. A thrown timeout, provider limit, malformed payload,
 * or cap-sized page fails closed. A successful multi-block page must match the
 * union of one overlapping split. A single block must match address-and-topic
 * filtered receipts, not the block's total log count.
 */
export async function getLogsSafe(client: PublicClient, params: LogQuery): Promise<Log[]> {
  const providerLimit = discoveryGetLogsBlockLimit();
  const requested = params.toBlock - params.fromBlock + 1n;
  if (providerLimit != null && requested > providerLimit) {
    const out: Log[] = [];
    for (let from = params.fromBlock; from <= params.toBlock; from += providerLimit) {
      const to = from + providerLimit - 1n > params.toBlock ? params.toBlock : from + providerLimit - 1n;
      out.push(
        ...(await getLogsSafe(client, {
          ...params,
          fromBlock: from,
          toBlock: to,
        })),
      );
      if (params.maxLogs != null && out.length > params.maxLogs) throw new CacheCapacityError();
    }
    return out;
  }
  try {
    const logs = await withRpcRetry(
      () =>
        client.getLogs({
          ...(params.address ? { address: params.address } : {}),
          events: params.events as never,
          ...(params.args ? { args: params.args as never } : {}),
          fromBlock: params.fromBlock,
          toBlock: params.toBlock,
        }),
      { retries: 6, baseDelayMs: 500, maxDelayMs: 8_000, ...params.retry },
    );
    const page = assertCompleteLogPage(logs, params.maxLogs);
    if (params.reconcile === false && params.verifyReceipts === false) return page;
    const pageIds = identityMap(page, params.fromBlock, params.toBlock);
    if (params.fromBlock === params.toBlock && params.verifyReceipts !== false) {
      const receipts = await filteredReceiptLogs(client, params);
      const receiptIds = identityMap(receipts, params.fromBlock, params.toBlock);
      if (!sameIdentities(pageIds, receiptIds)) {
        throw new GetLogsInconsistentError(
          `Single-block eth_getLogs returned ${pageIds.size} filtered logs and receipts returned ${receiptIds.size}. The event checkpoint was not moved.`,
        );
      }
    }
    if (params.toBlock > params.fromBlock && params.reconcile !== false) {
      const halves = verificationHalves(params.fromBlock, params.toBlock);
      const union = new Map<string, Log>();
      const halfMaps: Array<{ from: bigint; to: bigint; ids: Map<string, Log> }> = [];
      for (const part of halves) {
        const half = await getLogsSafe(client, {
          ...params,
          fromBlock: part.from,
          toBlock: part.to,
          reconcile: false,
          verifyReceipts: false,
        });
        const ids = identityMap(half, part.from, part.to);
        halfMaps.push({ ...part, ids });
        for (const [key, log] of ids) {
          if (union.has(key)) continue;
          union.set(key, log);
        }
      }
      if (!sameIdentities(pageIds, union)) {
        throw new GetLogsInconsistentError(
          `eth_getLogs for ${params.fromBlock.toString()}-${params.toBlock.toString()} disagrees with its subranges. The event checkpoint was not moved.`,
        );
      }
      const overlapFrom = halves[1]!.from;
      const overlapTo = halves[0]!.to;
      if (overlapFrom <= overlapTo) {
        for (const [key, log] of union) {
          const number = blockNumberOf(log);
          if (number == null || number < overlapFrom || number > overlapTo) continue;
          if (!halfMaps[0]!.ids.has(key) || !halfMaps[1]!.ids.has(key)) {
            throw new GetLogsInconsistentError(
              "Overlapping eth_getLogs subranges disagree on a shared block. The event checkpoint was not moved.",
            );
          }
        }
      }
    }
    return page;
  } catch (err) {
    if (err instanceof CacheCapacityError) throw err;
    if (err instanceof IncompleteGetLogsError && !err.capped) throw err;
    const span = params.toBlock - params.fromBlock;
    const capped = err instanceof IncompleteGetLogsError && err.capped;
    const timeoutOrRange = capped ? span >= 1n : shouldSplitGetLogs(err, span, 50n);
    if (!timeoutOrRange) throw err;
    const parts = shrinkRange(params.fromBlock, params.toBlock);
    const out: Log[] = [];
    for (const part of parts) {
      out.push(
        ...(await getLogsSafe(client, {
          ...params,
          fromBlock: part.from,
          toBlock: part.to,
          reconcile: false,
          verifyReceipts: false,
        })),
      );
      if (params.maxLogs != null && out.length > params.maxLogs) throw new CacheCapacityError();
    }
    return out;
  }
}
