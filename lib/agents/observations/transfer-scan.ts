/**
 * Incremental Robinhood Chain transfer scan.
 * Reads logs and checkpoints TokenTransferCursor. Does not send transactions.
 */
import type { PriorBalance } from "@/lib/agents/observations/wallet-signals";
import { confirmedHead, planTransferScan, TRANSFER_SCAN_MODE, type ScanCursor } from "@/lib/agents/observations/scan-plan";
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
  blockHash?: `0x${string}` | null;
  removed?: boolean;
};

export type TransferReadClient = {
  getChainId(): Promise<number>;
  getBlockNumber(): Promise<bigint>;
  getBlock(args: { blockNumber: bigint }): Promise<{ timestamp: bigint; hash?: `0x${string}` | null }>;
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
  fullRescan: boolean;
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
  /** Only true for a verified token creation boundary; discovery first-seen is not one. */
  historyComplete?: boolean;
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
  let fullRescan = false;
  if (existing) {
    const checkpoint = existing.indexedToBlock >= 0n && existing.indexedToBlock <= safeHead
      ? await input.client.getBlock({ blockNumber: existing.indexedToBlock }) : null;
    if (existing.indexedToBlock > safeHead || !existing.indexedBlockHash || checkpoint?.hash !== existing.indexedBlockHash) {
      // Without an earlier hash checkpoint no prefix is proven canonical. Replay from the configured origin.
      await input.store.rewind(input.chainId, tokenAddress, existing.startBlock - 1n);
      rewound = true;
      fullRescan = true;
    }
  }
  let cursor = await input.store.getCursor(input.chainId, tokenAddress);
  const plan = planTransferScan({
    cursor,
    tokenStartBlock: existing?.startBlock ?? input.tokenStartBlock,
    head,
    confirmations: input.confirmations,
    batchSize: input.batchSize,
  });
  if (plan.status === "caught_up") {
    return { mode: TRANSFER_SCAN_MODE, chainWrites: 0, fullRescan, rewound, status: "caught_up", safeHead, ranges: [], inserted: 0 };
  }
  const now = input.now ?? new Date();
  let coveredFrom = cursor?.coveredFrom ?? null;
  let coveredTo = cursor?.coveredTo ?? null;
  let inserted = 0;
  const startBlock = cursor?.startBlock ?? input.tokenStartBlock;
  for (const range of plan.ranges) {
    const firstBlock = await input.client.getBlock({ blockNumber: range.from });
    const lastBlock = await input.client.getBlock({ blockNumber: range.to });
    if (!lastBlock.hash) throw new Error("RPC did not return a checkpoint hash.");
    const logs = await input.client.getLogs({
      address: tokenAddress as `0x${string}`,
      event: ERC20_TRANSFER_EVENT,
      fromBlock: range.from,
      toBlock: range.to,
    });
    const stamps = new Map<string, string>();
    const hashes = new Map<string, string | null | undefined>();
    const facts: TokenTransferFact[] = [];
    for (const log of logs) {
      if (log.removed || log.blockNumber == null || log.blockNumber < range.from || log.blockNumber > range.to) throw new Error("RPC returned an invalid transfer range.");
      const key = log.blockNumber.toString();
      let stamp = stamps.get(key);
      if (!stamp) {
        const block = await input.client.getBlock({ blockNumber: log.blockNumber });
        if (log.blockHash && log.blockHash !== block.hash) throw new Error("Transfer log changed during scan.");
        stamp = new Date(Number(block.timestamp) * 1000).toISOString();
        stamps.set(key, stamp);
        hashes.set(key, block.hash);
      }
      if (log.blockHash && hashes.get(key) !== log.blockHash) throw new Error("Inconsistent transfer block hash.");
      const fact = transferFactFromLog({ chainId: input.chainId, tokenAddress, log, timestamp: stamp });
      if (!fact) throw new Error("RPC returned a malformed transfer log.");
      facts.push(fact);
    }
    if ((await input.client.getBlock({ blockNumber: range.to })).hash !== lastBlock.hash) throw new Error("Chain changed during transfer scan.");
    if (cursor?.indexedBlockHash && (await input.client.getBlock({ blockNumber: cursor.indexedToBlock })).hash !== cursor.indexedBlockHash) throw new Error("Transfer checkpoint changed during scan.");
    coveredFrom ??= new Date(Number(firstBlock.timestamp) * 1000);
    coveredTo = new Date(Number(lastBlock.timestamp) * 1000);
    const wallets = [...new Set(facts.flatMap((fact) => [fact.from, fact.to]))];
    const priorBalances = await input.store.balancesFor(input.chainId, tokenAddress, wallets);
    const committed = await input.store.commit({
      chainId: input.chainId,
      tokenAddress,
      transfers: facts,
      startBlock,
      indexedToBlock: range.to,
      fromBlock: range.from,
      indexedBlockHash: lastBlock.hash,
      historyComplete: cursor?.historyComplete ?? (input.historyComplete === true || startBlock === 0n),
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
    cursor = await input.store.getCursor(input.chainId, tokenAddress);
  }
  return {
    mode: TRANSFER_SCAN_MODE,
    chainWrites: 0,
    fullRescan,
    rewound,
    status: "scanned",
    safeHead,
    ranges: plan.ranges,
    inserted,
  };
}
