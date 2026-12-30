import { balancesFromTransfers, type WalletBalanceDraft } from "@/lib/agents/observations/balances";
import { WALLET_SIGNALS, type WalletSignal, type WalletSignalRecord } from "@/lib/agents/observations/types";
import { cmpSigned, subPlainStr, sumPlain } from "@/lib/intel/math";
import { humanAmount, isLarge, largeThreshold, sortTransfers, selectNewTransfers, ZERO_ADDRESS } from "@/lib/intel/phase2/model";
import type { TokenTransferFact } from "@/lib/intel/types";

export type PriorBalance = { balance: string; derivable: boolean };

/** Confirmed transfer flow, not trading performance or evidence of wallet skill. */
export function deriveWalletSignals(input: {
  transfers: TokenTransferFact[];
  /** Balances at the WINDOW START, never the start of an arbitrary scanner batch. */
  priorBalances?: Map<string, PriorBalance>;
  historyComplete?: boolean;
  truncated?: boolean;
  now: Date;
  windowHours?: 1 | 6 | 24;
  decimals: number | null;
  totalSupplyRaw?: string | null;
  poolAddresses?: string[];
}): WalletSignalRecord[] {
  const hours = input.windowHours ?? 24;
  const windowStart = input.now.getTime() - hours * 60 * 60_000;
  const pools = new Set((input.poolAddresses ?? []).map((a) => a.toLowerCase()));
  const history = sortTransfers(selectNewTransfers(input.transfers, [])).filter((r) => cmpSigned(r.amount, "0") > 0 && r.from.toLowerCase() !== r.to.toLowerCase());
  const priorHistory = balancesFromTransfers(history.filter((r) => Date.parse(r.timestamp) < windowStart));
  const rows = history.filter((r) => Date.parse(r.timestamp) >= windowStart && Date.parse(r.timestamp) <= input.now.getTime());
  const groups = new Map<string, { wallet: string; rows: TokenTransferFact[] }>();
  for (const row of rows) for (const wallet of new Set([row.from.toLowerCase(), row.to.toLowerCase()])) {
    if (wallet === ZERO_ADDRESS || pools.has(wallet)) continue;
    const key = `${row.chainId}:${row.tokenAddress.toLowerCase()}:${wallet}`;
    const group = groups.get(key) ?? { wallet, rows: [] };
    group.rows.push(row); groups.set(key, group);
  }
  const records: WalletSignalRecord[] = [];
  const positive = new Map<string, string[]>();
  const newPositions = new Map<string, string[]>();
  for (const [key, group] of groups) {
    const { wallet, rows: walletRows } = group;
    const latest = walletRows.at(-1)!;
    const inbound = walletRows.filter((r) => r.to.toLowerCase() === wallet).map((r) => r.amount);
    const outbound = walletRows.filter((r) => r.from.toLowerCase() === wallet).map((r) => r.amount);
    const inflow = sumPlain(inbound), outflow = sumPlain(outbound), net = subPlainStr(inflow, outflow);
    const historical = priorHistory.get(key);
    const prior = input.priorBalances?.get(key) ?? input.priorBalances?.get(wallet) ??
      (input.historyComplete ? { balance: historical?.balance ?? "0", derivable: historical?.balanceDerivable ?? true } : undefined);
    const ending = prior?.derivable ? sumPlain([prior.balance, net]) : null;
    const scope = `${latest.chainId}:${latest.tokenAddress.toLowerCase()}`;
    const classifications = new Set<WalletSignal>();
    if (!input.truncated && cmpSigned(net, "0") > 0) {
      classifications.add("BALANCE_INCREASE");
      positive.set(scope, [...(positive.get(scope) ?? []), wallet]);
      if (inbound.length >= 2) classifications.add("ACCUMULATING");
      if (prior?.derivable && cmpSigned(prior.balance, "0") > 0) classifications.add("INCREASING_POSITION");
      if (prior?.derivable && cmpSigned(prior.balance, "0") === 0 && ending && cmpSigned(ending, "0") > 0) {
        classifications.add("NEW_POSITION");
        newPositions.set(scope, [...(newPositions.get(scope) ?? []), wallet]);
      }
    }
    if (!input.truncated && cmpSigned(net, "0") < 0) {
      classifications.add("BALANCE_DECREASE");
      if (outbound.length >= 2) classifications.add("DISTRIBUTING");
      if (prior?.derivable && ending && cmpSigned(ending, "0") >= 0) classifications.add("DECREASING_POSITION");
    }
    const population = rows.filter((r) => r.chainId === latest.chainId && r.tokenAddress.toLowerCase() === latest.tokenAddress.toLowerCase());
    const amounts = input.decimals == null ? [] : population.map((r) => humanAmount(r.amount, input.decimals!)).filter((a): a is string => a !== null);
    const supply = input.totalSupplyRaw && input.decimals != null ? humanAmount(input.totalSupplyRaw, input.decimals) : null;
    const threshold = input.decimals == null ? null : largeThreshold(amounts, supply);
    const large = (values: string[]) => Boolean(threshold && input.decimals != null && values.some((v) => { const human = humanAmount(v, input.decimals!); return human && isLarge(human, threshold); }));
    if (large(inbound)) classifications.add("LARGE_INFLOW");
    if (large(outbound)) classifications.add("LARGE_OUTFLOW");
    if (walletRows.length >= 6) classifications.add("HIGH_ACTIVITY");
    for (const classification of WALLET_SIGNALS) if (classifications.has(classification)) records.push({
      chainId: latest.chainId, tokenAddress: latest.tokenAddress.toLowerCase(), wallet, classification,
      window: `agents:${hours}h`, observedAt: latest.timestamp, netFlow: net,
      txHash: latest.txHash, blockNumber: latest.blockNumber, logIndex: latest.logIndex,
      evidence: { inflowRaw: inflow, outflowRaw: outflow, netFlowRaw: net, windowStart: new Date(windowStart).toISOString(), windowEnd: input.now.toISOString(),
        startingBalanceRaw: prior?.derivable ? prior.balance : null, endingBalanceRaw: ending,
        tokenDecimals: input.decimals, totalSupplyRaw: input.totalSupplyRaw ?? null, historyComplete: input.historyComplete === true, truncated: input.truncated === true, largeThresholdTokens: threshold, note: "Indexed transfer flow; no P&L or wallet skill is inferred." },
    });
  }
  for (const [scope, wallets] of positive) if (wallets.length >= 2) {
    const first = records.find((r) => `${r.chainId}:${r.tokenAddress}` === scope && r.wallet === wallets[0])!;
    records.push({ ...first, classification: "WALLET_CONVERGENCE", evidence: { ...first.evidence, wallets, walletCount: wallets.length, note: "Distinct addresses with positive net inflow; addresses may share an owner." } });
    const entering = newPositions.get(scope) ?? [];
    if (entering.length >= 2) records.push({ ...first, classification: "MULTIPLE_NEW_POSITIONS", evidence: { ...first.evidence, wallets: entering, walletCount: entering.length } });
  }
  return records;
}

export function priorBalancesBefore(balances: WalletBalanceDraft[], tokenAddress: string): Map<string, PriorBalance> {
  return new Map(balances.filter((r) => r.tokenAddress.toLowerCase() === tokenAddress.toLowerCase()).map((r) => [r.wallet.toLowerCase(), { balance: r.balance, derivable: r.balanceDerivable }]));
}
