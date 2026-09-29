import { cmpSigned, sumPlain } from "../math";
import type { StoredHolderSnapshot, StoredWalletBalance, TokenTransferFact } from "../types";
import {
  humanAmount,
  isLarge,
  largeThreshold,
  replayLedgers,
  shareRatio,
  type WalletLedger,
} from "./model";

export type HolderPosition = {
  wallet: string;
  balanceRaw: string;
  balanceHuman: string;
  firstObservedAt: string;
  latestObservedAt: string;
  latestTxHash: string;
  latestBlock: string;
  latestLogIndex: number | null;
  txHashes: string[];
};

export type HolderCensus = {
  complete: boolean;
  holderCount: number | null;
  positions: HolderPosition[];
  top10ShareOfSupply: string | null;
  top20ShareOfSupply: string | null;
  top10ShareOfObservable: string | null;
  top20ShareOfObservable: string | null;
  observableSum: string | null;
};

function fromLedger(ledger: WalletLedger, decimals: number | null): HolderPosition | null {
  const human = humanAmount(ledger.balance, decimals);
  if (!human) return null;
  return {
    wallet: ledger.wallet,
    balanceRaw: ledger.balance,
    balanceHuman: human,
    firstObservedAt: ledger.firstObservedAt,
    latestObservedAt: ledger.latestObservedAt,
    latestTxHash: ledger.latestTxHash,
    latestBlock: ledger.latestBlock,
    latestLogIndex: ledger.latestLogIndex,
    txHashes: ledger.txHashes,
  };
}

function fromStored(row: StoredWalletBalance, decimals: number | null): HolderPosition | null {
  if (!row.derivable || !row.latestTxHash || !row.latestBlock) return null;
  const human = humanAmount(row.balance, decimals);
  if (!human) return null;
  return {
    wallet: row.wallet.toLowerCase(),
    balanceRaw: row.balance,
    balanceHuman: human,
    firstObservedAt: row.firstObservedAt,
    latestObservedAt: row.latestObservedAt,
    latestTxHash: row.latestTxHash,
    latestBlock: row.latestBlock,
    latestLogIndex: row.latestLogIndex,
    txHashes: [row.latestTxHash],
  };
}

export function censusFromPositions(
  positions: HolderPosition[],
  totalSupplyHuman: string | null,
  complete: boolean,
): HolderCensus {
  if (!complete) {
    return {
      complete: false,
      holderCount: null,
      positions: [],
      top10ShareOfSupply: null,
      top20ShareOfSupply: null,
      top10ShareOfObservable: null,
      top20ShareOfObservable: null,
      observableSum: null,
    };
  }
  const positive = positions
    .filter((row) => cmpSigned(row.balanceHuman, "0") > 0)
    .sort((a, b) => cmpSigned(b.balanceHuman, a.balanceHuman));
  const observable = sumPlain(positive.map((row) => row.balanceHuman));
  const top10 = sumPlain(positive.slice(0, 10).map((row) => row.balanceHuman));
  const top20 = sumPlain(positive.slice(0, 20).map((row) => row.balanceHuman));
  const supplyConsistent =
    !totalSupplyHuman || cmpSigned(observable, totalSupplyHuman) <= 0;
  return {
    complete: true,
    holderCount: positive.length,
    positions: positive,
    top10ShareOfSupply: supplyConsistent ? shareRatio(top10, totalSupplyHuman) : null,
    top20ShareOfSupply: supplyConsistent ? shareRatio(top20, totalSupplyHuman) : null,
    top10ShareOfObservable: shareRatio(top10, observable),
    top20ShareOfObservable: shareRatio(top20, observable),
    observableSum: observable,
  };
}

export function censusFromTransfers(input: {
  transfers: TokenTransferFact[];
  decimals: number | null;
  totalSupplyHuman: string | null;
  before?: Date;
}): HolderCensus {
  const ledgers = replayLedgers(input.transfers, input.before);
  const incomplete = [...ledgers.values()].some((row) => !row.derivable);
  if (incomplete || input.decimals == null) {
    return censusFromPositions([], input.totalSupplyHuman, false);
  }
  const positions = [...ledgers.values()]
    .map((row) => fromLedger(row, input.decimals))
    .filter((row): row is HolderPosition => Boolean(row));
  return censusFromPositions(positions, input.totalSupplyHuman, true);
}

export function censusFromStored(input: {
  balances: StoredWalletBalance[];
  decimals: number | null;
  totalSupplyHuman: string | null;
  reportedHolderCount: number | null;
}): HolderCensus {
  if (input.decimals == null || input.reportedHolderCount == null) {
    return censusFromPositions([], input.totalSupplyHuman, false);
  }
  if (input.balances.some((row) => !row.derivable || !row.latestTxHash)) {
    return censusFromPositions([], input.totalSupplyHuman, false);
  }
  const positions = input.balances
    .map((row) => fromStored(row, input.decimals))
    .filter((row): row is HolderPosition => Boolean(row));
  const census = censusFromPositions(positions, input.totalSupplyHuman, true);
  const loadedPositive = positions.filter((row) => cmpSigned(row.balanceHuman, "0") > 0).length;
  if (loadedPositive !== input.reportedHolderCount && input.reportedHolderCount > positions.length) {
    return {
      ...census,
      holderCount: input.reportedHolderCount,
    };
  }
  return census;
}

export function largePositionThreshold(positions: HolderPosition[], totalSupplyHuman: string | null): string | null {
  return largeThreshold(positions.map((row) => row.balanceHuman), totalSupplyHuman);
}

export function walletsAtLeast(positions: HolderPosition[], threshold: string | null): Set<string> {
  return new Set(positions.filter((row) => isLarge(row.balanceHuman, threshold)).map((row) => row.wallet));
}

export function snapshotPair(
  snapshots: StoredHolderSnapshot[] | undefined,
  start: Date,
  end: Date,
): { previous: StoredHolderSnapshot; current: StoredHolderSnapshot } | null {
  const complete = (snapshots ?? [])
    .filter((row) => row.completeness === "complete" && row.holderCount != null && row.top10Concentration)
    .slice()
    .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const previous = [...complete].reverse().find((row) => Date.parse(row.capturedAt) <= start.getTime());
  const current = [...complete].reverse().find((row) => Date.parse(row.capturedAt) <= end.getTime());
  if (!previous || !current || previous.capturedAt === current.capturedAt) return null;
  return { previous, current };
}
