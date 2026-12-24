/**
 * Self-hosted node stub/profile.
 * Normalizes standard JSON-RPC block plus receipts fixtures.
 * No node is provisioned and no socket is opened.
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

export type SelfHostedBlockFixture = {
  number: bigint | number | string;
  hash: string;
  parentHash: string;
  timestamp: bigint | number | string;
  transactions?: Array<{ hash: string; from: string; to?: string | null }>;
};

export type SelfHostedReceiptFixture = {
  transactionHash: string;
  logs: Array<{
    address: string;
    topics: string[];
    data: string;
    logIndex: number | string;
    transactionHash: string;
    blockNumber: bigint | number | string;
    blockHash: string;
  }>;
};

export function normalizeSelfHostedNodeBlock(input: {
  chainId?: number;
  block: SelfHostedBlockFixture;
  receipts: SelfHostedReceiptFixture[] | null;
  deliveryId: string;
  observedAt: string;
}): NormalizedBlockRecord {
  const chainId = requireChainId(input.chainId ?? DISCOVERY_INGEST_CHAIN_ID);
  if (input.receipts == null) {
    throw new DiscoveryIngestError(
      "incomplete-receipts",
      "Self-hosted node ingest requires receipts or an equivalent full log set.",
    );
  }
  const number = parseBlockNumber(input.block.number);
  const hash = requireHash(input.block.hash, "Self-hosted block hash");
  const logs = sortLogs(
    input.receipts.flatMap((receipt) =>
      receipt.logs.map((log) => normalizeLog(log, { number, hash })),
    ),
  );
  return assertNormalizedRecord({
    chainId,
    number,
    hash,
    parentHash: requireHash(input.block.parentHash, "Self-hosted parent hash"),
    timestamp: parseTimestamp(input.block.timestamp),
    logs,
    transactions: input.block.transactions?.map(normalizeTransaction),
    receiptsPresent: true,
    source: "self-hosted-node",
    deliveryId: input.deliveryId,
    observedAt: input.observedAt,
  });
}
