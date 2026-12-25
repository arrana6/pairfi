/**
 * Graph Substreams fixture adapter.
 *
 * Normalizes offline filtered-block fixtures only. Does not install
 * Substreams tooling, authenticate a CLI, open a stream, or activate a sink.
 * Receipts stay unproven unless the fixture includes covering receipt evidence
 * whose full log identity matches the block logs.
 */
import {
  assertNormalizedRecord,
  logIdentity,
  normalizeLog,
  normalizeTransaction,
  parseBlockNumber,
  parseTimestamp,
  requireChainId,
  requireHash,
  requireTxHash,
  sortLogs,
} from "../normalize";
import type { IngestProviderId, NormalizedBlockRecord, NormalizedLog } from "../types";
import { DISCOVERY_INGEST_CHAIN_ID, DiscoveryIngestError, SUBSTREAMS_INGEST_PROVIDERS } from "../types";

export type GraphSubstreamsLogFixture = {
  address: string;
  topics: string[];
  data: string;
  logIndex?: number | string;
  transactionHash: string;
  blockNumber?: bigint | number | string;
  blockHash?: string;
};

export type GraphSubstreamsBlockFixture = {
  number: bigint | number | string;
  hash: string;
  parentHash: string;
  timestamp: bigint | number | string;
  transactions?: Array<{ hash: string; from: string; to?: string | null }>;
  logs: GraphSubstreamsLogFixture[];
  receipts?: Array<{
    transactionHash: string;
    logs?: GraphSubstreamsLogFixture[];
  }>;
};

export function refuseUnauthorizedSubstreamsActivation(action: string): never {
  throw new DiscoveryIngestError(
    "substreams-unauthorized",
    `Substreams ${action} is unauthorized. Offline fixtures only. No stream, sink, or hosted store may start.`,
  );
}

function receiptsProveBlock(
  receipts: GraphSubstreamsBlockFixture["receipts"],
  block: { number: bigint; hash: string },
  blockLogs: readonly NormalizedLog[],
): boolean {
  if (!Array.isArray(receipts) || receipts.length === 0) return false;
  if (blockLogs.length === 0) return false;
  const receiptLogs: NormalizedLog[] = [];
  const receiptTxs = new Set<string>();
  for (const receipt of receipts) {
    if (!receipt.transactionHash || !Array.isArray(receipt.logs)) return false;
    const tx = requireTxHash(receipt.transactionHash, "Substreams receipt transaction hash");
    receiptTxs.add(tx);
    for (const log of receipt.logs) {
      if (log.blockNumber == null || !log.blockHash) return false;
      const logNumber = parseBlockNumber(log.blockNumber);
      const logHash = requireHash(log.blockHash, "Substreams receipt log block hash");
      if (logNumber !== block.number || logHash !== block.hash) return false;
      receiptLogs.push(
        normalizeLog(
          {
            ...log,
            transactionHash: log.transactionHash ?? tx,
            blockNumber: logNumber,
            blockHash: logHash,
          },
          block,
        ),
      );
    }
  }
  for (const log of blockLogs) {
    if (!receiptTxs.has(log.transactionHash)) return false;
  }
  const blockIdentities = new Set(blockLogs.map(logIdentity));
  const receiptIdentities = new Set(receiptLogs.map(logIdentity));
  if (blockIdentities.size !== receiptIdentities.size) return false;
  for (const id of blockIdentities) {
    if (!receiptIdentities.has(id)) return false;
  }
  return true;
}

export function normalizeSubstreamsWindow(input: {
  source?: IngestProviderId;
  chainId?: number;
  blocks: GraphSubstreamsBlockFixture[];
  deliveryId: string;
  observedAt: string;
  liveStream?: boolean;
}): NormalizedBlockRecord[] {
  const source = input.source ?? "graph-substreams";
  if (!(SUBSTREAMS_INGEST_PROVIDERS as readonly string[]).includes(source)) {
    throw new DiscoveryIngestError("wrong-provider", `${source} is not a Substreams ingest provider.`);
  }
  if (input.liveStream) {
    refuseUnauthorizedSubstreamsActivation("live stream");
  }
  const chainId = requireChainId(input.chainId ?? DISCOVERY_INGEST_CHAIN_ID);
  if (input.blocks.length === 0) {
    throw new DiscoveryIngestError("incomplete-response", "Substreams fixture window is empty.");
  }
  const records = input.blocks.map((block, index) => {
    if (block.number == null || !block.hash || !block.parentHash || block.timestamp == null || !Array.isArray(block.logs)) {
      throw new DiscoveryIngestError("incomplete-response", "Substreams fixture is missing required block fields.");
    }
    const number = parseBlockNumber(block.number);
    const hash = requireHash(block.hash, "Substreams block hash");
    const parentHash = requireHash(block.parentHash, "Substreams parent hash");
    const logs = sortLogs(
      block.logs.map((log) =>
        normalizeLog(
          {
            ...log,
            blockNumber: log.blockNumber ?? number,
            blockHash: log.blockHash ?? hash,
          },
          { number, hash },
        ),
      ),
    );
    const record: NormalizedBlockRecord = {
      chainId,
      number,
      hash,
      parentHash,
      timestamp: parseTimestamp(block.timestamp),
      logs,
      transactions: block.transactions?.map((tx) => normalizeTransaction(tx)),
      receiptsPresent: receiptsProveBlock(block.receipts, { number, hash }, logs),
      source,
      deliveryId: `${input.deliveryId}:${index}`,
      observedAt: input.observedAt,
    };
    return assertNormalizedRecord(record);
  });
  for (let i = 1; i < records.length; i += 1) {
    if (records[i]!.number !== records[i - 1]!.number + 1n || records[i]!.parentHash !== records[i - 1]!.hash) {
      throw new DiscoveryIngestError("incomplete-response", "Substreams fixture window is not contiguous and parent-linked.");
    }
  }
  return records;
}

export function normalizeGraphSubstreamsWindow(input: {
  chainId?: number;
  blocks: GraphSubstreamsBlockFixture[];
  deliveryId: string;
  observedAt: string;
  liveStream?: boolean;
}): NormalizedBlockRecord[] {
  return normalizeSubstreamsWindow({ ...input, source: "graph-substreams" });
}
