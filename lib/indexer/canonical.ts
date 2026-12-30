/** Canonical header linking, bounded reorg, and idempotent projector commits.
 * Headers are not a transaction mirror. Native and discovery projectors do not share facts.
 */

export const CANONICAL_REORG_BOUND = 64n;

const HASH = /^0x[0-9a-fA-F]{64}$/;

export type CanonicalHeader = {
  number: bigint;
  hash: string;
  parentHash: string;
};

export type ExtensionStatus = "extend" | "legacy" | "empty" | "parent_mismatch" | "gap" | "malformed";

export function nativeProjector(): string {
  return "native";
}

export function discoveryProjector(chainId: number, venueId: string): string {
  return `discovery:${chainId}:${venueId}`;
}

export function transferProjector(chainId: number, tokenAddress: string): string {
  return `transfer:${chainId}:${tokenAddress.toLowerCase()}`;
}

export function eventIdentity(chainId: number, txHash: string, logIndex: number): string {
  return `${chainId}:${txHash.toLowerCase()}:${logIndex}`;
}

export function canonicalHash(value: string | null | undefined): boolean {
  return Boolean(value && HASH.test(value));
}

export function canonicalLogAccepted(log: {
  removed?: boolean;
  blockNumber?: bigint | null;
  transactionHash?: string | null;
  logIndex?: number | null;
}): boolean {
  if (log.removed) return false;
  if (log.blockNumber == null || log.logIndex == null || log.logIndex < 0) return false;
  return canonicalHash(log.transactionHash);
}

export function assertHeader(header: CanonicalHeader): void {
  if (header.number < 0n) throw new Error("Canonical block number is malformed.");
  if (!canonicalHash(header.hash) || !canonicalHash(header.parentHash)) throw new Error("Canonical block hash is malformed.");
}

export function headersLinked(headers: CanonicalHeader[]): boolean {
  for (const header of headers) assertHeader(header);
  for (let i = 1; i < headers.length; i++) {
    const prev = headers[i - 1]!;
    const next = headers[i]!;
    if (next.number !== prev.number + 1n || next.parentHash.toLowerCase() !== prev.hash.toLowerCase()) return false;
  }
  return true;
}

export type CanonicalSpanCoverage = "full" | "tail";

/**
 * `full` means every block from `from` through `to` is present and parent-linked.
 * A wider catch-up sample is `tail` even when the trailing 64 headers link.
 * That sample is not a parent-linked history of the span.
 */
export function canonicalSpanCoverage(
  from: bigint,
  to: bigint,
  headers: readonly CanonicalHeader[],
): CanonicalSpanCoverage {
  if (to < from) return "tail";
  if (to - from + 1n > CANONICAL_REORG_BOUND) return "tail";
  const byNumber = new Map(headers.map((header) => [header.number.toString(), header]));
  const chain: CanonicalHeader[] = [];
  for (let number = from; number <= to; number += 1n) {
    const header = byNumber.get(number.toString());
    if (!header) return "tail";
    chain.push(header);
  }
  try {
    return headersLinked(chain) ? "full" : "tail";
  } catch {
    return "tail";
  }
}

/** Discovery ranges overlap the confirmation window, so the stored tip may sit inside the next range. */
export function overlappingExtension(previous: CanonicalHeader | null, next: CanonicalHeader[]): ExtensionStatus {
  const linked = extensionStatus(null, next);
  if (!previous || linked !== "legacy") return linked;
  const atTip = next.find((header) => header.number === previous.number);
  if (!atTip) return extensionStatus(previous, next);
  return atTip.hash.toLowerCase() === previous.hash.toLowerCase() ? "extend" : "parent_mismatch";
}

/** How a newly indexed range attaches to the stored checkpoint. A missing checkpoint hash is legacy, not a reorg. */
export function extensionStatus(previous: CanonicalHeader | null, next: CanonicalHeader[]): ExtensionStatus {
  if (!next.length) return "empty";
  try {
    for (const header of next) assertHeader(header);
  } catch {
    return "malformed";
  }
  if (!headersLinked(next)) return "parent_mismatch";
  if (!previous) return "legacy";
  try {
    assertHeader(previous);
  } catch {
    return "malformed";
  }
  const first = next[0]!;
  if (first.number !== previous.number + 1n) return "gap";
  if (first.parentHash.toLowerCase() !== previous.hash.toLowerCase()) return "parent_mismatch";
  return "extend";
}

export function locateCommonAncestor(
  stored: CanonicalHeader[],
  canonical: CanonicalHeader[],
  bound = CANONICAL_REORG_BOUND,
): { ancestor: CanonicalHeader; orphanNumbers: bigint[] } | { error: "unbounded" } {
  if (bound < 0n) return { error: "unbounded" };
  const indexed = [...stored].sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
  if (!indexed.length) return { error: "unbounded" };
  const live = new Map(canonical.map((header) => [header.number.toString(), header]));
  const tip = indexed[indexed.length - 1]!;
  let ancestor: CanonicalHeader | null = null;
  for (let i = indexed.length - 1; i >= 0; i--) {
    const row = indexed[i]!;
    if (tip.number - row.number > bound) break;
    const observed = live.get(row.number.toString());
    if (observed && observed.hash.toLowerCase() === row.hash.toLowerCase()) {
      ancestor = row;
      break;
    }
  }
  if (!ancestor) return { error: "unbounded" };
  return {
    ancestor,
    orphanNumbers: indexed.filter((header) => header.number > ancestor.number).map((header) => header.number),
  };
}

/**
 * Full headers only inside the reorg bound. Wider catch-up reads the attachment
 * block, the previous checkpoint when it sits in the range, and the trailing
 * reorg window. Log scans still cover every block; this only limits header RPC.
 */
export function canonicalHeaderNumbers(from: bigint, to: bigint, previousNumber: bigint | null): bigint[] {
  if (to < from) return [];
  const span = to - from + 1n;
  if (span <= CANONICAL_REORG_BOUND) {
    const all: bigint[] = [];
    for (let n = from; n <= to; n += 1n) all.push(n);
    return all;
  }
  const tailFrom = to - CANONICAL_REORG_BOUND + 1n;
  const numbers: bigint[] = [];
  const push = (n: bigint) => {
    if (n < from || n > to || numbers.includes(n)) return;
    numbers.push(n);
  };
  push(from);
  if (previousNumber != null) push(previousNumber);
  for (let n = tailFrom; n <= to; n += 1n) push(n);
  numbers.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return numbers;
}

/**
 * Catch-up attachment check. The tail must be a real linked header chain.
 * A checkpoint that does not meet the first block, or a hash mismatch, does not extend.
 */
export function catchUpExtension(
  previous: CanonicalHeader | null,
  headers: CanonicalHeader[],
  from: bigint,
  to: bigint,
): ExtensionStatus {
  if (to < from) return "empty";
  const byNumber = new Map(headers.map((header) => [header.number.toString(), header]));
  const first = byNumber.get(from.toString());
  if (!first) return "gap";
  const tailFrom = to - CANONICAL_REORG_BOUND + 1n > from ? to - CANONICAL_REORG_BOUND + 1n : from;
  const tail: CanonicalHeader[] = [];
  for (let n = tailFrom; n <= to; n += 1n) {
    const header = byNumber.get(n.toString());
    if (!header) return "gap";
    tail.push(header);
  }
  try {
    if (!headersLinked(tail)) return "parent_mismatch";
  } catch {
    return "malformed";
  }
  if (!previous) return "legacy";
  try {
    assertHeader(previous);
  } catch {
    return "malformed";
  }
  if (previous.number + 1n < from || previous.number > to) return "gap";
  if (previous.number + 1n === from) {
    return first.parentHash.toLowerCase() === previous.hash.toLowerCase() ? "extend" : "parent_mismatch";
  }
  const atTip = byNumber.get(previous.number.toString());
  if (!atTip) return "gap";
  return atTip.hash.toLowerCase() === previous.hash.toLowerCase() ? "extend" : "parent_mismatch";
}

export async function readHeaderRange(
  read: (number: bigint) => Promise<{ number?: bigint | null; hash?: string | null; parentHash?: string | null }>,
  from: bigint,
  to: bigint,
): Promise<CanonicalHeader[]> {
  if (to < from) return [];
  const headers: CanonicalHeader[] = [];
  const width = 8n;
  for (let cursor = from; cursor <= to; cursor += width) {
    const end = cursor + width - 1n > to ? to : cursor + width - 1n;
    const numbers: bigint[] = [];
    for (let n = cursor; n <= end; n++) numbers.push(n);
    const blocks = await Promise.all(numbers.map((number) => read(number)));
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i]!;
      const header = { number: numbers[i]!, hash: block.hash ?? "", parentHash: block.parentHash ?? "" };
      if (!canonicalHash(header.hash) || !canonicalHash(header.parentHash) || block.number !== header.number) {
        throw new Error("RPC returned a malformed canonical header.");
      }
      headers.push(header);
    }
  }
  if (!headersLinked(headers)) throw new Error("RPC returned a broken canonical header chain.");
  return headers;
}

export type CounterState = { tradeCount: number; buyCount: number; sellCount: number };

export type SwapEffect = {
  chainId: number;
  txHash: string;
  logIndex: number;
  marketId: string | null;
  side: "BUY" | "SELL";
  blockNumber: bigint;
};

/** Unknown markets and malformed logs produce no counter delta. */
export function applyDiscoverySwap(
  counters: Map<string, CounterState>,
  applied: Set<string>,
  swap: SwapEffect,
): boolean {
  if (!swap.marketId) return false;
  if (!canonicalLogAccepted({ blockNumber: swap.blockNumber, transactionHash: swap.txHash, logIndex: swap.logIndex })) return false;
  const chainId = Number(swap.marketId.split(":")[0]);
  if (!Number.isInteger(chainId) || chainId !== swap.chainId) return false;
  const key = eventIdentity(swap.chainId, swap.txHash, swap.logIndex);
  if (applied.has(key)) return false;
  applied.add(key);
  const current = counters.get(swap.marketId) ?? { tradeCount: 0, buyCount: 0, sellCount: 0 };
  counters.set(swap.marketId, {
    tradeCount: current.tradeCount + 1,
    buyCount: current.buyCount + (swap.side === "BUY" ? 1 : 0),
    sellCount: current.sellCount + (swap.side === "SELL" ? 1 : 0),
  });
  return true;
}

export type HolderEffect = {
  chainId: number;
  txHash: string;
  logIndex: number;
  token: string;
  from: string;
  to: string;
  value: bigint;
  blockNumber: bigint;
};

const ZERO = `0x${"0".repeat(40)}`;

export function applyHolderEffect(balances: Map<string, bigint>, applied: Set<string>, effect: HolderEffect): boolean {
  if (!canonicalLogAccepted({ blockNumber: effect.blockNumber, transactionHash: effect.txHash, logIndex: effect.logIndex })) return false;
  if (effect.value <= 0n) return false;
  const key = eventIdentity(effect.chainId, effect.txHash, effect.logIndex);
  if (applied.has(key)) return false;
  applied.add(key);
  const touch = (wallet: string, delta: bigint) => {
    if (wallet.toLowerCase() === ZERO) return;
    const id = `${effect.chainId}:${effect.token.toLowerCase()}:${wallet.toLowerCase()}`;
    balances.set(id, (balances.get(id) ?? 0n) + delta);
  };
  touch(effect.from, -effect.value);
  touch(effect.to, effect.value);
  return true;
}

export function claimFee(applied: Set<string>, chainId: number, txHash: string, logIndex: number): boolean {
  if (!canonicalLogAccepted({ blockNumber: 0n, transactionHash: txHash, logIndex })) return false;
  const key = eventIdentity(chainId, txHash, logIndex);
  if (applied.has(key)) return false;
  applied.add(key);
  return true;
}

export type TradeEffect = {
  chainId: number;
  txHash: string;
  logIndex: number;
  pairId: string;
  wallet: string;
  side: "BUY" | "SELL";
  tokenAmount: bigint;
  quoteAmount: bigint;
  valueUsd: bigint;
  blockNumber: bigint;
};

export type PositionDraft = {
  pairId: string;
  wallet: string;
  quantity: bigint;
  costBasisQuote: bigint;
  costBasisUsd: bigint;
  realizedPnlUsd: bigint;
  totalBoughtUsd: bigint;
  totalSoldUsd: bigint;
  tradeCount: number;
};

export function foldPositions(trades: TradeEffect[]): Map<string, PositionDraft> {
  const out = new Map<string, PositionDraft>();
  const ordered = [...trades].sort((a, b) => (a.blockNumber < b.blockNumber ? -1 : a.blockNumber > b.blockNumber ? 1 : a.logIndex - b.logIndex));
  for (const trade of ordered) {
    if (!canonicalLogAccepted({ blockNumber: trade.blockNumber, transactionHash: trade.txHash, logIndex: trade.logIndex })) continue;
    const id = `${trade.chainId}:${trade.pairId}:${trade.wallet.toLowerCase()}`;
    const existing = out.get(id);
    if (trade.side === "BUY") {
      out.set(id, {
        pairId: trade.pairId,
        wallet: trade.wallet.toLowerCase(),
        quantity: (existing?.quantity ?? 0n) + trade.tokenAmount,
        costBasisQuote: (existing?.costBasisQuote ?? 0n) + trade.quoteAmount,
        costBasisUsd: (existing?.costBasisUsd ?? 0n) + trade.valueUsd,
        realizedPnlUsd: existing?.realizedPnlUsd ?? 0n,
        totalBoughtUsd: (existing?.totalBoughtUsd ?? 0n) + trade.valueUsd,
        totalSoldUsd: existing?.totalSoldUsd ?? 0n,
        tradeCount: (existing?.tradeCount ?? 0) + 1,
      });
      continue;
    }
    if (!existing || existing.quantity <= 0n) {
      out.set(id, {
        pairId: trade.pairId,
        wallet: trade.wallet.toLowerCase(),
        quantity: existing?.quantity ?? 0n,
        costBasisQuote: existing?.costBasisQuote ?? 0n,
        costBasisUsd: existing?.costBasisUsd ?? 0n,
        realizedPnlUsd: (existing?.realizedPnlUsd ?? 0n) + trade.valueUsd,
        totalBoughtUsd: existing?.totalBoughtUsd ?? 0n,
        totalSoldUsd: (existing?.totalSoldUsd ?? 0n) + trade.valueUsd,
        tradeCount: (existing?.tradeCount ?? 0) + 1,
      });
      continue;
    }
    const sellQty = trade.tokenAmount > existing.quantity ? existing.quantity : trade.tokenAmount;
    const releasedUsd = (existing.costBasisUsd * sellQty) / existing.quantity;
    const releasedQuote = (existing.costBasisQuote * sellQty) / existing.quantity;
    out.set(id, {
      ...existing,
      quantity: existing.quantity - sellQty,
      costBasisQuote: existing.costBasisQuote - releasedQuote,
      costBasisUsd: existing.costBasisUsd - releasedUsd,
      realizedPnlUsd: existing.realizedPnlUsd + (trade.valueUsd - releasedUsd),
      totalSoldUsd: existing.totalSoldUsd + trade.valueUsd,
      tradeCount: existing.tradeCount + 1,
    });
  }
  return out;
}

export type ProjectorName = "native" | "discovery";

export type ProjectorState = {
  projector: ProjectorName;
  chainId: number;
  headers: CanonicalHeader[];
  checkpoint: CanonicalHeader | null;
  swaps: SwapEffect[];
  trades: TradeEffect[];
  holders: HolderEffect[];
  fees: Array<{ txHash: string; logIndex: number; blockNumber: bigint }>;
  appliedSwaps: string[];
  appliedHolders: string[];
  appliedTrades: string[];
};

export function emptyProjector(projector: ProjectorName, chainId: number): ProjectorState {
  return {
    projector,
    chainId,
    headers: [],
    checkpoint: null,
    swaps: [],
    trades: [],
    holders: [],
    fees: [],
    appliedSwaps: [],
    appliedHolders: [],
    appliedTrades: [],
  };
}

export type RangeBatch = {
  headers: CanonicalHeader[];
  swaps?: SwapEffect[];
  trades?: TradeEffect[];
  holders?: HolderEffect[];
  fees?: Array<{ txHash: string; logIndex: number; blockNumber: bigint }>;
};

function cloneState(state: ProjectorState): ProjectorState {
  return {
    ...state,
    headers: state.headers.map((header) => ({ ...header })),
    checkpoint: state.checkpoint ? { ...state.checkpoint } : null,
    swaps: state.swaps.map((row) => ({ ...row })),
    trades: state.trades.map((row) => ({ ...row })),
    holders: state.holders.map((row) => ({ ...row })),
    fees: [...state.fees],
    appliedSwaps: [...state.appliedSwaps],
    appliedHolders: [...state.appliedHolders],
    appliedTrades: [...state.appliedTrades],
  };
}

/** Applies facts and the checkpoint together. A crash before the checkpoint returns the previous state. */
export function commitRange(state: ProjectorState, batch: RangeBatch, opts?: { crashBeforeCheckpoint?: boolean }): ProjectorState {
  const tip = batch.headers[batch.headers.length - 1];
  if (state.checkpoint && tip && state.checkpoint.number === tip.number && state.checkpoint.hash.toLowerCase() === tip.hash.toLowerCase()) {
    return cloneState(state);
  }
  const status = extensionStatus(state.checkpoint, batch.headers);
  if (status === "malformed" || status === "gap" || status === "parent_mismatch" || status === "empty") {
    throw new Error(`Canonical range refused: ${status}.`);
  }
  const draft = cloneState(state);
  const swaps = new Set(draft.appliedSwaps);
  const counters = counterMap(draft);
  for (const swap of batch.swaps ?? []) {
    if (swap.chainId !== draft.chainId || draft.projector !== "discovery") continue;
    if (applyDiscoverySwap(counters, swaps, swap)) draft.swaps.push(swap);
  }
  draft.appliedSwaps = [...swaps];
  const holders = new Set(draft.appliedHolders);
  for (const holder of batch.holders ?? []) {
    if (holder.chainId !== draft.chainId || draft.projector !== "native") continue;
    if (applyHolderEffect(new Map(), holders, holder)) draft.holders.push(holder);
  }
  draft.appliedHolders = [...holders];
  const trades = new Set(draft.appliedTrades);
  const fees = new Set(draft.fees.map((fee) => eventIdentity(draft.chainId, fee.txHash, fee.logIndex)));
  for (const trade of batch.trades ?? []) {
    if (trade.chainId !== draft.chainId || draft.projector !== "native") continue;
    if (!canonicalLogAccepted({ blockNumber: trade.blockNumber, transactionHash: trade.txHash, logIndex: trade.logIndex })) continue;
    const key = eventIdentity(trade.chainId, trade.txHash, trade.logIndex);
    if (trades.has(key)) continue;
    trades.add(key);
    draft.trades.push(trade);
  }
  draft.appliedTrades = [...trades];
  for (const fee of batch.fees ?? []) {
    if (draft.projector !== "native") continue;
    if (claimFee(fees, draft.chainId, fee.txHash, fee.logIndex)) draft.fees.push(fee);
  }
  if (opts?.crashBeforeCheckpoint) return cloneState(state);
  const byNumber = new Map(draft.headers.map((header) => [header.number.toString(), header]));
  for (const header of batch.headers) byNumber.set(header.number.toString(), header);
  draft.headers = [...byNumber.values()].sort((a, b) => (a.number < b.number ? -1 : 1));
  draft.checkpoint = { ...batch.headers[batch.headers.length - 1]! };
  return draft;
}

export function rebuildAggregates(state: ProjectorState): {
  counters: Map<string, CounterState>;
  balances: Map<string, bigint>;
  positions: Map<string, PositionDraft>;
} {
  const counters = new Map<string, CounterState>();
  const applied = new Set<string>();
  for (const swap of state.swaps) applyDiscoverySwap(counters, applied, swap);
  const balances = new Map<string, bigint>();
  const holderKeys = new Set<string>();
  for (const holder of state.holders) applyHolderEffect(balances, holderKeys, holder);
  return { counters, balances, positions: foldPositions(state.trades) };
}

export function recoverReorg(
  state: ProjectorState,
  canonical: CanonicalHeader[],
  bound = CANONICAL_REORG_BOUND,
): ProjectorState | { error: "unbounded" } {
  const found = locateCommonAncestor(state.headers, canonical, bound);
  if ("error" in found) return found;
  const orphan = new Set(found.orphanNumbers.map((number) => number.toString()));
  const next = cloneState(state);
  next.headers = next.headers.filter((header) => header.number <= found.ancestor.number);
  next.checkpoint = { ...found.ancestor };
  next.swaps = next.swaps.filter((row) => !orphan.has(row.blockNumber.toString()));
  next.trades = next.trades.filter((row) => !orphan.has(row.blockNumber.toString()));
  next.holders = next.holders.filter((row) => !orphan.has(row.blockNumber.toString()));
  next.appliedSwaps = next.swaps.map((row) => eventIdentity(row.chainId, row.txHash, row.logIndex));
  next.appliedHolders = next.holders.map((row) => eventIdentity(row.chainId, row.txHash, row.logIndex));
  next.appliedTrades = next.trades.map((row) => eventIdentity(row.chainId, row.txHash, row.logIndex));
  next.fees = next.fees.filter((fee) => !orphan.has(fee.blockNumber.toString()));
  return next;
}

function counterMap(state: ProjectorState): Map<string, CounterState> {
  const counters = new Map<string, CounterState>();
  const applied = new Set<string>();
  for (const swap of state.swaps) applyDiscoverySwap(counters, applied, swap);
  return counters;
}
