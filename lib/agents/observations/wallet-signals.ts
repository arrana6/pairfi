import { balancesFromTransfers, type WalletBalanceDraft } from "@/lib/agents/observations/balances";
import { AGENT_OBSERVATION_WINDOW, WALLET_SIGNALS, type WalletSignal, type WalletSignalRecord } from "@/lib/agents/observations/types";
import { INTEL_WINDOW_MS } from "@/lib/intel/constants";
import { cmpSigned, subPlainStr, sumPlain } from "@/lib/intel/math";
import { humanAmount, isLarge, largeThreshold, sortTransfers, ZERO_ADDRESS } from "@/lib/intel/phase2/model";
import type { TokenTransferFact } from "@/lib/intel/types";

const HIGH_ACTIVITY_MIN = 6;
const REPEATED_FLOW_MIN = 2;

export type PriorBalance = { balance: string; derivable: boolean };

/**
 * Activity labels from indexed transfers.
 * These describe flow. They do not claim a wallet is malicious.
 */
export function deriveWalletSignals(input: {
  transfers: TokenTransferFact[];
  priorBalances?: Map<string, PriorBalance>;
  now: Date;
  decimals: number | null;
  totalSupplyRaw?: string | null;
  poolAddresses?: string[];
}): WalletSignalRecord[] {
  const windowStart = input.now.getTime() - INTEL_WINDOW_MS["24h"];
  const pools = new Set((input.poolAddresses ?? []).map((address) => address.toLowerCase()));
  const history = sortTransfers(input.transfers);
  const priorFromHistory = balancesFromTransfers(history.filter((row) => Date.parse(row.timestamp) < windowStart));
  const rows = history.filter((row) => {
    const at = Date.parse(row.timestamp);
    return Number.isFinite(at) && at >= windowStart && at <= input.now.getTime();
  });
  const grouped = new Map<string, TokenTransferFact[]>();
  for (const row of rows) {
    for (const wallet of [row.from.toLowerCase(), row.to.toLowerCase()]) {
      if (wallet === ZERO_ADDRESS || pools.has(wallet)) continue;
      const list = grouped.get(wallet) ?? [];
      list.push(row);
      grouped.set(wallet, list);
    }
  }
  const legs: Array<{ wallet: string; netRaw: string; inbound: string[]; outbound: string[]; rows: TokenTransferFact[] }> = [];
  for (const [wallet, walletRows] of grouped) {
    const inbound = walletRows.filter((row) => row.to.toLowerCase() === wallet).map((row) => row.amount);
    const outbound = walletRows.filter((row) => row.from.toLowerCase() === wallet).map((row) => row.amount);
    const netRaw = subPlainStr(sumPlain(inbound), sumPlain(outbound));
    legs.push({ wallet, netRaw, inbound, outbound, rows: walletRows });
  }
  const supplyHuman = input.totalSupplyRaw && input.decimals != null ? humanAmount(input.totalSupplyRaw, input.decimals) : null;
  const humanLegs = legs.flatMap((row) =>
    [...row.inbound, ...row.outbound]
      .map((amount) => (input.decimals == null ? null : humanAmount(amount, input.decimals)))
      .filter((amount): amount is string => Boolean(amount)),
  );
  const threshold = input.decimals == null ? null : largeThreshold(humanLegs, supplyHuman);
  const records: WalletSignalRecord[] = [];
  for (const row of legs) {
    const latest = row.rows.slice().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0]!;
    const historical = priorFromHistory.get(`${latest.chainId}:${latest.tokenAddress.toLowerCase()}:${row.wallet}`);
    const prior = historical
      ? { balance: historical.balance, derivable: historical.balanceDerivable }
      : input.priorBalances?.get(row.wallet);
    const priorBalance = prior?.balance ?? "0";
    const ending = sumPlain([priorBalance, row.netRaw]);
    const signals = new Set<WalletSignal>();
    if ((prior == null || (prior.derivable && cmpSigned(priorBalance, "0") === 0)) && cmpSigned(ending, "0") > 0 && row.inbound.length > 0) {
      signals.add("NEW_POSITION");
    }
    if (cmpSigned(row.netRaw, "0") > 0 && row.inbound.length >= REPEATED_FLOW_MIN) signals.add("ACCUMULATING");
    if (cmpSigned(row.netRaw, "0") < 0 && row.outbound.length >= REPEATED_FLOW_MIN) signals.add("DISTRIBUTING");
    if (threshold && row.inbound.some((amount) => isLargeAmount(amount, input.decimals, threshold))) signals.add("LARGE_INFLOW");
    if (threshold && row.outbound.some((amount) => isLargeAmount(amount, input.decimals, threshold))) signals.add("LARGE_OUTFLOW");
    if (row.rows.length >= HIGH_ACTIVITY_MIN) signals.add("HIGH_ACTIVITY");
    for (const classification of WALLET_SIGNALS) {
      if (!signals.has(classification)) continue;
      records.push({
        chainId: latest.chainId,
        tokenAddress: latest.tokenAddress.toLowerCase(),
        wallet: row.wallet,
        classification,
        window: AGENT_OBSERVATION_WINDOW,
        observedAt: latest.timestamp,
        netFlow: row.netRaw,
        txHash: latest.txHash,
        blockNumber: latest.blockNumber,
        logIndex: latest.logIndex,
      });
    }
  }
  return records;
}

export function priorBalancesBefore(balances: WalletBalanceDraft[], tokenAddress: string): Map<string, PriorBalance> {
  const token = tokenAddress.toLowerCase();
  const map = new Map<string, PriorBalance>();
  for (const row of balances) {
    if (row.tokenAddress.toLowerCase() !== token) continue;
    map.set(row.wallet.toLowerCase(), { balance: row.balance, derivable: row.balanceDerivable });
  }
  return map;
}

function isLargeAmount(raw: string, decimals: number | null, threshold: string): boolean {
  if (decimals == null) return false;
  const human = humanAmount(raw, decimals);
  return Boolean(human && isLarge(human, threshold));
}
