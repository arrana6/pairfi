import { divPlain, formatPlain, mulPlain, parsePlain } from "@/lib/decimal-plain";
import { LARGE_SUPPLY_SHARE, LARGE_SWAP_MIN_SAMPLE, LARGE_SWAP_PERCENTILE, type IntelWindowId } from "../constants";
import { cmpSigned, humanizeRaw, inWindow, percentileThreshold, subPlainStr, sumPlain, windowMs } from "../math";
import type { TokenTransferFact, TransferCoverage } from "../types";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export type WalletLedger = {
  wallet: string;
  received: string;
  sent: string;
  balance: string;
  inboundCount: number;
  outboundCount: number;
  firstObservedAt: string;
  latestObservedAt: string;
  derivable: boolean;
  latestTxHash: string;
  latestBlock: string;
  latestLogIndex: number;
  txHashes: string[];
};

export function absentCoverage(): TransferCoverage {
  return {
    completeness: "absent",
    mode: "absent",
    coveredFrom: null,
    coveredTo: null,
    truncated: false,
  };
}

export function transferKey(row: Pick<TokenTransferFact, "chainId" | "txHash" | "logIndex">): string {
  return `${row.chainId}:${row.txHash.toLowerCase()}:${row.logIndex}`;
}

export function normalizeTransfer(row: TokenTransferFact): TokenTransferFact {
  return {
    chainId: row.chainId,
    tokenAddress: row.tokenAddress.toLowerCase(),
    from: row.from.toLowerCase(),
    to: row.to.toLowerCase(),
    amount: row.amount,
    txHash: row.txHash.toLowerCase(),
    logIndex: row.logIndex,
    blockNumber: row.blockNumber,
    timestamp: row.timestamp,
  };
}

/** Keeps the first row for each chain + transaction hash + log index. */
export function dedupeTransfers(rows: TokenTransferFact[]): TokenTransferFact[] {
  const seen = new Set<string>();
  const out: TokenTransferFact[] = [];
  for (const row of rows) {
    const key = transferKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalizeTransfer(row));
  }
  return out;
}

export function selectNewTransfers(incoming: TokenTransferFact[], existingKeys: Iterable<string>): TokenTransferFact[] {
  const known = existingKeys instanceof Set ? existingKeys : new Set(existingKeys);
  return dedupeTransfers(incoming).filter((row) => !known.has(transferKey(row)));
}

function emptyLedger(wallet: string, row: TokenTransferFact): WalletLedger {
  return {
    wallet,
    received: "0",
    sent: "0",
    balance: "0",
    inboundCount: 0,
    outboundCount: 0,
    firstObservedAt: row.timestamp,
    latestObservedAt: row.timestamp,
    derivable: true,
    latestTxHash: row.txHash,
    latestBlock: row.blockNumber,
    latestLogIndex: row.logIndex,
    txHashes: [],
  };
}

function stamp(ledger: WalletLedger, row: TokenTransferFact) {
  if (Date.parse(row.timestamp) < Date.parse(ledger.firstObservedAt)) ledger.firstObservedAt = row.timestamp;
  if (Date.parse(row.timestamp) >= Date.parse(ledger.latestObservedAt)) {
    ledger.latestObservedAt = row.timestamp;
    ledger.latestTxHash = row.txHash;
    ledger.latestBlock = row.blockNumber;
    ledger.latestLogIndex = row.logIndex;
  }
  if (!ledger.txHashes.includes(row.txHash)) ledger.txHashes.push(row.txHash);
}

export function sortTransfers(rows: TokenTransferFact[]): TokenTransferFact[] {
  return rows.slice().sort((a, b) => {
    const time = Date.parse(a.timestamp) - Date.parse(b.timestamp);
    if (time !== 0) return time;
    const block = cmpSigned(a.blockNumber, b.blockNumber);
    if (block !== 0) return block;
    return a.logIndex - b.logIndex;
  });
}

/** Replay raw integer amounts. A negative balance marks that wallet as not derivable. */
export function replayLedgers(rows: TokenTransferFact[], before?: Date): Map<string, WalletLedger> {
  const map = new Map<string, WalletLedger>();
  const sorted = sortTransfers(dedupeTransfers(rows)).filter((row) => {
    if (!before) return true;
    return Date.parse(row.timestamp) < before.getTime();
  });
  for (const row of sorted) {
    const amount = row.amount;
    if (cmpSigned(amount, "0") <= 0) continue;
    const from = row.from;
    const to = row.to;
    if (from !== ZERO_ADDRESS) {
      const ledger = map.get(from) ?? emptyLedger(from, row);
      if (cmpSigned(ledger.balance, amount) < 0) ledger.derivable = false;
      ledger.sent = sumPlain([ledger.sent, amount]);
      ledger.balance = subPlainStr(ledger.balance, amount);
      ledger.outboundCount += 1;
      stamp(ledger, row);
      map.set(from, ledger);
    }
    if (to !== ZERO_ADDRESS) {
      const ledger = map.get(to) ?? emptyLedger(to, row);
      ledger.received = sumPlain([ledger.received, amount]);
      ledger.balance = sumPlain([ledger.balance, amount]);
      ledger.inboundCount += 1;
      stamp(ledger, row);
      map.set(to, ledger);
    }
  }
  return map;
}

export function coverageOf(input: {
  transfers?: TokenTransferFact[];
  transferCoverage?: TransferCoverage;
}): TransferCoverage {
  return input.transferCoverage ?? absentCoverage();
}

export function historyIsComplete(coverage: TransferCoverage): boolean {
  return coverage.completeness === "complete" && coverage.mode === "full_replay" && !coverage.truncated;
}

/** Full history covers every window. A partial index covers a window only when its stored range does. */
export function windowIsCovered(coverage: TransferCoverage, now: Date, windowId: IntelWindowId): boolean {
  if (coverage.truncated || coverage.completeness === "absent" || coverage.mode === "absent") return false;
  if (historyIsComplete(coverage)) return true;
  if (!coverage.coveredFrom || !coverage.coveredTo) return false;
  const start = now.getTime() - windowMs(windowId);
  return Date.parse(coverage.coveredFrom) <= start && Date.parse(coverage.coveredTo) >= now.getTime();
}

export function transfersInWindow(rows: TokenTransferFact[], now: Date, windowId: IntelWindowId): TokenTransferFact[] {
  const ms = windowMs(windowId);
  return dedupeTransfers(rows).filter((row) => inWindow(row.timestamp, now, ms));
}

export function humanAmount(raw: string, decimals: number | null | undefined): string | null {
  return humanizeRaw(raw, decimals);
}

export function shareRatio(part: string, whole: string | null | undefined): string | null {
  if (!whole) return null;
  const a = parsePlain(part);
  const b = parsePlain(whole);
  if (!a || !b || b.unscaled === 0n) return null;
  const ratio = divPlain(a, b, 8);
  if (!ratio) return null;
  return formatPlain(ratio, { maxFrac: 8, grouping: false, stripTrailing: true });
}

export function percentLabel(share: string | null | undefined): string | null {
  if (!share) return null;
  const ratio = parsePlain(share);
  const hundred = parsePlain("100");
  if (!ratio || !hundred) return null;
  return formatPlain(mulPlain(ratio, hundred), { maxFrac: 4, grouping: false, stripTrailing: true });
}

/** Absolute size that counts as large. Uses 1% of total supply, or a 90th percentile when the sample is large enough. */
export function largeThreshold(values: string[], totalSupplyHuman: string | null): string | null {
  if (totalSupplyHuman && cmpSigned(totalSupplyHuman, "0") > 0) {
    const supply = parsePlain(totalSupplyHuman);
    const share = parsePlain(LARGE_SUPPLY_SHARE);
    if (supply && share) {
      return formatPlain(mulPlain(supply, share), { maxFrac: 18, grouping: false, stripTrailing: true });
    }
  }
  const positive = values.filter((value) => cmpSigned(value, "0") > 0);
  if (positive.length < LARGE_SWAP_MIN_SAMPLE) return null;
  return percentileThreshold(positive, LARGE_SWAP_PERCENTILE);
}

export function isLarge(amount: string, threshold: string | null): boolean {
  if (!threshold) return false;
  return cmpSigned(amount, threshold) >= 0;
}

export type TransferObservationDraft = {
  wallet: string;
  classification: "large_accumulation" | "large_distribution" | "net_inflow" | "net_outflow";
  netFlowRaw: string;
  txHash: string;
  blockNumber: string;
  logIndex: number;
  timestamp: string;
};

/** Deterministic transfer classifications for one window. Pools and the zero address are excluded. */
export function transferObservationDrafts(input: {
  transfers: TokenTransferFact[];
  now: Date;
  windowId: IntelWindowId;
  poolAddresses?: string[];
  totalSupplyRaw?: string | null;
  decimals: number | null;
}): TransferObservationDraft[] {
  if (input.decimals == null) return [];
  const pools = new Set((input.poolAddresses ?? []).map((address) => address.toLowerCase()));
  const rows = transfersInWindow(input.transfers, input.now, input.windowId);
  const grouped = new Map<string, TokenTransferFact[]>();
  for (const row of rows) {
    for (const wallet of [row.from, row.to]) {
      if (wallet === ZERO_ADDRESS || pools.has(wallet)) continue;
      const list = grouped.get(wallet) ?? [];
      list.push(row);
      grouped.set(wallet, list);
    }
  }
  const nets: Array<{ wallet: string; netRaw: string; rows: TokenTransferFact[] }> = [];
  for (const [wallet, walletRows] of grouped) {
    const received = sumPlain(walletRows.filter((row) => row.to === wallet).map((row) => row.amount));
    const sent = sumPlain(walletRows.filter((row) => row.from === wallet).map((row) => row.amount));
    const netRaw = subPlainStr(received, sent);
    if (cmpSigned(netRaw, "0") === 0) continue;
    nets.push({ wallet, netRaw, rows: walletRows });
  }
  const humanNets = nets
    .map((row) => humanAmount(absRaw(row.netRaw), input.decimals))
    .filter((row): row is string => Boolean(row));
  const supplyHuman = input.totalSupplyRaw ? humanAmount(input.totalSupplyRaw, input.decimals) : null;
  const thresholdHuman = largeThreshold(humanNets, supplyHuman);
  const drafts: TransferObservationDraft[] = [];
  for (const row of nets) {
    const latest = row.rows.slice().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0]!;
    const netHuman = humanAmount(absRaw(row.netRaw), input.decimals);
    const base = {
      wallet: row.wallet,
      netFlowRaw: row.netRaw,
      txHash: latest.txHash,
      blockNumber: latest.blockNumber,
      logIndex: latest.logIndex,
      timestamp: latest.timestamp,
    };
    const large = Boolean(netHuman && isLarge(netHuman, thresholdHuman));
    if (cmpSigned(row.netRaw, "0") > 0) {
      drafts.push({ ...base, classification: "net_inflow" });
      if (large) drafts.push({ ...base, classification: "large_accumulation" });
    } else {
      drafts.push({ ...base, classification: "net_outflow" });
      if (large) drafts.push({ ...base, classification: "large_distribution" });
    }
  }
  return drafts;
}

function absRaw(value: string): string {
  return value.startsWith("-") ? value.slice(1) : value;
}
