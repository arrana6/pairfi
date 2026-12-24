/**
 * QuickNode Block with Receipts adapter.
 * Empty blocks are first-class. Streams metadata is not canonical.
 */
import {
  assertNormalizedRecord,
  normalizeLog,
  normalizeTransaction,
  parseBlockNumber,
  parseTimestamp,
  requireChainId,
  requireHash,
  sortLogs,
} from "../normalize";
import type { NormalizedBlockRecord } from "../types";
import { DISCOVERY_INGEST_CHAIN_ID, DiscoveryIngestError } from "../types";

export type QuickNodeReceiptLogFixture = {
  address: string;
  topics: string[];
  data: string;
  logIndex?: number | string;
  log_index?: number | string;
  transactionHash?: string;
  transaction_hash?: string;
  blockNumber?: bigint | number | string;
  blockHash?: string;
};

export type QuickNodeBlockReceiptsFixture = {
  chainId?: number;
  block: {
    number: bigint | number | string;
    hash: string;
    parentHash?: string;
    parent_hash?: string;
    timestamp: bigint | number | string;
    transactions?: Array<{ hash: string; from: string; to?: string | null }>;
  };
  receipts: Array<{
    transactionHash?: string;
    transaction_hash?: string;
    logs: QuickNodeReceiptLogFixture[];
  }>;
  deliveryId: string;
  observedAt: string;
};

export function normalizeQuickNodeBlockWithReceipts(input: QuickNodeBlockReceiptsFixture): NormalizedBlockRecord {
  const chainId = requireChainId(input.chainId ?? DISCOVERY_INGEST_CHAIN_ID);
  if (!Array.isArray(input.receipts)) {
    throw new DiscoveryIngestError("incomplete-receipts", "QuickNode Block with Receipts requires a receipts array, including empty.");
  }
  const number = parseBlockNumber(input.block.number);
  const hash = requireHash(input.block.hash, "QuickNode block hash");
  const parentHash = requireHash(input.block.parentHash ?? input.block.parent_hash ?? "", "QuickNode parent hash");
  const logs = sortLogs(
    input.receipts.flatMap((receipt) =>
      receipt.logs.map((log, index) =>
        normalizeLog(
          {
            address: log.address,
            topics: log.topics,
            data: log.data,
            logIndex: log.logIndex ?? log.log_index ?? index,
            transactionHash: log.transactionHash ?? log.transaction_hash ?? receipt.transactionHash ?? receipt.transaction_hash,
            blockNumber: log.blockNumber ?? number,
            blockHash: log.blockHash ?? hash,
          },
          { number, hash },
        ),
      ),
    ),
  );
  return assertNormalizedRecord({
    chainId,
    number,
    hash,
    parentHash,
    timestamp: parseTimestamp(input.block.timestamp),
    logs,
    transactions: input.block.transactions?.map(normalizeTransaction),
    receiptsPresent: true,
    source: "quicknode-block-receipts",
    deliveryId: input.deliveryId,
    observedAt: input.observedAt,
  });
}
