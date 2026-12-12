/**
 * Contract-creation adapter for Robinhood Chain 4663.
 *
 * This is not a second indexer. The fenced discovery writer is the only
 * caller that may commit, and CONTRACT_DISCOVERY_INDEXER_ENABLED stays false
 * so process startup does not scan blocks.
 *
 * A transaction input or an unverified factory call is not a deployment.
 * Addresses come only from a successful receipt, a successful create/create2
 * trace, or a verified factory event that already carries the address.
 * Missing traces are not exhaustive coverage.
 */
import { CANONICAL_REORG_BOUND } from "@/lib/indexer/canonical";
import { classifyContractEvidence, type ContractClass } from "@/lib/discovery/ca-chain-lookup";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";

export const CONTRACT_DISCOVERY_INDEXER_ENABLED = false;

/** Receipt and trace methods the poller may call. Empty while the flag is false. */
export function contractPollerReads(): readonly string[] {
  return CONTRACT_DISCOVERY_INDEXER_ENABLED ? ["eth_getBlockReceipts", "trace_block"] : [];
}

export function skipContractScanWhileDisabled(): void {
  if (contractPollerReads().length > 0) {
    throw new Error("Contract discovery indexing is not authorized.");
  }
}

export const CONTRACT_DETECTION_LIMITS = {
  topLevel: "successful receipt with to = null and contractAddress set by the receipt",
  internalCreate: "successful trace whose type is create and whose result address is present",
  internalCreate2: "successful trace whose type is create2 and whose result address is present",
  factoryEvent: "verified factory event that already includes the created address, on a successful transaction",
  notDetected: "calldata, unverified factory calls, missing traces, reverted receipts, and addresses that were not supplied",
  exhaustive: "only a contiguous range where every block returned both receipts and traces",
} as const;

export type DetectionSource = "top_level_receipt" | "trace_create" | "trace_create2" | "factory_event";

export type CreationReceipt = {
  txHash: string;
  txIndex: number;
  status: "success" | "reverted";
  to: string | null;
  contractAddress: string | null;
  /** Ignored. Input is not proof of creation. */
  input?: string | null;
};

export type CreationTrace = {
  txHash: string;
  kind: "create" | "create2" | "call";
  success: boolean;
  address: string | null;
};

export type FactoryCreationEvent = {
  txHash: string;
  logIndex: number;
  contractAddress: string;
  verified: boolean;
};

export type ContractBlockObservation = {
  chainId: number;
  number: bigint;
  hash: string;
  parentHash: string;
  receipts: readonly CreationReceipt[] | null;
  traces: readonly CreationTrace[] | null;
  factoryEvents?: readonly FactoryCreationEvent[];
};

export type ContractMetadataEvidence = {
  code: string | null;
  decimals?: string | null;
  symbol?: string | null;
  name?: string | null;
};

export type DiscoveredContractRow = {
  chainId: 4663;
  normalizedAddress: string;
  creationTxHash: string;
  creationBlock: bigint;
  creationBlockHash: string;
  creationTxIndex: number;
  detectionSource: DetectionSource;
  classification: ContractClass;
  metadataStatus: "not_read" | "token_interface" | "nonstandard" | "not_a_token_interface";
  verificationState: "unverified";
  canonicalStatus: "canonical" | "reorged";
  legitimacyProven: false;
  tradable: false;
};

export type ContractHeader = {
  number: bigint;
  hash: string;
  parentHash: string;
  receiptsSeen: boolean;
  tracesSeen: boolean;
};

export type ContractCoverageCursor = {
  chainId: 4663;
  tipBlock: bigint | null;
  tipHash: string | null;
  lastReceiptBlock: bigint | null;
  exhaustiveBlock: bigint | null;
  traceSupport: "unsupported" | "partial" | "available";
  completeness: "none" | "top_level_only" | "incomplete" | "exhaustive";
};

export type ContractDiscoveryState = {
  contracts: DiscoveredContractRow[];
  headers: ContractHeader[];
  cursor: ContractCoverageCursor;
};

const SOURCE_RANK: Record<DetectionSource, number> = {
  top_level_receipt: 0,
  trace_create: 1,
  trace_create2: 2,
  factory_event: 3,
};

export function emptyContractDiscoveryState(): ContractDiscoveryState {
  return {
    contracts: [],
    headers: [],
    cursor: {
      chainId: 4663,
      tipBlock: null,
      tipHash: null,
      lastReceiptBlock: null,
      exhaustiveBlock: null,
      traceSupport: "unsupported",
      completeness: "none",
    },
  };
}

export function applyContractBlocks(
  state: ContractDiscoveryState,
  blocks: readonly ContractBlockObservation[],
  metadata: ReadonlyMap<string, ContractMetadataEvidence> = new Map(),
): void {
  for (const block of blocks) applyOne(state, block, metadata);
}

export function rewindContractBlocks(
  state: ContractDiscoveryState,
  ancestor: { number: bigint; hash: string },
  replacement: readonly ContractBlockObservation[],
  metadata: ReadonlyMap<string, ContractMetadataEvidence> = new Map(),
): void {
  const tip = state.cursor.tipBlock;
  if (tip == null) throw new Error("Contract discovery has no canonical tip to rewind.");
  const header = state.headers.find((row) => row.number === ancestor.number && row.hash === ancestor.hash.toLowerCase());
  if (!header) throw new Error("Contract reorg ancestor is not in the canonical journal.");
  if (tip < ancestor.number || tip - ancestor.number > CANONICAL_REORG_BOUND) {
    throw new Error("Contract reorg is outside the shallow canonical bound.");
  }
  state.contracts = state.contracts.map((row) =>
    row.creationBlock > ancestor.number ? { ...row, canonicalStatus: "reorged" } : row,
  );
  state.headers = state.headers.filter((row) => row.number <= ancestor.number);
  refreshCursor(state);
  applyContractBlocks(state, replacement, metadata);
}

function applyOne(
  state: ContractDiscoveryState,
  block: ContractBlockObservation,
  metadata: ReadonlyMap<string, ContractMetadataEvidence>,
): void {
  if (block.chainId !== 4663) throw new Error("Contract discovery refuses a chain other than 4663.");
  const hash = hashOf(block.hash);
  const parentHash = hashOf(block.parentHash);
  if (block.number < 0n) throw new Error("Contract discovery refuses a negative block.");
  const existing = state.headers.find((row) => row.number === block.number);
  if (existing?.hash === hash) return;
  if (existing) throw new Error("Contract block hash disagrees with the canonical journal.");
  const tip = state.cursor.tipBlock;
  if (tip == null) {
    // The first observed block starts the cursor. Its parent is stored, not invented.
  } else if (block.number !== tip + 1n || parentHash !== state.cursor.tipHash) {
    throw new Error("Contract block is not the next canonical child.");
  }
  const drafts = creationsFrom(block, hash);
  for (const draft of drafts) {
    const key = draft.normalizedAddress;
    const prior = state.contracts.find((row) => row.normalizedAddress === key && row.canonicalStatus === "canonical");
    if (prior) continue;
    const evidence = metadata.get(key);
    const classified = evidence ? classifyContractEvidence(evidence) : classifyContractEvidence({ code: null });
    const row: DiscoveredContractRow = {
      ...draft,
      classification: classified.classification,
      metadataStatus: classified.metadataStatus,
      verificationState: "unverified",
      canonicalStatus: "canonical",
      legitimacyProven: false,
      tradable: false,
    };
    const reorged = state.contracts.findIndex((item) => item.normalizedAddress === key);
    if (reorged >= 0) state.contracts[reorged] = row;
    else state.contracts.push(row);
  }
  state.headers.push({
    number: block.number,
    hash,
    parentHash,
    receiptsSeen: block.receipts != null,
    tracesSeen: block.traces != null,
  });
  refreshCursor(state);
}

function creationsFrom(block: ContractBlockObservation, hash: string): DiscoveredContractRow[] {
  const found = new Map<string, DiscoveredContractRow>();
  const receipts = block.receipts ?? [];
  const receiptByTx = new Map(receipts.map((receipt) => [receipt.txHash.toLowerCase(), receipt]));
  const add = (row: DiscoveredContractRow) => {
    const prior = found.get(row.normalizedAddress);
    if (!prior || SOURCE_RANK[row.detectionSource] < SOURCE_RANK[prior.detectionSource]) found.set(row.normalizedAddress, row);
  };
  if (block.receipts) {
    for (const receipt of [...block.receipts].sort((a, b) => a.txIndex - b.txIndex)) {
      if (receipt.status !== "success" || receipt.to != null) continue;
      const address = normalizeDiscoveryAddress(receipt.contractAddress);
      const txHash = hashOf(receipt.txHash);
      if (!address) continue;
      add(shell(address, txHash, receipt.txIndex, block, hash, "top_level_receipt"));
    }
  }
  if (block.traces) {
    for (const trace of block.traces) {
      if (!trace.success || (trace.kind !== "create" && trace.kind !== "create2")) continue;
      const receipt = receiptByTx.get(trace.txHash.toLowerCase());
      if (block.receipts && (!receipt || receipt.status !== "success")) continue;
      const address = normalizeDiscoveryAddress(trace.address);
      if (!address) continue;
      const txHash = hashOf(trace.txHash);
      const txIndex = receipt?.txIndex ?? 0;
      add(shell(address, txHash, txIndex, block, hash, trace.kind === "create" ? "trace_create" : "trace_create2"));
    }
  }
  for (const event of block.factoryEvents ?? []) {
    if (!event.verified) continue;
    const receipt = receiptByTx.get(event.txHash.toLowerCase());
    if (!receipt || receipt.status !== "success") continue;
    const address = normalizeDiscoveryAddress(event.contractAddress);
    if (!address) continue;
    add(shell(address, hashOf(event.txHash), receipt.txIndex, block, hash, "factory_event"));
  }
  return [...found.values()];
}

function shell(
  address: string,
  txHash: string,
  txIndex: number,
  block: ContractBlockObservation,
  hash: string,
  source: DetectionSource,
): DiscoveredContractRow {
  return {
    chainId: 4663,
    normalizedAddress: address,
    creationTxHash: txHash,
    creationBlock: block.number,
    creationBlockHash: hash,
    creationTxIndex: txIndex,
    detectionSource: source,
    classification: "unknown",
    metadataStatus: "not_read",
    verificationState: "unverified",
    canonicalStatus: "canonical",
    legitimacyProven: false,
    tradable: false,
  };
}

function refreshCursor(state: ContractDiscoveryState): void {
  const headers = [...state.headers].sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
  const tip = headers.at(-1) ?? null;
  let lastReceipt: bigint | null = null;
  let exhaustive: bigint | null = null;
  let receiptRun = true;
  let exhaustiveRun = true;
  for (const header of headers) {
    const contiguous = lastReceipt == null ? header === headers[0] : header.number === lastReceipt + 1n;
    if (receiptRun && header.receiptsSeen && (lastReceipt == null || contiguous)) lastReceipt = header.number;
    else receiptRun = false;
    const traceContiguous = exhaustive == null ? header === headers[0] : header.number === exhaustive + 1n;
    if (exhaustiveRun && header.receiptsSeen && header.tracesSeen && (exhaustive == null || traceContiguous)) exhaustive = header.number;
    else exhaustiveRun = false;
  }
  const traced = headers.filter((header) => header.tracesSeen).length;
  const traceSupport = traced === 0 ? "unsupported" : traced === headers.length ? "available" : "partial";
  const tipNumber = tip?.number ?? null;
  let completeness: ContractCoverageCursor["completeness"] = "none";
  if (headers.length === 0) completeness = "none";
  else if (exhaustive != null && exhaustive === tipNumber && lastReceipt === tipNumber && traceSupport === "available") completeness = "exhaustive";
  else if (traceSupport === "unsupported" && lastReceipt === tipNumber) completeness = "top_level_only";
  else completeness = "incomplete";
  state.cursor = {
    chainId: 4663,
    tipBlock: tip?.number ?? null,
    tipHash: tip?.hash ?? null,
    lastReceiptBlock: lastReceipt,
    exhaustiveBlock: exhaustive,
    traceSupport,
    completeness,
  };
}

function hashOf(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(trimmed)) throw new Error("Contract discovery requires a 32-byte hash.");
  return trimmed;
}
