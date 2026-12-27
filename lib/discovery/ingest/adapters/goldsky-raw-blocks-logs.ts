/**
 * Goldsky Raw Blocks plus Raw Logs adapter.
 * Raw Logs alone cannot reconstruct empty blocks. _gs_op deletes stay in staging.
 * receiptsPresent requires actual receipt evidence. [] and dummy receipts are not proof.
 */
import {
  assertNormalizedRecord,
  logIdentity,
  normalizeLog,
  parseBlockNumber,
  parseTimestamp,
  requireChainId,
  requireHash,
  requireTxHash,
  sortLogs,
} from "../normalize";
import type { NormalizedBlockRecord, NormalizedLog } from "../types";
import { DISCOVERY_INGEST_CHAIN_ID, DiscoveryIngestError } from "../types";

export type GoldskyRawBlockFixture = {
  number?: bigint | number | string;
  block_number?: bigint | number | string;
  hash?: string;
  block_hash?: string;
  parent_hash?: string;
  parentHash?: string;
  timestamp: bigint | number | string;
  _gs_op?: string;
};

export type GoldskyRawLogFixture = {
  block_number?: bigint | number | string;
  blockNumber?: bigint | number | string;
  block_hash?: string;
  blockHash?: string;
  transaction_hash?: string;
  transactionHash?: string;
  log_index?: number | string;
  logIndex?: number | string;
  address: string;
  data: string;
  topics: string[];
  _gs_op?: string;
};

function isDelete(op: string | undefined): boolean {
  return (op ?? "i").toLowerCase() === "d" || (op ?? "").toLowerCase() === "delete";
}

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

function receiptTxHash(receipt: GoldskyReceiptFixture): string | null {
  const raw = (receipt.transactionHash ?? receipt.transaction_hash ?? "").trim();
  return TX_HASH.test(raw) ? raw.toLowerCase() : null;
}

/**
 * Array presence is not receipt proof. Empty arrays, dummy objects, and
 * receipts that do not cover this block's logs stay unproven.
 * Empty Goldsky blocks cannot be proven by receipts: [] because Raw Logs
 * omit transactions that emitted no logs.
 */
function goldskyReceiptsProveBlock(
  receipts: GoldskyReceiptFixture[] | null | undefined,
  block: { number: bigint; hash: string },
  blockLogs: readonly NormalizedLog[],
): boolean {
  if (!Array.isArray(receipts) || receipts.length === 0) return false;
  if (blockLogs.length === 0) return false;

  const wellFormed: Array<{ tx: string; logs: NormalizedLog[] }> = [];
  for (const receipt of receipts) {
    const tx = receiptTxHash(receipt);
    if (!tx || !Array.isArray(receipt.logs)) return false;
    const logs: NormalizedLog[] = [];
    for (const log of receipt.logs) {
      if (isDelete(log._gs_op)) continue;
      const logNumber = parseBlockNumber(log.block_number ?? log.blockNumber ?? "");
      const logHash = requireHash(log.block_hash ?? log.blockHash ?? "", "Goldsky receipt log block hash");
      if (logNumber !== block.number || logHash !== block.hash) continue;
      logs.push(
        normalizeLog(
          {
            address: log.address,
            topics: log.topics,
            data: log.data,
            logIndex: log.log_index ?? log.logIndex,
            transactionHash: log.transaction_hash ?? log.transactionHash ?? tx,
            blockNumber: logNumber,
            blockHash: logHash,
          },
          block,
        ),
      );
    }
    wellFormed.push({ tx: requireTxHash(tx, "Goldsky receipt transaction hash"), logs });
  }

  const blockTxs = new Set(blockLogs.map((log) => log.transactionHash));
  const relevant = wellFormed.filter(
    (receipt) => blockTxs.has(receipt.tx) || receipt.logs.length > 0,
  );
  if (relevant.length === 0) return false;

  const receiptTxs = new Set(relevant.map((receipt) => receipt.tx));
  for (const log of blockLogs) {
    if (!receiptTxs.has(log.transactionHash)) return false;
  }

  const rawIdentities = new Set(blockLogs.map(logIdentity));
  const receiptIdentities = new Set(relevant.flatMap((receipt) => receipt.logs.map(logIdentity)));
  if (rawIdentities.size !== receiptIdentities.size) return false;
  for (const id of rawIdentities) {
    if (!receiptIdentities.has(id)) return false;
  }
  return true;
}

export type GoldskyReceiptFixture = {
  transactionHash?: string;
  transaction_hash?: string;
  logs?: GoldskyRawLogFixture[];
};

export function normalizeGoldskyRawBlocksAndLogs(input: {
  chainId?: number;
  blocks: GoldskyRawBlockFixture[];
  logs: GoldskyRawLogFixture[];
  receipts?: GoldskyReceiptFixture[] | null;
  deliveryId: string;
  observedAt: string;
}): NormalizedBlockRecord[] {
  const chainId = requireChainId(input.chainId ?? DISCOVERY_INGEST_CHAIN_ID);
  if (!Array.isArray(input.blocks) || input.blocks.length === 0) {
    throw new DiscoveryIngestError(
      "goldsky-blocks-required",
      "Goldsky Raw Logs alone cannot advance empty-block checkpoints. Raw Blocks are required.",
    );
  }
  const liveBlocks = input.blocks.filter((block) => !isDelete(block._gs_op));
  for (let index = 1; index < liveBlocks.length; index += 1) {
    const previous = liveBlocks[index - 1]!;
    const current = liveBlocks[index]!;
    const previousNumber = parseBlockNumber(previous.number ?? previous.block_number ?? "");
    const currentNumber = parseBlockNumber(current.number ?? current.block_number ?? "");
    const previousHash = requireHash(previous.hash ?? previous.block_hash ?? "", "Goldsky block hash");
    const currentParent = requireHash(current.parentHash ?? current.parent_hash ?? "", "Goldsky parent hash");
    if (currentNumber !== previousNumber + 1n || currentParent !== previousHash) {
      throw new DiscoveryIngestError(
        "incomplete-response",
        "Goldsky Raw Blocks window is not contiguous and parent-linked.",
      );
    }
  }
  const deletedLogs = new Set(
    input.logs.filter((log) => isDelete(log._gs_op)).map((log) => {
      const number = parseBlockNumber(log.block_number ?? log.blockNumber ?? 0);
      const hash = requireHash(log.block_hash ?? log.blockHash ?? "", "Goldsky deleted log block hash");
      const tx = (log.transaction_hash ?? log.transactionHash ?? "").toLowerCase();
      const index = Number(log.log_index ?? log.logIndex ?? -1);
      return `${number}:${hash}:${tx}:${index}`;
    }),
  );

  return liveBlocks.map((block, index) => {
    const number = parseBlockNumber(block.number ?? block.block_number ?? "");
    const hash = requireHash(block.hash ?? block.block_hash ?? "", "Goldsky block hash");
    const parentHash = requireHash(block.parentHash ?? block.parent_hash ?? "", "Goldsky parent hash");
    const logs: NormalizedLog[] = [];
    for (const log of input.logs) {
      if (isDelete(log._gs_op)) continue;
      const logNumber = parseBlockNumber(log.block_number ?? log.blockNumber ?? "");
      const logHash = requireHash(log.block_hash ?? log.blockHash ?? "", "Goldsky log block hash");
      if (logNumber !== number || logHash !== hash) continue;
      const normalized = normalizeLog(
        {
          address: log.address,
          topics: log.topics,
          data: log.data,
          logIndex: log.log_index ?? log.logIndex,
          transactionHash: log.transaction_hash ?? log.transactionHash,
          blockNumber: logNumber,
          blockHash: logHash,
        },
        { number, hash },
      );
      const id = `${number}:${hash}:${normalized.transactionHash}:${normalized.logIndex}`;
      if (deletedLogs.has(id)) continue;
      logs.push(normalized);
    }
    const sorted = sortLogs(logs);
    return assertNormalizedRecord({
      chainId,
      number,
      hash,
      parentHash,
      timestamp: parseTimestamp(block.timestamp),
      logs: sorted,
      receiptsPresent: goldskyReceiptsProveBlock(input.receipts, { number, hash }, sorted),
      source: "goldsky-raw-blocks-logs",
      deliveryId: `${input.deliveryId}:${index}`,
      observedAt: input.observedAt,
    });
  });
}
