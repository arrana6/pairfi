/**
 * Durable Uniswap V2 Swap and Sync history.
 * Rows live in HistoricalV2Event. Raw-swap retention and snapshot pruning do not delete them.
 * A committed row is not a derived candle, volume, or metric cursor.
 */
import type { Prisma } from "@/lib/generated/prisma/client";
import { canonicalHash } from "@/lib/indexer/canonical";
import type { CanonicalRecord } from "./canonical-store";
import type { DiscoveryCheckpoint } from "./types";

export const HISTORICAL_V2_VENUE_ID = "uniswap-v2";

export type HistoricalV2Kind = "swap" | "sync";

export type HistoricalV2EventDraft = {
  chainId: number;
  poolAddress: string;
  kind: HistoricalV2Kind;
  blockNumber: bigint;
  blockHash: string;
  parentHash: string;
  txHash: string;
  logIndex: number;
  timestamp: Date;
  sender: string | null;
  recipient: string | null;
  amount0In: string | null;
  amount1In: string | null;
  amount0Out: string | null;
  amount1Out: string | null;
  reserve0: string | null;
  reserve1: string | null;
};

export type HistoricalV2EventRow = HistoricalV2EventDraft & { id: string; venueId: typeof HISTORICAL_V2_VENUE_ID };

type Sql = Prisma.TransactionClient;

export function historicalV2EventId(event: Pick<HistoricalV2EventDraft, "chainId" | "txHash" | "logIndex">): string {
  return `${event.chainId}:${event.txHash.toLowerCase()}:${event.logIndex}`;
}

export const CANONICAL_READ_BATCH = 32;
export const CANONICAL_CONTINUITY_MAX_SPAN = 2_000n;

/**
 * Every block from `from` through `to` must be present and parent-linked.
 * A matching block number with a broken parent hash is not continuity.
 * When `previousHash` is required, the first block must extend that hash.
 */
export function assertHistoricalCanonicalContinuity(input: {
  from: bigint;
  to: bigint;
  headers: readonly CanonicalRecord[];
  previousHash?: string | null;
  requirePrevious?: boolean;
}): { ok: true } | { ok: false; reason: "canonical-gap" | "canonical-hash-mismatch" | "unverified-block-hash" } {
  if (input.to < input.from || input.to - input.from + 1n > CANONICAL_CONTINUITY_MAX_SPAN) {
    return { ok: false, reason: "canonical-gap" };
  }
  if (input.requirePrevious && !input.previousHash) return { ok: false, reason: "canonical-gap" };
  const byNumber = new Map<string, CanonicalRecord>();
  for (const header of input.headers) {
    if (!canonicalHash(header.hash) || !canonicalHash(header.parentHash)) {
      return { ok: false, reason: "unverified-block-hash" };
    }
    const key = header.number.toString();
    const prior = byNumber.get(key);
    if (prior && prior.hash.toLowerCase() !== header.hash.toLowerCase()) {
      return { ok: false, reason: "canonical-hash-mismatch" };
    }
    byNumber.set(key, header);
  }
  let previous = input.previousHash?.toLowerCase() ?? null;
  for (let number = input.from; number <= input.to; number += 1n) {
    const header = byNumber.get(number.toString());
    if (!header) return { ok: false, reason: "canonical-gap" };
    if (previous && header.parentHash.toLowerCase() !== previous) {
      return { ok: false, reason: "canonical-hash-mismatch" };
    }
    previous = header.hash.toLowerCase();
  }
  return { ok: true };
}

/** Reads only the block numbers missing from `seed`, in fixed-size batches. */
export async function completeCanonicalHeaders(input: {
  from: bigint;
  to: bigint;
  seed: readonly CanonicalRecord[];
  readHeader: (number: bigint) => Promise<CanonicalRecord>;
}): Promise<CanonicalRecord[]> {
  if (input.to < input.from || input.to - input.from + 1n > CANONICAL_CONTINUITY_MAX_SPAN) {
    throw new Error("Canonical continuity range is not bounded. The event checkpoint was not moved.");
  }
  const have = new Map(input.seed.map((header) => [header.number.toString(), header]));
  const missing: bigint[] = [];
  for (let number = input.from; number <= input.to; number += 1n) {
    if (!have.has(number.toString())) missing.push(number);
  }
  for (let offset = 0; offset < missing.length; offset += CANONICAL_READ_BATCH) {
    const slice = missing.slice(offset, offset + CANONICAL_READ_BATCH);
    const rows = await Promise.all(slice.map((number) => input.readHeader(number)));
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      if (row.number !== slice[index]) {
        throw new Error(`Canonical read for block ${slice[index]!.toString()} returned block ${row.number.toString()}.`);
      }
      have.set(row.number.toString(), row);
    }
  }
  return [...have.values()].sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
}

/** Assessed headers win. An event hash that disagrees with them is not stored. */
export function canonicalHeadersForEvents(
  verified: readonly CanonicalRecord[],
  events: readonly HistoricalV2EventDraft[],
): { ok: true; headers: CanonicalRecord[] } | { ok: false; reason: "unverified-block-hash" | "canonical-hash-mismatch" } {
  return canonicalHeadersForLinkedEvents(verified, events);
}

export function canonicalHeadersForLinkedEvents(
  verified: readonly CanonicalRecord[],
  events: readonly { blockNumber: bigint; blockHash: string; parentHash: string; timestamp: Date }[],
): { ok: true; headers: CanonicalRecord[] } | { ok: false; reason: "unverified-block-hash" | "canonical-hash-mismatch" } {
  const headers = new Map<string, CanonicalRecord>();
  for (const header of verified) headers.set(header.number.toString(), header);
  for (const event of events) {
    if (!canonicalHash(event.blockHash) || !canonicalHash(event.parentHash)) {
      return { ok: false, reason: "unverified-block-hash" };
    }
    const header: CanonicalRecord = {
      number: event.blockNumber,
      hash: event.blockHash.toLowerCase(),
      parentHash: event.parentHash.toLowerCase(),
      timestamp: event.timestamp,
    };
    const existing = headers.get(event.blockNumber.toString());
    if (!existing) return { ok: false, reason: "unverified-block-hash" };
    if (existing.hash.toLowerCase() !== header.hash) {
      return { ok: false, reason: "canonical-hash-mismatch" };
    }
  }
  return {
    ok: true,
    headers: [...headers.values()].sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0)),
  };
}

export async function assertLiveProjectorAgrees(
  tx: Sql,
  chainId: number,
  headers: readonly CanonicalRecord[],
): Promise<void> {
  const projector = `discovery:${chainId}:uniswap-v2`;
  for (const header of headers) {
    const rows = await tx.$queryRaw<Array<{ hash: string }>>`
      SELECT hash FROM "CanonicalBlock"
      WHERE projector = ${projector} AND "chainId" = ${chainId} AND number = ${header.number}`;
    const stored = rows[0]?.hash?.toLowerCase();
    if (stored && stored !== header.hash.toLowerCase()) {
      throw new Error(
        `Live V2 canonical hash at block ${header.number.toString()} is ${stored}. Replay observed ${header.hash.toLowerCase()}. The event checkpoint was not moved.`,
      );
    }
  }
}

export async function persistHistoricalV2Events(tx: Sql, events: readonly HistoricalV2EventDraft[]): Promise<number> {
  let written = 0;
  for (const event of events) {
    if (event.chainId !== 4663) throw new Error("Historical V2 events are limited to chain 4663.");
    const id = historicalV2EventId(event);
    const pool = event.poolAddress.toLowerCase();
    const blockHash = event.blockHash.toLowerCase();
    const txHash = event.txHash.toLowerCase();
    const existing = await tx.$queryRaw<Array<{ blockHash: string; kind: string; poolAddress: string }>>`
      SELECT "blockHash", kind, "poolAddress" FROM "HistoricalV2Event"
      WHERE "chainId" = ${event.chainId} AND "txHash" = ${txHash} AND "logIndex" = ${event.logIndex}
      FOR UPDATE`;
    const prior = existing[0];
    if (prior) {
      if (prior.blockHash.toLowerCase() !== blockHash || prior.kind !== event.kind || prior.poolAddress !== pool) {
        throw new Error(`Historical V2 event ${id} conflicts with the stored row. The checkpoint was not moved.`);
      }
      continue;
    }
    await tx.$executeRaw`
      INSERT INTO "HistoricalV2Event" (
        id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
        sender, recipient, "amount0In", "amount1In", "amount0Out", "amount1Out", reserve0, reserve1
      ) VALUES (
        ${id}, ${event.chainId}, ${HISTORICAL_V2_VENUE_ID}, ${pool}, ${event.kind}, ${event.blockNumber}, ${blockHash},
        ${txHash}, ${event.logIndex}, ${event.timestamp}, ${event.sender}, ${event.recipient},
        ${event.amount0In}, ${event.amount1In}, ${event.amount0Out}, ${event.amount1Out}, ${event.reserve0}, ${event.reserve1}
      )`;
    written += 1;
  }
  return written;
}

/** Drops fork rows above the ancestor, and rows at the ancestor whose hash is not the surviving hash. */
export async function invalidateHistoricalV2Fork(
  tx: Sql,
  input: { chainId: number; ancestorNumber: bigint; ancestorHash: string },
): Promise<number> {
  if (!canonicalHash(input.ancestorHash)) throw new Error("Historical rewind requires the ancestor block hash.");
  return Number(await tx.$executeRaw`
    DELETE FROM "HistoricalV2Event"
    WHERE "chainId" = ${input.chainId}
      AND "venueId" = ${HISTORICAL_V2_VENUE_ID}
      AND (
        "blockNumber" > ${input.ancestorNumber}
        OR ("blockNumber" = ${input.ancestorNumber} AND "blockHash" <> ${input.ancestorHash.toLowerCase()})
      )`);
}

export async function readHistoricalV2Events(
  tx: Pick<Sql, "$queryRaw">,
  input: { chainId: number; poolAddress?: string; fromBlock: bigint; toBlock: bigint },
): Promise<HistoricalV2EventRow[]> {
  const pool = input.poolAddress?.toLowerCase() ?? null;
  const rows = await tx.$queryRaw<Array<HistoricalV2EventRow & { amount0In: string | null; amount1In: string | null; amount0Out: string | null; amount1Out: string | null; reserve0: string | null; reserve1: string | null }>>`
    SELECT id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", '' AS "parentHash",
      "txHash", "logIndex", timestamp, sender, recipient,
      "amount0In"::text AS "amount0In", "amount1In"::text AS "amount1In",
      "amount0Out"::text AS "amount0Out", "amount1Out"::text AS "amount1Out",
      reserve0::text AS reserve0, reserve1::text AS reserve1
    FROM "HistoricalV2Event"
    WHERE "chainId" = ${input.chainId}
      AND "blockNumber" >= ${input.fromBlock}
      AND "blockNumber" <= ${input.toBlock}
      AND (${pool}::text IS NULL OR "poolAddress" = ${pool})
    ORDER BY "blockNumber", "logIndex"`;
  return rows.map((row) => ({
    ...row,
    chainId: Number(row.chainId),
    blockNumber: BigInt(row.blockNumber),
    logIndex: Number(row.logIndex),
    venueId: HISTORICAL_V2_VENUE_ID,
    parentHash: row.parentHash,
    timestamp: new Date(row.timestamp),
  }));
}

export function eventCursorForRewind(checkpoint: DiscoveryCheckpoint, ancestorNumber: bigint): DiscoveryCheckpoint {
  if (checkpoint.lastBlock <= ancestorNumber && checkpoint.safeBlock <= ancestorNumber) return checkpoint;
  const block = checkpoint.lastBlock < ancestorNumber ? checkpoint.lastBlock : ancestorNumber;
  return { ...checkpoint, lastBlock: block, safeBlock: block };
}
