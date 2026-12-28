/**
 * Offline Uniswap V2 Mint/Burn application.
 *
 * PairCreated is accepted only from the known factory. Mint and Burn apply
 * only to pairs already created by that factory. This module does not write
 * HistoricalV2Event, LiquiditySnapshot, or any other canonical table.
 */
import type { Address, Hex } from "viem";
import { canonicalHash } from "@/lib/indexer/canonical";
import { ROBINHOOD_V2_VENUE } from "./constants";
import type { DiscoveryEngine } from "./engine";
import {
  decodeV2Burn,
  decodeV2Mint,
  decodeV2PairCreated,
  decodeV2Swap,
  decodeV2Sync,
} from "./events";
import { historicalEventId } from "./historical-events";
import type { NormalizedBlockRecord, NormalizedLog } from "./ingest/types";
import { projectNormalizedLog } from "./ingest/project";

export type V2IndexedLog = {
  address: Address;
  data: Hex;
  topics: readonly Hex[];
  blockNumber: bigint;
  blockHash: string;
  parentHash: string;
  logIndex: number;
  transactionHash: Hex;
  timestamp: Date;
};

export type HistoricalV2LiquidityKind = "mint" | "burn";

export type HistoricalV2LiquidityDraft = {
  chainId: number;
  poolAddress: string;
  kind: HistoricalV2LiquidityKind;
  blockNumber: bigint;
  blockHash: string;
  parentHash: string;
  txHash: string;
  logIndex: number;
  timestamp: Date;
  sender: string;
  recipient: string | null;
  amount0: string;
  amount1: string;
};

export type V2ApplyResult = {
  applied: number;
  duplicates: number;
  unknownPair: number;
  malformed: number;
  ignoredFactory: number;
};

function decoderLog(log: { data: Hex; topics: readonly Hex[] }) {
  return { data: log.data, topics: log.topics };
}

export function v2PairCreatedFromKnownFactory(address: string): boolean {
  return address.toLowerCase() === ROBINHOOD_V2_VENUE.factory.toLowerCase();
}

export function verifiedV2PairSet(pairs: readonly string[]): Set<string> {
  return new Set(pairs.map((pair) => pair.toLowerCase()));
}

export function acceptV2Mint(
  log: { address: string; data: Hex; topics: readonly Hex[] },
  verifiedPairs: ReadonlySet<string>,
): ReturnType<typeof decodeV2Mint> {
  if (!verifiedPairs.has(log.address.toLowerCase())) return null;
  return decodeV2Mint(decoderLog(log));
}

export function acceptV2Burn(
  log: { address: string; data: Hex; topics: readonly Hex[] },
  verifiedPairs: ReadonlySet<string>,
): ReturnType<typeof decodeV2Burn> {
  if (!verifiedPairs.has(log.address.toLowerCase())) return null;
  return decodeV2Burn(decoderLog(log));
}

export class MemoryV2LiquidityStore {
  private readonly rows = new Map<string, HistoricalV2LiquidityDraft>();

  write(event: HistoricalV2LiquidityDraft): "inserted" | "duplicate" | "conflict" {
    const id = historicalEventId(event.chainId, event.txHash, event.logIndex);
    const existing = this.rows.get(id);
    if (!existing) {
      this.rows.set(id, event);
      return "inserted";
    }
    if (
      existing.blockHash.toLowerCase() !== event.blockHash.toLowerCase() ||
      existing.kind !== event.kind ||
      existing.poolAddress.toLowerCase() !== event.poolAddress.toLowerCase() ||
      existing.amount0 !== event.amount0 ||
      existing.amount1 !== event.amount1
    ) {
      return "conflict";
    }
    return "duplicate";
  }

  list(): HistoricalV2LiquidityDraft[] {
    return [...this.rows.values()].sort((left, right) => {
      if (left.blockNumber !== right.blockNumber) return left.blockNumber < right.blockNumber ? -1 : 1;
      return left.logIndex - right.logIndex;
    });
  }

  size(): number {
    return this.rows.size;
  }

  /** Drops fork rows above the ancestor, and rows at the ancestor whose hash is not the surviving hash. */
  invalidateFork(input: { chainId: number; ancestorNumber: bigint; ancestorHash: string }): number {
    if (!canonicalHash(input.ancestorHash)) {
      throw new Error("V2 Mint/Burn rewind requires the ancestor block hash.");
    }
    const ancestorHash = input.ancestorHash.toLowerCase();
    let removed = 0;
    for (const [id, row] of this.rows) {
      if (row.chainId !== input.chainId) continue;
      if (row.blockNumber > input.ancestorNumber || (row.blockNumber === input.ancestorNumber && row.blockHash.toLowerCase() !== ancestorHash)) {
        this.rows.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}

export function liquidityDraftFromLog(input: {
  chainId: number;
  log: V2IndexedLog;
  parentHash: string;
  verifiedPairs: ReadonlySet<string>;
}): HistoricalV2LiquidityDraft | null {
  const mint = acceptV2Mint(input.log, input.verifiedPairs);
  if (mint) {
    return {
      chainId: input.chainId,
      poolAddress: input.log.address.toLowerCase(),
      kind: "mint",
      blockNumber: input.log.blockNumber,
      blockHash: input.log.blockHash.toLowerCase(),
      parentHash: input.parentHash.toLowerCase(),
      txHash: input.log.transactionHash.toLowerCase(),
      logIndex: input.log.logIndex,
      timestamp: input.log.timestamp,
      sender: mint.sender.toLowerCase(),
      recipient: null,
      amount0: mint.amount0.toString(),
      amount1: mint.amount1.toString(),
    };
  }
  const burn = acceptV2Burn(input.log, input.verifiedPairs);
  if (!burn) return null;
  return {
    chainId: input.chainId,
    poolAddress: input.log.address.toLowerCase(),
    kind: "burn",
    blockNumber: input.log.blockNumber,
    blockHash: input.log.blockHash.toLowerCase(),
    parentHash: input.parentHash.toLowerCase(),
    txHash: input.log.transactionHash.toLowerCase(),
    logIndex: input.log.logIndex,
    timestamp: input.log.timestamp,
    sender: burn.sender.toLowerCase(),
    recipient: burn.to.toLowerCase(),
    amount0: burn.amount0.toString(),
    amount1: burn.amount1.toString(),
  };
}

/**
 * Applies already-fetched V2 logs in canonical order. It does not read RPC
 * and does not persist Mint or Burn.
 */
export async function applyV2Logs(
  engine: DiscoveryEngine,
  chainId: number,
  logs: readonly V2IndexedLog[],
  store: MemoryV2LiquidityStore,
): Promise<V2ApplyResult> {
  const ordered = [...logs].sort((a, b) =>
    a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
  );
  const seen = new Set<string>();
  const result: V2ApplyResult = { applied: 0, duplicates: 0, unknownPair: 0, malformed: 0, ignoredFactory: 0 };
  for (const log of ordered) {
    const id = `${log.transactionHash.toLowerCase()}:${log.logIndex}`;
    if (seen.has(id)) {
      result.duplicates += 1;
      continue;
    }
    seen.add(id);
    const ctx = {
      timestamp: log.timestamp,
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      blockNumber: log.blockNumber,
    };
    const created = decodeV2PairCreated(log);
    if (created) {
      if (!v2PairCreatedFromKnownFactory(log.address)) {
        result.ignoredFactory += 1;
        continue;
      }
      await engine.ingestV2PairCreated(chainId, created, ctx);
      result.applied += 1;
      continue;
    }
    const verified = verifiedPairsFromEngine(engine, chainId);
    const swap = decodeV2Swap(log);
    if (swap) {
      if (!verified.has(log.address.toLowerCase())) {
        result.unknownPair += 1;
        continue;
      }
      engine.ingestV2Swap(chainId, log.address, swap, ctx);
      result.applied += 1;
      continue;
    }
    const sync = decodeV2Sync(log);
    if (sync) {
      if (!verified.has(log.address.toLowerCase())) {
        result.unknownPair += 1;
        continue;
      }
      engine.ingestV2Sync(chainId, log.address, sync, ctx);
      result.applied += 1;
      continue;
    }
    const mint = decodeV2Mint(log);
    const burn = mint ? null : decodeV2Burn(log);
    if (!mint && !burn) {
      result.malformed += 1;
      continue;
    }
    if (!verified.has(log.address.toLowerCase())) {
      result.unknownPair += 1;
      continue;
    }
    if (mint) engine.ingestV2Mint(chainId, log.address, mint);
    if (burn) engine.ingestV2Burn(chainId, log.address, burn);
    const draft = liquidityDraftFromLog({
      chainId,
      log,
      parentHash: log.parentHash,
      verifiedPairs: verified,
    });
    if (!draft) {
      result.malformed += 1;
      continue;
    }
    const written = store.write(draft);
    if (written === "duplicate") {
      result.duplicates += 1;
      continue;
    }
    if (written === "conflict") {
      throw new Error(`V2 liquidity event ${id} conflicts with the stored row.`);
    }
    result.applied += 1;
  }
  return result;
}

export function verifiedPairsFromEngine(engine: DiscoveryEngine, chainId: number): Set<string> {
  const pairs = new Set<string>();
  for (const market of engine.store.listMarkets()) {
    if (market.chainId === chainId && market.venueId === "uniswap-v2") {
      pairs.add(market.poolId.toLowerCase());
    }
  }
  return pairs;
}

export function v2LogsFromNormalizedRecord(
  record: NormalizedBlockRecord,
  timestamp: Date,
): V2IndexedLog[] {
  return record.logs.map((log) => normalizedToV2Log(log, timestamp, record.parentHash));
}

function normalizedToV2Log(log: NormalizedLog, timestamp: Date, parentHash: string): V2IndexedLog {
  return {
    address: log.address as Address,
    data: log.data as Hex,
    topics: log.topics as Hex[],
    blockNumber: log.blockNumber,
    blockHash: log.blockHash,
    parentHash,
    logIndex: log.logIndex,
    transactionHash: log.transactionHash as Hex,
    timestamp,
  };
}

/** Decode staged logs. Mint and Burn stay unverified until the pair is known. */
export function projectStagedV2Liquidity(
  records: readonly NormalizedBlockRecord[],
  verifiedPairs: ReadonlySet<string>,
): HistoricalV2LiquidityDraft[] {
  const out: HistoricalV2LiquidityDraft[] = [];
  for (const record of records) {
    const timestamp = new Date(Number(record.timestamp) * 1000);
    for (const log of record.logs) {
      const projected = projectNormalizedLog(log);
      if (!projected.v2Mint && !projected.v2Burn) continue;
      const draft = liquidityDraftFromLog({
        chainId: record.chainId,
        log: normalizedToV2Log(log, timestamp, record.parentHash),
        parentHash: record.parentHash,
        verifiedPairs,
      });
      if (draft) out.push(draft);
    }
  }
  return out;
}
