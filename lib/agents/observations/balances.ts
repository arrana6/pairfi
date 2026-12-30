import { cmpSigned, subPlainStr, sumPlain } from "@/lib/intel/math";
import { ZERO_ADDRESS } from "@/lib/intel/phase2/model";
import type { TokenTransferFact } from "@/lib/intel/types";

export type WalletBalanceDraft = {
  chainId: number;
  tokenAddress: string;
  wallet: string;
  received: string;
  sent: string;
  balance: string;
  inboundCount: number;
  outboundCount: number;
  firstObservedAt: string;
  latestObservedAt: string;
  latestTxHash: string;
  latestBlock: string;
  latestLogIndex: number;
  balanceDerivable: boolean;
};

export function emptyBalanceMap(): Map<string, WalletBalanceDraft> {
  return new Map();
}

/** Incremental balance update shared by the transfer index and observation tests. */
export function nextWalletBalance(
  current: WalletBalanceDraft | null,
  row: TokenTransferFact,
  wallet: string,
  direction: "in" | "out",
): WalletBalanceDraft {
  const amount = row.amount;
  if (!current) {
    return {
      chainId: row.chainId,
      tokenAddress: row.tokenAddress.toLowerCase(),
      wallet,
      received: direction === "in" ? amount : "0",
      sent: direction === "out" ? amount : "0",
      balance: direction === "in" ? amount : subPlainStr("0", amount),
      inboundCount: direction === "in" ? 1 : 0,
      outboundCount: direction === "out" ? 1 : 0,
      firstObservedAt: row.timestamp,
      latestObservedAt: row.timestamp,
      latestTxHash: row.txHash,
      latestBlock: row.blockNumber,
      latestLogIndex: row.logIndex,
      balanceDerivable: direction === "in",
    };
  }
  const nextBalance = direction === "in" ? sumPlain([current.balance, amount]) : subPlainStr(current.balance, amount);
  const derivable = current.balanceDerivable && (direction === "in" || cmpSigned(current.balance, amount) >= 0);
  return {
    ...current,
    received: direction === "in" ? sumPlain([current.received, amount]) : current.received,
    sent: direction === "out" ? sumPlain([current.sent, amount]) : current.sent,
    balance: nextBalance,
    inboundCount: current.inboundCount + (direction === "in" ? 1 : 0),
    outboundCount: current.outboundCount + (direction === "out" ? 1 : 0),
    latestObservedAt: row.timestamp,
    latestTxHash: row.txHash,
    latestBlock: row.blockNumber,
    latestLogIndex: row.logIndex,
    balanceDerivable: derivable,
  };
}

export function applyTransferToBalances(balances: Map<string, WalletBalanceDraft>, row: TokenTransferFact): void {
  if (cmpSigned(row.amount, "0") <= 0 || row.from.toLowerCase() === row.to.toLowerCase()) return;
  const tokenRow = { ...row, tokenAddress: row.tokenAddress.toLowerCase(), from: row.from.toLowerCase(), to: row.to.toLowerCase() };
  if (tokenRow.from !== ZERO_ADDRESS) {
    const key = balanceKey(tokenRow.chainId, tokenRow.tokenAddress, tokenRow.from);
    balances.set(key, nextWalletBalance(balances.get(key) ?? null, tokenRow, tokenRow.from, "out"));
  }
  if (tokenRow.to !== ZERO_ADDRESS) {
    const key = balanceKey(tokenRow.chainId, tokenRow.tokenAddress, tokenRow.to);
    balances.set(key, nextWalletBalance(balances.get(key) ?? null, tokenRow, tokenRow.to, "in"));
  }
}

export function balanceKey(chainId: number, tokenAddress: string, wallet: string): string {
  return `${chainId}:${tokenAddress.toLowerCase()}:${wallet.toLowerCase()}`;
}

export function balancesFromTransfers(rows: TokenTransferFact[]): Map<string, WalletBalanceDraft> {
  const balances = emptyBalanceMap();
  for (const row of rows) applyTransferToBalances(balances, row);
  return balances;
}
