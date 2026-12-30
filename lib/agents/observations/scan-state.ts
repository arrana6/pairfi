import { applyTransferToBalances, balanceKey, balancesFromTransfers, type WalletBalanceDraft } from "@/lib/agents/observations/balances";
import { holderSnapshotFromTransfers } from "@/lib/agents/observations/holders";
import { rewoundCursor, type ScanCursor } from "@/lib/agents/observations/scan-plan";
import type { ObservationHolderSnapshot, WalletSignalRecord } from "@/lib/agents/observations/types";
import { deriveWalletSignals, type PriorBalance } from "@/lib/agents/observations/wallet-signals";
import { selectNewTransfers, sortTransfers, transferKey } from "@/lib/intel/phase2/model";
import type { TokenTransferFact } from "@/lib/intel/types";

export type ObservationScanState = {
  cursor: ScanCursor | null;
  transfers: TokenTransferFact[];
  balances: Map<string, WalletBalanceDraft>;
  walletObservations: WalletSignalRecord[];
  holderSnapshots: ObservationHolderSnapshot[];
};

export function emptyScanState(): ObservationScanState {
  return { cursor: null, transfers: [], balances: new Map(), walletObservations: [], holderSnapshots: [] };
}

export function commitScanBatch(
  state: ObservationScanState,
  input: {
    chainId: number;
    tokenAddress: string;
    transfers: TokenTransferFact[];
    startBlock: bigint;
    indexedToBlock: bigint;
    fromBlock?: bigint;
    indexedBlockHash?: string | null;
    historyComplete?: boolean;
    completeness: "complete" | "partial";
    coveredFrom: Date | null;
    coveredTo: Date | null;
    decimals: number | null;
    totalSupplyRaw: string | null;
    now: Date;
    priorBalances: Map<string, PriorBalance>;
    poolAddresses?: string[];
  },
): { state: ObservationScanState; inserted: number } {
  const tokenAddress = input.tokenAddress.toLowerCase();
  if (state.cursor && input.indexedToBlock <= state.cursor.indexedToBlock) return { state, inserted: 0 };
  if (input.fromBlock !== undefined && input.fromBlock !== (state.cursor ? state.cursor.indexedToBlock + 1n : input.startBlock)) throw new Error("Transfer cursor changed.");
  const known = new Set(state.transfers.map((row) => transferKey(row)));
  const fresh = sortTransfers(selectNewTransfers(input.transfers, known));
  const transfers = state.transfers.concat(fresh);
  const balances = new Map(state.balances);
  for (const row of fresh) applyTransferToBalances(balances, row);
  let coveredFrom = input.coveredFrom;
  let coveredTo = input.coveredTo;
  for (const row of fresh) {
    const at = new Date(row.timestamp);
    if (!coveredFrom || at < coveredFrom) coveredFrom = at;
    if (!coveredTo || at > coveredTo) coveredTo = at;
  }
  const cursor: ScanCursor = {
    chainId: input.chainId,
    tokenAddress,
    startBlock: state.cursor?.startBlock ?? input.startBlock,
    indexedToBlock: input.indexedToBlock,
    indexedBlockHash: input.indexedBlockHash,
    historyComplete: input.historyComplete,
    coveredFrom,
    coveredTo,
    completeness: input.completeness,
  };
  const tokenTransfers = transfers.filter((row) => row.chainId === input.chainId && row.tokenAddress.toLowerCase() === tokenAddress);
  const signals = deriveWalletSignals({
    transfers: tokenTransfers,
    historyComplete: input.historyComplete,
    now: input.now,
    decimals: input.decimals,
    totalSupplyRaw: input.totalSupplyRaw,
    poolAddresses: input.poolAddresses,
  });
  const walletObservations = state.walletObservations.filter((row) => !(row.chainId === input.chainId && row.tokenAddress === tokenAddress)).concat(signals);
  const holderSnapshots = state.holderSnapshots.slice();
  if (input.completeness === "complete") {
    holderSnapshots.push(
      holderSnapshotFromTransfers({
        chainId: input.chainId,
        tokenAddress,
        transfers: transfers.filter((row) => row.chainId === input.chainId && row.tokenAddress.toLowerCase() === tokenAddress),
        capturedAt: input.now.toISOString(),
        decimals: input.historyComplete ? input.decimals : null,
        totalSupplyRaw: input.totalSupplyRaw,
      }),
    );
  }
  return {
    inserted: fresh.length,
    state: { cursor, transfers, balances, walletObservations, holderSnapshots },
  };
}

export function rewindScanState(state: ObservationScanState, chainId: number, tokenAddress: string, safeHead: bigint): ObservationScanState {
  if (!state.cursor || state.cursor.chainId !== chainId || state.cursor.tokenAddress !== tokenAddress.toLowerCase()) return state;
  const cursor = rewoundCursor(state.cursor, safeHead);
  const token = tokenAddress.toLowerCase();
  const transfers = state.transfers.filter((row) => {
    if (row.chainId !== chainId || row.tokenAddress.toLowerCase() !== token) return true;
    return BigInt(row.blockNumber) <= cursor.indexedToBlock;
  });
  const rebuilt = balancesFromTransfers(transfers.filter((row) => row.chainId === chainId && row.tokenAddress.toLowerCase() === token));
  const balances = new Map([...state.balances].filter(([key]) => !key.startsWith(`${chainId}:${token}:`)));
  for (const [key, value] of rebuilt) balances.set(key, value);
  return { ...state, cursor, transfers, balances, walletObservations: state.walletObservations.filter((r) => r.chainId !== chainId || r.tokenAddress !== token), holderSnapshots: state.holderSnapshots.filter((r) => r.chainId !== chainId || r.tokenAddress !== token) };
}

export function priorFromState(state: ObservationScanState, chainId: number, tokenAddress: string, wallets: string[]): Map<string, PriorBalance> {
  const map = new Map<string, PriorBalance>();
  for (const wallet of wallets) {
    const row = state.balances.get(balanceKey(chainId, tokenAddress, wallet));
    if (!row) continue;
    map.set(wallet.toLowerCase(), { balance: row.balance, derivable: row.balanceDerivable });
  }
  return map;
}
