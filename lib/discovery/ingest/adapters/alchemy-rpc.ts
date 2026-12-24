/**
 * Alchemy RPC polling adapter. Normalizes fixture or injected RPC payloads.
 * Does not open a socket and does not write canonical tables.
 */
import { assertNormalizedRecord, normalizeLog, normalizeTransaction, parseBlockNumber, parseTimestamp, requireChainId, requireHash, sortLogs } from "../normalize";
import type { NormalizedBlockRecord, NormalizedLog } from "../types";
import { DISCOVERY_INGEST_CHAIN_ID } from "../types";

export type AlchemyRpcBlockFixture = {
  number: bigint | number | string;
  hash: string;
  parentHash: string;
  timestamp: bigint | number | string;
  transactions?: Array<{ hash: string; from: string; to?: string | null }>;
};

export type AlchemyRpcLogFixture = {
  address: string;
  topics: string[];
  data: string;
  logIndex: number | string;
  transactionHash: string;
  blockNumber: bigint | number | string;
  blockHash: string;
};

export function normalizeAlchemyRpcWindow(input: {
  chainId?: number;
  blocks: AlchemyRpcBlockFixture[];
  logs: AlchemyRpcLogFixture[];
  receiptsPresent: boolean;
  deliveryId: string;
  observedAt: string;
}): NormalizedBlockRecord[] {
  const chainId = requireChainId(input.chainId ?? DISCOVERY_INGEST_CHAIN_ID);
  const logsByBlock = new Map<string, NormalizedLog[]>();
  for (const block of input.blocks) {
    const number = parseBlockNumber(block.number);
    const hash = requireHash(block.hash, "Alchemy block hash");
    logsByBlock.set(`${number}:${hash}`, []);
  }
  for (const log of input.logs) {
    const number = parseBlockNumber(log.blockNumber);
    const hash = requireHash(log.blockHash, "Alchemy log block hash");
    const bucket = logsByBlock.get(`${number}:${hash}`);
    if (!bucket) {
      throw new Error("Alchemy log does not belong to a delivered block.");
    }
    bucket.push(normalizeLog(log, { number, hash }));
  }
  return input.blocks.map((block, index) => {
    const number = parseBlockNumber(block.number);
    const hash = requireHash(block.hash, "Alchemy block hash");
    return assertNormalizedRecord({
      chainId,
      number,
      hash,
      parentHash: requireHash(block.parentHash, "Alchemy parent hash"),
      timestamp: parseTimestamp(block.timestamp),
      logs: sortLogs(logsByBlock.get(`${number}:${hash}`) ?? []),
      transactions: block.transactions?.map(normalizeTransaction),
      receiptsPresent: input.receiptsPresent,
      source: "alchemy-rpc",
      deliveryId: `${input.deliveryId}:${index}`,
      observedAt: input.observedAt,
    });
  });
}
