/**
 * Goldsky Raw Blocks plus Raw Logs adapter.
 * Raw Logs alone cannot reconstruct empty blocks. _gs_op deletes stay in staging.
 */
import {
  assertNormalizedRecord,
  normalizeLog,
  parseBlockNumber,
  parseTimestamp,
  requireChainId,
  requireHash,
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
  const deletedLogs = new Set(
    input.logs.filter((log) => isDelete(log._gs_op)).map((log) => {
      const number = parseBlockNumber(log.block_number ?? log.blockNumber ?? 0);
      const hash = requireHash(log.block_hash ?? log.blockHash ?? "", "Goldsky deleted log block hash");
      const tx = (log.transaction_hash ?? log.transactionHash ?? "").toLowerCase();
      const index = Number(log.log_index ?? log.logIndex ?? -1);
      return `${number}:${hash}:${tx}:${index}`;
    }),
  );

  const receiptsPresent = Array.isArray(input.receipts);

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
    return assertNormalizedRecord({
      chainId,
      number,
      hash,
      parentHash,
      timestamp: parseTimestamp(block.timestamp),
      logs: sortLogs(logs),
      receiptsPresent,
      source: "goldsky-raw-blocks-logs",
      deliveryId: `${input.deliveryId}:${index}`,
      observedAt: input.observedAt,
    });
  });
}
