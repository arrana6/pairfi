/**
 * Shared JSON-RPC window normalizer.
 *
 * Provider wrappers set the source label. This module does not open a socket
 * and does not write canonical tables.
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
import type { IngestProviderId, NormalizedBlockRecord, NormalizedLog } from "../types";
import { DISCOVERY_INGEST_CHAIN_ID, DiscoveryIngestError, JSON_RPC_INGEST_PROVIDERS } from "../types";

export type JsonRpcBlockFixture = {
  number: bigint | number | string;
  hash: string;
  parentHash: string;
  timestamp: bigint | number | string;
  transactions?: Array<{ hash: string; from: string; to?: string | null }>;
};

export type JsonRpcLogFixture = {
  address: string;
  topics: string[];
  data: string;
  logIndex: number | string;
  transactionHash: string;
  blockNumber: bigint | number | string;
  blockHash: string;
};

export function isJsonRpcIngestProvider(provider: IngestProviderId): boolean {
  return (JSON_RPC_INGEST_PROVIDERS as readonly string[]).includes(provider);
}

export function normalizeJsonRpcWindow(input: {
  source: IngestProviderId;
  chainId?: number;
  blocks: JsonRpcBlockFixture[];
  logs: JsonRpcLogFixture[];
  receiptsPresent: boolean;
  deliveryId: string;
  observedAt: string;
}): NormalizedBlockRecord[] {
  if (!isJsonRpcIngestProvider(input.source)) {
    throw new DiscoveryIngestError("wrong-provider", `${input.source} is not a JSON-RPC ingest provider.`);
  }
  const chainId = requireChainId(input.chainId ?? DISCOVERY_INGEST_CHAIN_ID);
  if (input.blocks.length === 0) {
    throw new DiscoveryIngestError("incomplete-response", "JSON-RPC fixture window is empty.");
  }
  for (let index = 1; index < input.blocks.length; index += 1) {
    const previous = input.blocks[index - 1]!;
    const current = input.blocks[index]!;
    if (parseBlockNumber(current.number) !== parseBlockNumber(previous.number) + 1n) {
      throw new DiscoveryIngestError("incomplete-response", "JSON-RPC fixture window is not contiguous.");
    }
    if (requireHash(current.parentHash, "JSON-RPC parent hash") !== requireHash(previous.hash, "JSON-RPC block hash")) {
      throw new DiscoveryIngestError("incomplete-response", "JSON-RPC fixture window is not parent-linked.");
    }
  }
  const logsByBlock = new Map<string, NormalizedLog[]>();
  for (const block of input.blocks) {
    const number = parseBlockNumber(block.number);
    const hash = requireHash(block.hash, "JSON-RPC block hash");
    logsByBlock.set(`${number}:${hash}`, []);
  }
  for (const log of input.logs) {
    const number = parseBlockNumber(log.blockNumber);
    const hash = requireHash(log.blockHash, "JSON-RPC log block hash");
    const bucket = logsByBlock.get(`${number}:${hash}`);
    if (!bucket) {
      throw new DiscoveryIngestError("incomplete-response", "JSON-RPC log does not belong to a delivered block.");
    }
    bucket.push(normalizeLog(log, { number, hash }));
  }
  return input.blocks.map((block, index) => {
    const number = parseBlockNumber(block.number);
    const hash = requireHash(block.hash, "JSON-RPC block hash");
    return assertNormalizedRecord({
      chainId,
      number,
      hash,
      parentHash: requireHash(block.parentHash, "JSON-RPC parent hash"),
      timestamp: parseTimestamp(block.timestamp),
      logs: sortLogs(logsByBlock.get(`${number}:${hash}`) ?? []),
      transactions: block.transactions?.map(normalizeTransaction),
      receiptsPresent: input.receiptsPresent,
      source: input.source,
      deliveryId: `${input.deliveryId}:${index}`,
      observedAt: input.observedAt,
    });
  });
}
