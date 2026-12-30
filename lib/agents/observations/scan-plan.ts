import { planTransferRanges } from "@/lib/intel/transfers/logs";

export const TRANSFER_SCAN_MAX_BATCH = 2_000n;
export const TRANSFER_SCAN_MODE = "read-only" as const;

export type ScanCursor = {
  chainId: number;
  tokenAddress: string;
  startBlock: bigint;
  indexedToBlock: bigint;
  coveredFrom: Date | null;
  coveredTo: Date | null;
  completeness: "complete" | "partial";
  indexedBlockHash?: string | null;
  /** Legacy claim only. Transfer indexing does not walk a header chain. A claim must match or the scan restarts. */
  indexedParentHash?: string | null;
  historyComplete?: boolean;
};

/** Absent means the cursor does not claim a parent. A claim without a matching observation rescans from origin. */
export function cursorParentClaim(cursor: { indexedParentHash?: string | null }, observedParent: string | null): "absent" | "verified" | "rescan" {
  if (!cursor.indexedParentHash) return "absent";
  if (!observedParent || observedParent.toLowerCase() !== cursor.indexedParentHash.toLowerCase()) return "rescan";
  return "verified";
}

export type TransferScanPlan =
  | { status: "caught_up"; safeHead: bigint; fullRescan: false }
  | { status: "scan"; safeHead: bigint; fromBlock: bigint; toBlock: bigint; ranges: Array<{ from: bigint; to: bigint }>; fullRescan: false };

export function confirmedHead(head: bigint, confirmations: bigint): bigint {
  const depth = confirmations > 0n ? confirmations : 1n;
  return head > depth ? head - depth : 0n;
}

/** Moves the cursor back to the confirmed head without restarting at genesis. */
export function rewoundCursor(cursor: ScanCursor, safeHead: bigint): ScanCursor {
  const floor = cursor.startBlock > 0n ? cursor.startBlock - 1n : -1n;
  const indexedToBlock = safeHead < floor ? floor : safeHead;
  return { ...cursor, indexedToBlock, indexedBlockHash: null, indexedParentHash: null, historyComplete: cursor.startBlock === 0n && cursor.historyComplete === true, coveredTo: null, completeness: "partial" };
}

export function planTransferScan(input: {
  cursor: ScanCursor | null;
  tokenStartBlock: bigint;
  head: bigint;
  confirmations: bigint;
  batchSize: bigint;
}): TransferScanPlan {
  const safeHead = confirmedHead(input.head, input.confirmations);
  const start = input.cursor?.startBlock ?? input.tokenStartBlock;
  const fromBlock = input.cursor ? input.cursor.indexedToBlock + 1n : start;
  if (fromBlock > safeHead) return { status: "caught_up", safeHead, fullRescan: false };
  const batch = input.batchSize > 0n && input.batchSize <= TRANSFER_SCAN_MAX_BATCH ? input.batchSize : TRANSFER_SCAN_MAX_BATCH;
  return {
    status: "scan",
    safeHead,
    fromBlock,
    toBlock: safeHead,
    ranges: planTransferRanges(fromBlock, safeHead, batch),
    fullRescan: false,
  };
}
