import { canonicalHash } from "@/lib/indexer/canonical";
import {
  DISCOVERY_INGEST_CHAIN_ID,
  DiscoveryIngestError,
  type IngestProviderId,
  type NormalizedBlockRecord,
  type NormalizedLog,
  type NormalizedTransaction,
} from "./types";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

export function normalizeHex(value: string, label: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed.startsWith("0x")) {
    throw new DiscoveryIngestError("malformed", `${label} is malformed.`);
  }
  return trimmed;
}

export function requireHash(value: string | null | undefined, label: string): string {
  if (!value || !canonicalHash(value)) {
    throw new DiscoveryIngestError("malformed", `${label} is malformed.`);
  }
  return value.toLowerCase();
}

export function requireAddress(value: string | null | undefined, label: string): string {
  if (!value || !ADDRESS.test(value)) {
    throw new DiscoveryIngestError("malformed", `${label} is malformed.`);
  }
  return value.toLowerCase();
}

export function requireTxHash(value: string | null | undefined, label: string): string {
  if (!value || !TX_HASH.test(value)) {
    throw new DiscoveryIngestError("malformed", `${label} is malformed.`);
  }
  return value.toLowerCase();
}

export function requireChainId(chainId: number): number {
  if (chainId !== DISCOVERY_INGEST_CHAIN_ID) {
    throw new DiscoveryIngestError("wrong-chain", `Ingest refuses chain ${chainId}. Expected ${DISCOVERY_INGEST_CHAIN_ID}.`);
  }
  return chainId;
}

export function parseBlockNumber(value: bigint | number | string): bigint {
  if (typeof value === "bigint") {
    if (value < 0n) throw new DiscoveryIngestError("malformed", "Block number is malformed.");
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0) throw new DiscoveryIngestError("malformed", "Block number is malformed.");
    return BigInt(value);
  }
  const raw = value.trim();
  if (/^0x[0-9a-fA-F]+$/.test(raw)) return BigInt(raw);
  if (/^[0-9]+$/.test(raw)) return BigInt(raw);
  throw new DiscoveryIngestError("malformed", "Block number is malformed.");
}

export function parseTimestamp(value: bigint | number | string): bigint {
  return parseBlockNumber(value);
}

export function normalizeLog(
  input: {
    address?: string | null;
    topics?: readonly string[] | null;
    data?: string | null;
    logIndex?: number | string | bigint | null;
    transactionHash?: string | null;
    blockNumber?: bigint | number | string | null;
    blockHash?: string | null;
  },
  fallbackBlock: { number: bigint; hash: string },
): NormalizedLog {
  const blockNumber = input.blockNumber == null ? fallbackBlock.number : parseBlockNumber(input.blockNumber);
  const blockHash = input.blockHash ? requireHash(input.blockHash, "Log block hash") : fallbackBlock.hash;
  if (blockNumber !== fallbackBlock.number || blockHash !== fallbackBlock.hash) {
    throw new DiscoveryIngestError("log-identity", "Log block identity does not match the normalized block.");
  }
  const logIndex = input.logIndex == null ? null : Number(input.logIndex);
  if (logIndex == null || !Number.isInteger(logIndex) || logIndex < 0) {
    throw new DiscoveryIngestError("malformed", "Log index is malformed.");
  }
  return {
    address: requireAddress(input.address, "Log address"),
    topics: (input.topics ?? []).map((topic, index) => requireHash(topic, `Log topic ${index}`)),
    data: input.data && input.data.startsWith("0x") ? input.data.toLowerCase() : "0x",
    logIndex,
    transactionHash: requireTxHash(input.transactionHash, "Log transaction hash"),
    blockNumber,
    blockHash,
  };
}

export function normalizeTransaction(input: {
  hash?: string | null;
  from?: string | null;
  to?: string | null;
}): NormalizedTransaction {
  return {
    hash: requireTxHash(input.hash, "Transaction hash"),
    from: requireAddress(input.from, "Transaction from"),
    to: input.to ? requireAddress(input.to, "Transaction to") : null,
  };
}

export function sortLogs(logs: NormalizedLog[]): NormalizedLog[] {
  return [...logs].sort((left, right) => left.logIndex - right.logIndex);
}

export function assertNormalizedRecord(record: NormalizedBlockRecord): NormalizedBlockRecord {
  requireChainId(record.chainId);
  requireHash(record.hash, "Block hash");
  requireHash(record.parentHash, "Parent hash");
  if (!record.deliveryId.trim()) {
    throw new DiscoveryIngestError("malformed", "deliveryId is required.");
  }
  // Staging may hold a source payload whose receipts are unproven.
  // Checkpoint advancement still requires receiptsPresent or independent verification.
  const seen = new Set<string>();
  for (const log of record.logs) {
    if (log.blockNumber !== record.number || log.blockHash !== record.hash) {
      throw new DiscoveryIngestError("log-identity", "Normalized log identity does not match the block.");
    }
    const id = `${log.transactionHash}:${log.logIndex}`;
    if (seen.has(id)) {
      throw new DiscoveryIngestError("duplicate-log", "Normalized block contains a duplicate log identity.");
    }
    seen.add(id);
  }
  return record;
}

export function logIdentity(log: NormalizedLog): string {
  return `${log.transactionHash}:${log.logIndex}:${log.address}:${log.topics.join(",")}:${log.data}`;
}

export function recordFingerprint(record: NormalizedBlockRecord): string {
  const logs = sortLogs(record.logs).map(logIdentity).join("|");
  return `${record.chainId}:${record.number}:${record.hash}:${record.parentHash}:${record.timestamp}:${record.receiptsPresent}:${logs}`;
}

export function recordContentFingerprint(record: NormalizedBlockRecord): string {
  const logs = sortLogs(record.logs).map(logIdentity).join("|");
  return `${record.chainId}:${record.number}:${record.hash}:${record.parentHash}:${record.timestamp}:${logs}`;
}

export function sourceLabel(source: IngestProviderId): IngestProviderId {
  return source;
}
