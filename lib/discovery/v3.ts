/**
 * Offline Uniswap V3 PoolCreated/Swap/Mint/Burn application.
 *
 * PoolCreated is accepted only from the documented factory. Swap, Mint, and
 * Burn apply only to pools already created by that factory. This module does
 * not start the live poller and does not invent a V3 start block.
 */
import type { Address, Hex } from "viem";
import { canonicalHash } from "@/lib/indexer/canonical";
import { ROBINHOOD_V3_FACTORY_DOCUMENTED } from "./constants";
import type { DiscoveryEngine } from "./engine";
import { decodeV3Burn, decodeV3Mint, decodeV3PoolCreated, decodeV3Swap } from "./events";
import { historicalEventId } from "./historical-events";
import type { NormalizedBlockRecord, NormalizedLog } from "./ingest/types";
import { projectNormalizedLog } from "./ingest/project";
import { forgetOrphanedEvidence } from "./canonical-rewind";
import type { MemoryDiscoveryStore } from "./engine";

export type V3IndexedLog = {
  address: Address;
  data: Hex;
  topics: readonly Hex[];
  blockNumber: bigint;
  blockHash?: string;
  parentHash?: string;
  logIndex: number;
  transactionHash: Hex;
  timestamp: Date;
};

export type HistoricalV3LiquidityKind = "mint" | "burn";

export type HistoricalV3LiquidityDraft = {
  chainId: number;
  poolAddress: string;
  kind: HistoricalV3LiquidityKind;
  blockNumber: bigint;
  blockHash: string;
  parentHash: string;
  txHash: string;
  logIndex: number;
  timestamp: Date;
  owner: string;
  tickLower: number;
  tickUpper: number;
  amount: string;
  amount0: string;
  amount1: string;
};

export type V3ApplyResult = {
  applied: number;
  duplicates: number;
  unknownPool: number;
  malformed: number;
  ignoredFactory: number;
};

function decoderLog(log: { data: Hex; topics: readonly Hex[] }) {
  return { data: log.data, topics: log.topics };
}

export function v3PoolCreatedFromKnownFactory(address: string): boolean {
  return address.toLowerCase() === ROBINHOOD_V3_FACTORY_DOCUMENTED.toLowerCase();
}

export function verifiedV3PoolSet(pools: readonly string[]): Set<string> {
  return new Set(pools.map((pool) => pool.toLowerCase()));
}

export function verifiedV3PoolsFromEngine(engine: DiscoveryEngine, chainId: number): Set<string> {
  const pools = new Set<string>();
  for (const market of engine.store.listMarkets()) {
    if (market.chainId === chainId && market.venueId === "uniswap-v3") {
      pools.add(market.poolId.toLowerCase());
    }
  }
  return pools;
}

export function acceptV3Mint(
  log: { address: string; data: Hex; topics: readonly Hex[] },
  verifiedPools: ReadonlySet<string>,
): ReturnType<typeof decodeV3Mint> {
  if (!verifiedPools.has(log.address.toLowerCase())) return null;
  return decodeV3Mint(decoderLog(log));
}

export function acceptV3Burn(
  log: { address: string; data: Hex; topics: readonly Hex[] },
  verifiedPools: ReadonlySet<string>,
): ReturnType<typeof decodeV3Burn> {
  if (!verifiedPools.has(log.address.toLowerCase())) return null;
  return decodeV3Burn(decoderLog(log));
}

export class MemoryV3LiquidityStore {
  private readonly rows = new Map<string, HistoricalV3LiquidityDraft>();

  write(event: HistoricalV3LiquidityDraft): "inserted" | "duplicate" | "conflict" {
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
      existing.amount !== event.amount ||
      existing.amount0 !== event.amount0 ||
      existing.amount1 !== event.amount1
    ) {
      return "conflict";
    }
    return "duplicate";
  }

  list(): HistoricalV3LiquidityDraft[] {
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
      throw new Error("V3 Mint/Burn rewind requires the ancestor block hash.");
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

export function v3LiquidityDraftFromLog(input: {
  chainId: number;
  log: V3IndexedLog;
  parentHash: string;
  verifiedPools: ReadonlySet<string>;
}): HistoricalV3LiquidityDraft | null {
  if (!input.log.blockHash) return null;
  const mint = acceptV3Mint(input.log, input.verifiedPools);
  const decoded = mint ?? acceptV3Burn(input.log, input.verifiedPools);
  if (!decoded) return null;
  return {
    chainId: input.chainId,
    poolAddress: input.log.address.toLowerCase(),
    kind: mint ? "mint" : "burn",
    blockNumber: input.log.blockNumber,
    blockHash: input.log.blockHash.toLowerCase(),
    parentHash: input.parentHash.toLowerCase(),
    txHash: input.log.transactionHash.toLowerCase(),
    logIndex: input.log.logIndex,
    timestamp: input.log.timestamp,
    owner: decoded.owner.toLowerCase(),
    tickLower: decoded.tickLower,
    tickUpper: decoded.tickUpper,
    amount: decoded.amount.toString(),
    amount0: decoded.amount0.toString(),
    amount1: decoded.amount1.toString(),
  };
}

/**
 * Applies already-fetched V3 logs in canonical order. It does not read RPC.
 * Durable Mint/Burn history needs a later schema; drafts stay in the memory store.
 */
export async function applyV3Logs(
  engine: DiscoveryEngine,
  chainId: number,
  logs: readonly V3IndexedLog[],
  store?: MemoryV3LiquidityStore,
): Promise<V3ApplyResult> {
  const ordered = [...logs].sort((a, b) =>
    a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
  );
  const seen = new Set<string>();
  const result: V3ApplyResult = { applied: 0, duplicates: 0, unknownPool: 0, malformed: 0, ignoredFactory: 0 };
  const before = engine.stats.swapsDuplicate;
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
    const created = decodeV3PoolCreated(log);
    if (created) {
      if (!v3PoolCreatedFromKnownFactory(log.address)) {
        result.ignoredFactory += 1;
        continue;
      }
      await engine.ingestV3PoolCreated(chainId, created, ctx);
      result.applied += 1;
      continue;
    }
    const verified = verifiedV3PoolsFromEngine(engine, chainId);
    const swap = decodeV3Swap(log);
    if (swap) {
      if (!verified.has(log.address.toLowerCase())) {
        result.unknownPool += 1;
        continue;
      }
      const row = engine.ingestV3Swap(chainId, log.address, swap, ctx);
      if (row) result.applied += 1;
      continue;
    }
    const mint = decodeV3Mint(log);
    const burn = mint ? null : decodeV3Burn(log);
    if (!mint && !burn) {
      result.malformed += 1;
      continue;
    }
    if (!verified.has(log.address.toLowerCase())) {
      result.unknownPool += 1;
      continue;
    }
    if (mint) engine.ingestV3Liquidity(chainId, log.address, "mint", mint, ctx);
    if (burn) engine.ingestV3Liquidity(chainId, log.address, "burn", burn, ctx);
    if (store && log.blockHash && log.parentHash) {
      const draft = v3LiquidityDraftFromLog({
        chainId,
        log,
        parentHash: log.parentHash,
        verifiedPools: verified,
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
        throw new Error(`V3 liquidity event ${id} conflicts with the stored row.`);
      }
    }
    result.applied += 1;
  }
  result.duplicates += engine.stats.swapsDuplicate - before;
  return result;
}

export function v3LogsFromNormalizedRecord(
  record: NormalizedBlockRecord,
  timestamp: Date,
): V3IndexedLog[] {
  return record.logs.map((log) => normalizedToV3Log(log, timestamp, record.parentHash));
}

function normalizedToV3Log(log: NormalizedLog, timestamp: Date, parentHash: string): V3IndexedLog {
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

/** Decode staged logs. Mint and Burn stay unverified until the pool is known. */
export function projectStagedV3Liquidity(
  records: readonly NormalizedBlockRecord[],
  verifiedPools: ReadonlySet<string>,
): HistoricalV3LiquidityDraft[] {
  const out: HistoricalV3LiquidityDraft[] = [];
  for (const record of records) {
    const timestamp = new Date(Number(record.timestamp) * 1000);
    for (const log of record.logs) {
      const projected = projectNormalizedLog(log);
      if (!projected.v3Mint && !projected.v3Burn) continue;
      const draft = v3LiquidityDraftFromLog({
        chainId: record.chainId,
        log: normalizedToV3Log(log, timestamp, record.parentHash),
        parentHash: record.parentHash,
        verifiedPools,
      });
      if (draft) out.push(draft);
    }
  }
  return out;
}

/** Drops V3 swaps, snapshots, candles, and Mint/Burn drafts above the ancestor. */
export function rewindOfflineV3Writer(
  store: MemoryDiscoveryStore,
  liquidity: MemoryV3LiquidityStore,
  input: { chainId: number; ancestorNumber: bigint; ancestorHash: string; orphanNotBefore: Date },
): { liquidity: number } {
  forgetOrphanedEvidence(store, {
    chainId: input.chainId,
    venueId: "uniswap-v3",
    ancestor: input.ancestorNumber,
    orphanNotBefore: input.orphanNotBefore,
  });
  return {
    liquidity: liquidity.invalidateFork({
      chainId: input.chainId,
      ancestorNumber: input.ancestorNumber,
      ancestorHash: input.ancestorHash,
    }),
  };
}

/** Applies a verified staged window to the in-memory V3 writer store. */
export async function applyStagedV3Window(
  engine: DiscoveryEngine,
  records: readonly NormalizedBlockRecord[],
  store: MemoryV3LiquidityStore,
): Promise<V3ApplyResult> {
  const totals: V3ApplyResult = { applied: 0, duplicates: 0, unknownPool: 0, malformed: 0, ignoredFactory: 0 };
  for (const record of records) {
    const timestamp = new Date(Number(record.timestamp) * 1000);
    const applied = await applyV3Logs(engine, record.chainId, v3LogsFromNormalizedRecord(record, timestamp), store);
    totals.applied += applied.applied;
    totals.duplicates += applied.duplicates;
    totals.unknownPool += applied.unknownPool;
    totals.malformed += applied.malformed;
    totals.ignoredFactory += applied.ignoredFactory;
  }
  return totals;
}
