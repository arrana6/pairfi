/**
 * Incremental Robinhood Chain transfer scan.
 * Reads logs and checkpoints TokenTransferCursor. Does not send transactions.
 */
import type { PriorBalance } from "@/lib/agents/observations/wallet-signals";
import { confirmedHead, planTransferScan, rewoundCursor, TRANSFER_SCAN_MODE, type ScanCursor } from "@/lib/agents/observations/scan-plan";
import { TRANSFER_INDEX_CHAIN_ID } from "@/lib/intel/constants";
import { ERC20_TRANSFER_EVENT, assertTransferIndexChain, transferFactFromLog } from "@/lib/intel/transfers/logs";
import type { TokenTransferFact } from "@/lib/intel/types";

export { TRANSFER_SCAN_MODE };

const WRITE_METHODS = [["send", "Transaction"].join(""), ["write", "Contract"].join(""), ["deploy", "Contract"].join("")] as const;

export type ScanLog = {
  data: `0x${string}`;
  topics: readonly `0x${string}`[] | [];
  blockNumber?: bigint | null;
  transactionHash?: `0x${string}` | null;
  logIndex?: number | null;
};

export type TransferReadClient = {
  getChainId(): Promise<number>;
  getBlockNumber(): Promise<bigint>;
  getBlock(args: { blockNumber: bigint }): Promise<{ timestamp: bigint }>;
  getLogs(args: {
    address: `0x${string}`;
    event: typeof ERC20_TRANSFER_EVENT;
    fromBlock: bigint;
    toBlock: bigint;
  }): Promise<ScanLog[]>;
};

export type TransferScanStore = {
  getCursor(chainId: number, tokenAddress: string): Promise<ScanCursor | null>;
  rewind(chainId: number, tokenAddress: string, safeHead: bigint): Promise<void>;
  balancesFor(chainId: number, tokenAddress: string, wallets: string[]): Promise<Map<string, PriorBalance>>;
  commit(input: {
    chainId: number;
    tokenAddress: string;
    transfers: TokenTransferFact[];
    startBlock: bigint;
    indexedToBlock: bigint;
    completeness: "complete" | "partial";
    coveredFrom: Date | null;
    coveredTo: Date | null;
    decimals: number | null;
    totalSupplyRaw: string | null;
    now: Date;
    priorBalances: Map<string, PriorBalance>;
    poolAddresses?: string[];
  }): Promise<{ inserted: number }>;
  finalize?(input: {
    chainId: number;
    tokenAddress: string;
    decimals: number | null;
    totalSupplyRaw: string | null;
    now: Date;
    poolAddresses?: string[];
  }): Promise<void>;
};

export type TransferScanResult = {
  mode: typeof TRANSFER_SCAN_MODE;
  chainWrites: 0;
  fullRescan: false;
  rewound: boolean;
  status: "caught_up" | "scanned";
  safeHead: bigint;
  ranges: Array<{ from: bigint; to: bigint }>;
  inserted: number;
};

export function assertReadOnlyScanClient(client: object): void {
  for (const method of WRITE_METHODS) {
    if (method in client && typeof (client as Record<string, unknown>)[method] === "function") {
      throw new Error(`Transfer scanner refuses chain write method ${method}.`);
    }
  }
}

export async function runTransferScan(input: {
  client: TransferReadClient;
  chainId: number;
  tokenAddress: string;
  tokenStartBlock: bigint;
  confirmations: bigint;
  batchSize: bigint;
  decimals: number | null;
  totalSupplyRaw: string | null;
  store: TransferScanStore;
  now?: Date;
  poolAddresses?: string[];
}): Promise<TransferScanResult> {
  assertReadOnlyScanClient(input.client);
  assertTransferIndexChain(input.chainId);
  if (input.chainId !== TRANSFER_INDEX_CHAIN_ID) {
    throw new Error(`Transfer scanner only reads Robinhood Chain ${TRANSFER_INDEX_CHAIN_ID}.`);
  }
  const rpcChain = await input.client.getChainId();
  if (rpcChain !== input.chainId) throw new Error(`RPC returned chain ${rpcChain}, expected ${input.chainId}.`);
  const tokenAddress = input.tokenAddress.toLowerCase();
  const head = await input.client.getBlockNumber();
  const safeHead = confirmedHead(head, input.confirmations);
  const existing = await input.store.getCursor(input.chainId, tokenAddress);
  let rewound = false;
  if (existing && existing.indexedToBlock > safeHead) {
    await input.store.rewind(input.chainId, tokenAddress, safeHead);
    rewound = true;
  }
  const cursor = rewound && existing ? rewoundCursor(existing, safeHead) : await input.store.getCursor(input.chainId, tokenAddress);
  const plan = planTransferScan({
    cursor,
    tokenStartBlock: existing?.startBlock ?? input.tokenStartBlock,
    head,
    confirmations: input.confirmations,
    batchSize: input.batchSize,
  });
  if (plan.status === "caught_up") {
    return { mode: TRANSFER_SCAN_MODE, chainWrites: 0, fullRescan: false, rewound, status: "caught_up", safeHead, ranges: [], inserted: 0 };
  }
  const now = input.now ?? new Date();
  let coveredFrom = cursor?.coveredFrom ?? null;
  let coveredTo = cursor?.coveredTo ?? null;
  let inserted = 0;
  const startBlock = cursor?.startBlock ?? input.tokenStartBlock;
  for (const range of plan.ranges) {
    const logs = await input.client.getLogs({
      address: tokenAddress as `0x${string}`,
      event: ERC20_TRANSFER_EVENT,
      fromBlock: range.from,
      toBlock: range.to,
    });
    const stamps = new Map<string, string>();
    const facts: TokenTransferFact[] = [];
    for (const log of logs) {
      if (log.blockNumber == null || log.blockNumber > safeHead) continue;
      const key = log.blockNumber.toString();
      let stamp = stamps.get(key);
      if (!stamp) {
        const block = await input.client.getBlock({ blockNumber: log.blockNumber });
        stamp = new Date(Number(block.timestamp) * 1000).toISOString();
        stamps.set(key, stamp);
      }
      const fact = transferFactFromLog({ chainId: input.chainId, tokenAddress, log, timestamp: stamp });
      if (fact) facts.push(fact);
    }
    for (const fact of facts) {
      const at = new Date(fact.timestamp);
      if (!coveredFrom || at < coveredFrom) coveredFrom = at;
      if (!coveredTo || at > coveredTo) coveredTo = at;
    }
    const wallets = [...new Set(facts.flatMap((fact) => [fact.from, fact.to]))];
    const priorBalances = await input.store.balancesFor(input.chainId, tokenAddress, wallets);
    const committed = await input.store.commit({
      chainId: input.chainId,
      tokenAddress,
      transfers: facts,
      startBlock,
      indexedToBlock: range.to,
      completeness: range.to >= safeHead ? "complete" : "partial",
      coveredFrom,
      coveredTo,
      decimals: input.decimals,
      totalSupplyRaw: input.totalSupplyRaw,
      now,
      priorBalances,
      poolAddresses: input.poolAddresses,
    });
    inserted += committed.inserted;
  }
  if (inserted > 0 && input.store.finalize) {
    await input.store.finalize({
      chainId: input.chainId,
      tokenAddress,
      decimals: input.decimals,
      totalSupplyRaw: input.totalSupplyRaw,
      now,
      poolAddresses: input.poolAddresses,
    });
  }
  return {
    mode: TRANSFER_SCAN_MODE,
    chainWrites: 0,
    fullRescan: false,
    rewound,
    status: "scanned",
    safeHead,
    ranges: plan.ranges,
    inserted,
  };
}
