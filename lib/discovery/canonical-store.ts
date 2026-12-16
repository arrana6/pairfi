import { prisma } from "@/lib/discovery/db";
import { assertDiscoveryFencePresent, guardBoundWriterFence } from "@/lib/discovery/writer-fence";
import type { Prisma } from "@/lib/generated/prisma/client";
import { CANONICAL_REORG_BOUND, assertHeader, discoveryProjector, type CanonicalHeader } from "@/lib/indexer/canonical";

export type CanonicalRecord = CanonicalHeader & { timestamp: Date | null };

type Sql = {
  $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
  $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
};

export function planLegacyCheckpointResync(checkpointBlock: bigint): {
  action: "manual-resync";
  fromBlock: bigint;
  toBlock: bigint;
  writes: false;
  note: string;
} {
  if (checkpointBlock < 0n) throw new Error("Legacy checkpoint block is malformed.");
  const fromBlock = checkpointBlock > CANONICAL_REORG_BOUND ? checkpointBlock - CANONICAL_REORG_BOUND : 0n;
  return {
    action: "manual-resync",
    fromBlock,
    toBlock: checkpointBlock,
    writes: false,
    note: "Do not invent a hash from the checkpoint number. An approved operator reads headers for this inclusive range and writes them in one fenced transaction. This plan does not read RPC and does not write.",
  };
}

export async function persistCanonicalBlocks(
  tx: Sql,
  input: { chainId: number; venueId: string; blocks: CanonicalRecord[] },
): Promise<number> {
  if (input.chainId !== 4663) throw new Error("Canonical blocks are limited to chain 4663.");
  assertDiscoveryFencePresent();
  await guardBoundWriterFence(tx as Prisma.TransactionClient);
  const projector = discoveryProjector(input.chainId, input.venueId);
  let written = 0;
  for (const block of input.blocks) {
    assertHeader(block);
    const hash = block.hash.toLowerCase();
    const parentHash = block.parentHash.toLowerCase();
    const existing = await tx.$queryRaw<Array<{ hash: string }>>`
      SELECT hash FROM "CanonicalBlock"
      WHERE projector = ${projector} AND "chainId" = ${input.chainId} AND number = ${block.number}
      FOR UPDATE`;
    const prior = existing[0];
    if (prior) {
      if (prior.hash.toLowerCase() !== hash) {
        throw new Error(`Canonical block ${block.number.toString()} already has hash ${prior.hash}. Refusing to replace it.`);
      }
      continue;
    }
    await tx.$executeRaw`
      INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash", "blockTimestamp")
      VALUES (${projector}, ${input.chainId}, ${block.number}, ${hash}, ${parentHash}, ${block.timestamp})`;
    written += 1;
  }
  return written;
}

export async function loadCanonicalBlocks(
  db: Pick<Sql, "$queryRaw">,
  chainId: number,
  venueId: string,
): Promise<CanonicalHeader[]> {
  if (chainId !== 4663) throw new Error("Canonical blocks are limited to chain 4663.");
  const projector = discoveryProjector(chainId, venueId);
  const rows = await db.$queryRaw<Array<{ number: bigint; hash: string; parentHash: string }>>`
    SELECT number, hash, "parentHash" AS "parentHash"
    FROM "CanonicalBlock"
    WHERE projector = ${projector} AND "chainId" = ${chainId}
    ORDER BY number ASC`;
  return rows.map((row) => ({
    number: BigInt(row.number),
    hash: row.hash,
    parentHash: row.parentHash,
  }));
}

/** Destructive retention stays off. The storage tick cannot enable it. */
export const CANONICAL_HISTORY_PRUNE_ENABLED: boolean = false;
export const CANONICAL_HISTORY_RETENTION_AUTHORIZATION = "dexomo-canonical-history-retention";

/**
 * Delete canonical rows older than the reorg bound only when a later change
 * sets CANONICAL_HISTORY_PRUNE_ENABLED and the caller passes the authorization.
 * The default returns before any database statement.
 */
export async function pruneExpiredCanonicalBlocks(
  tx: Sql,
  chainId = 4663,
  authorization?: string,
): Promise<number> {
  if (CANONICAL_HISTORY_PRUNE_ENABLED !== true || authorization !== CANONICAL_HISTORY_RETENTION_AUTHORIZATION) {
    return 0;
  }
  const [present] = await tx.$queryRaw<Array<{ rel: string | null }>>`
    SELECT to_regclass('public."CanonicalBlock"')::text AS rel`;
  if (!present?.rel) return 0;
  return Number(await tx.$executeRaw`
    DELETE FROM "CanonicalBlock" AS block
    WHERE block."chainId" = ${chainId}
      AND EXISTS (
        SELECT 1 FROM "DiscoveryIndexerState" AS state
        WHERE state."chainId" = block."chainId"
          AND block.projector = ('discovery:' || state."chainId"::text || ':' || state."venueId")
          AND block.number < state."lastBlock" - ${CANONICAL_REORG_BOUND}
      )`);
}
