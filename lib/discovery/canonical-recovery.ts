import { prisma } from "@/lib/discovery/db";
import { checkpointId } from "@/lib/discovery/identity";
import {
  CANONICAL_REORG_BOUND,
  assertHeader,
  discoveryProjector,
  headersLinked,
  type CanonicalHeader,
} from "@/lib/indexer/canonical";
import { loadCanonicalBlocks, persistCanonicalBlocks, type CanonicalRecord } from "./canonical-store";
import {
  WriterFenceRequired,
  assertDiscoveryFencePresent,
  currentWriterFence,
  guardWriterFence,
} from "./writer-fence";

/** Explicit operator authorization. The indexer never supplies this value. */
export const LEGACY_CANONICAL_RESYNC_AUTHORIZATION = "dexomo-legacy-canonical-resync";

export class CanonicalRecoveryRefused extends Error {
  readonly reason: "unauthorized" | "insufficient-history" | "hash-mismatch" | "checkpoint-mismatch";
  constructor(reason: CanonicalRecoveryRefused["reason"], detail: string) {
    super(detail);
    this.name = "CanonicalRecoveryRefused";
    this.reason = reason;
  }
}

export type LegacyCheckpointReport = {
  chainId: number;
  venueId: string;
  projector: string;
  checkpointBlock: bigint;
  storedTip: bigint | null;
  checkpointHash: string | null;
  fromBlock: bigint;
  toBlock: bigint;
  missingNumbers: bigint[];
  ready: boolean;
  writes: false;
};

export type LegacyRecoveryPlan = {
  action: "manual-resync" | "none";
  writes: false;
  authorization: "required" | "not-required";
  fromBlock: bigint;
  toBlock: bigint;
  missingNumbers: bigint[];
  note: string;
};

export function requiredCanonicalRange(checkpointBlock: bigint): { fromBlock: bigint; toBlock: bigint } {
  if (checkpointBlock < 0n) throw new Error("Legacy checkpoint block is malformed.");
  const fromBlock = checkpointBlock > CANONICAL_REORG_BOUND ? checkpointBlock - CANONICAL_REORG_BOUND : 0n;
  return { fromBlock, toBlock: checkpointBlock };
}

/** Read-only. A missing hash is reported. No hash is created from the block number. */
export function inspectLegacyCheckpoint(input: {
  chainId: number;
  venueId: string;
  checkpointBlock: bigint;
  stored: CanonicalHeader[];
}): LegacyCheckpointReport {
  if (input.chainId !== 4663) throw new Error("Canonical blocks are limited to chain 4663.");
  const { fromBlock, toBlock } = requiredCanonicalRange(input.checkpointBlock);
  const byNumber = new Map(input.stored.map((header) => [header.number.toString(), header]));
  const missingNumbers: bigint[] = [];
  for (let number = fromBlock; number <= toBlock; number += 1n) {
    const row = byNumber.get(number.toString());
    if (!row || !row.hash) missingNumbers.push(number);
  }
  const storedTip = input.stored.length
    ? input.stored.reduce((tip, header) => (header.number > tip ? header.number : tip), input.stored[0]!.number)
    : null;
  const checkpointHash = byNumber.get(input.checkpointBlock.toString())?.hash ?? null;
  return {
    chainId: input.chainId,
    venueId: input.venueId,
    projector: discoveryProjector(input.chainId, input.venueId),
    checkpointBlock: input.checkpointBlock,
    storedTip,
    checkpointHash,
    fromBlock,
    toBlock,
    missingNumbers,
    ready: missingNumbers.length === 0 && checkpointHash != null && storedTip === input.checkpointBlock,
    writes: false,
  };
}

/** Planning never writes and never authorizes a resync. */
export function planLegacyCheckpointRecovery(report: LegacyCheckpointReport): LegacyRecoveryPlan {
  if (report.writes !== false) {
    throw new CanonicalRecoveryRefused("unauthorized", "Legacy recovery planning must not write.");
  }
  if (report.ready) {
    return {
      action: "none",
      writes: false,
      authorization: "not-required",
      fromBlock: report.fromBlock,
      toBlock: report.toBlock,
      missingNumbers: [],
      note: "The checkpoint already has canonical hashes for the full recovery window. No resync is required.",
    };
  }
  const sample = report.missingNumbers.slice(0, 8).map((number) => number.toString()).join(", ");
  return {
    action: "manual-resync",
    writes: false,
    authorization: "required",
    fromBlock: report.fromBlock,
    toBlock: report.toBlock,
    missingNumbers: report.missingNumbers,
    note: `Checkpoint ${report.checkpointBlock.toString()} on ${report.projector} is missing ${report.missingNumbers.length} canonical hashes from ${report.fromBlock.toString()} through ${report.toBlock.toString()} (${sample}). Do not invent a hash from the block number. An operator must read those headers and pass them to commitVerifiedCanonicalResync with explicit authorization. This plan does not write and does not move the checkpoint.`,
  };
}

/**
 * Accept only a caller-supplied linked header range. This function does not
 * derive a hash from a block number and does not fill gaps.
 */
export function verifyCanonicalReconstruction(input: {
  chainId: number;
  venueId: string;
  checkpointBlock: bigint;
  stored: CanonicalHeader[];
  proposed: CanonicalHeader[];
}): CanonicalHeader[] {
  const report = inspectLegacyCheckpoint(input);
  const { fromBlock, toBlock } = report;
  const merged = new Map<string, CanonicalHeader>();
  for (const header of input.stored) {
    if (header.number < fromBlock || header.number > toBlock) continue;
    assertHeader(header);
    merged.set(header.number.toString(), {
      number: header.number,
      hash: header.hash.toLowerCase(),
      parentHash: header.parentHash.toLowerCase(),
    });
  }
  for (const header of input.proposed) {
    assertHeader(header);
    if (header.number < fromBlock || header.number > toBlock) {
      throw new CanonicalRecoveryRefused(
        "insufficient-history",
        `Proposed block ${header.number.toString()} is outside the recovery window ${fromBlock.toString()}..${toBlock.toString()}.`,
      );
    }
    const next = { number: header.number, hash: header.hash.toLowerCase(), parentHash: header.parentHash.toLowerCase() };
    const prior = merged.get(header.number.toString());
    if (prior && (prior.hash !== next.hash || prior.parentHash !== next.parentHash)) {
      throw new CanonicalRecoveryRefused(
        "hash-mismatch",
        `Proposed hash at block ${header.number.toString()} does not match the stored canonical hash. Refusing to replace it.`,
      );
    }
    if (!prior) merged.set(header.number.toString(), next);
  }
  const rows: CanonicalHeader[] = [];
  for (let number = fromBlock; number <= toBlock; number += 1n) {
    const row = merged.get(number.toString());
    if (!row) {
      throw new CanonicalRecoveryRefused(
        "insufficient-history",
        `Canonical recovery is missing block ${number.toString()} in ${fromBlock.toString()}..${toBlock.toString()}. The checkpoint was not moved.`,
      );
    }
    rows.push(row);
  }
  if (!headersLinked(rows) || rows[rows.length - 1]?.number !== input.checkpointBlock) {
    throw new CanonicalRecoveryRefused(
      "hash-mismatch",
      "Proposed canonical headers are not a linked chain ending at the checkpoint. Refusing recovery.",
    );
  }
  return rows;
}

/**
 * Writes verified hashes for an existing checkpoint. It does not move the
 * checkpoint, reset markets, or start indexing. Authorization is explicit.
 */
export async function commitVerifiedCanonicalResync(input: {
  authorization: string;
  chainId: number;
  venueId: string;
  checkpointBlock: bigint;
  proposed: CanonicalRecord[];
}): Promise<{ written: number; checkpointBlock: bigint }> {
  if (input.authorization !== LEGACY_CANONICAL_RESYNC_AUTHORIZATION) {
    throw new CanonicalRecoveryRefused(
      "unauthorized",
      "Canonical resync requires explicit operational authorization. The checkpoint was not moved.",
    );
  }
  assertDiscoveryFencePresent();
  const fence = currentWriterFence();
  if (!fence) throw new WriterFenceRequired("Canonical resync requires the discovery writer fence.");
  return prisma.$transaction(async (tx) => {
    await guardWriterFence(tx, fence);
    const stored = await loadCanonicalBlocks(tx, input.chainId, input.venueId);
    const verified = verifyCanonicalReconstruction({ ...input, stored });
    const id = checkpointId(input.chainId, input.venueId);
    const [checkpoint] = await tx.$queryRaw<Array<{ lastBlock: bigint }>>`
      SELECT "lastBlock" FROM "DiscoveryIndexerState" WHERE id = ${id} FOR UPDATE`;
    if (!checkpoint || BigInt(checkpoint.lastBlock) !== input.checkpointBlock) {
      throw new CanonicalRecoveryRefused(
        "checkpoint-mismatch",
        "Canonical resync refuses to change the checkpoint block. The stored checkpoint does not match the authorized block.",
      );
    }
    const timestamps = new Map(input.proposed.map((header) => [header.number.toString(), header.timestamp ?? null]));
    const written = await persistCanonicalBlocks(tx, {
      chainId: input.chainId,
      venueId: input.venueId,
      blocks: verified.map((header) => ({ ...header, timestamp: timestamps.get(header.number.toString()) ?? null })),
    });
    const [after] = await tx.$queryRaw<Array<{ lastBlock: bigint }>>`
      SELECT "lastBlock" FROM "DiscoveryIndexerState" WHERE id = ${id}`;
    if (!after || BigInt(after.lastBlock) !== input.checkpointBlock) {
      throw new CanonicalRecoveryRefused(
        "checkpoint-mismatch",
        "Canonical resync would have moved the checkpoint. The transaction was aborted.",
      );
    }
    await guardWriterFence(tx, fence);
    return { written, checkpointBlock: input.checkpointBlock };
  }, { timeout: 30_000, maxWait: 5_000 });
}
