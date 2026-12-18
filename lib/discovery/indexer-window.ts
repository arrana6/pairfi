/**
 * One Discovery window: venue checkpoint plus an optional contract scan.
 * The indexer calls this. The production scan flag stays false, so the
 * provider is not contacted and no contract rows are written.
 * The disposable proof calls the same function with an injected provider.
 */
import { nextCheckpoint } from "@/lib/discovery/live";
import type { DiscoveryCheckpoint } from "@/lib/discovery/types";
import {
  collectIndexerContractWindow,
  type ContractRuntimeHeader,
  type ContractRuntimeProvider,
  type ContractWindowScan,
} from "@/lib/discovery/contract-runtime";
import { applyAndSave, rewindAndSave } from "@/lib/discovery/contract-pg";
import type { Sql } from "@/lib/discovery/contract-pg";
import { WriterFenceStale } from "@/lib/discovery/writer-fence";
import { WRITER_LOCK_CLASS_ID, WRITER_LOCK_OBJECT_ID, WriterLockLost } from "@/lib/discovery/writer-lock";
import { discoveryProjector } from "@/lib/indexer/canonical";
import type { ContractBlockObservation, ContractMetadataEvidence } from "@/lib/discovery/contract-creation";

export type ContractCommitOwner = "uniswap-v2" | "uniswap-v4" | "contract-only";

/** One owner writes contracts. An empty venue log count does not refuse the write. */
export function selectContractCommit(input: {
  venueId: ContractCommitOwner;
  owner: ContractCommitOwner;
  scan: ContractWindowScan;
}): { contractBlocks: ContractBlockObservation[]; contractMetadata: Map<string, ContractMetadataEvidence> } | null {
  if (!input.scan.enabled || input.scan.blocks.length === 0) return null;
  if (input.venueId !== input.owner) return null;
  return { contractBlocks: input.scan.blocks, contractMetadata: input.scan.metadata };
}

export async function executeIndexerWindow(input: {
  chainId: number;
  venueId: "uniswap-v2" | "uniswap-v4";
  from: bigint;
  to: bigint;
  startBlock: bigint;
  headers: readonly ContractRuntimeHeader[];
  logCount: number;
  scanEnabled?: boolean;
  provider?: ContractRuntimeProvider;
  now?: () => number;
  /** First block the contract scan may read. Independent of the venue checkpoint. */
  contractResumeFrom?: bigint;
}): Promise<{ checkpoint: DiscoveryCheckpoint; scan: ContractWindowScan; logCount: number }> {
  if (input.chainId !== 4663) throw new Error("Discovery window refuses a chain other than 4663.");
  if (input.to < input.from) throw new Error("Discovery window is empty.");
  const resume = input.contractResumeFrom ?? input.from;
  const scan = await collectIndexerContractWindow({
    enabled: input.scanEnabled,
    chainId: input.chainId,
    headers: input.headers.filter((header) => header.number >= resume && header.number <= input.to),
    provider: input.provider,
    now: input.now,
  });
  return {
    logCount: input.logCount,
    scan,
    checkpoint: nextCheckpoint({
      chainId: input.chainId,
      venueId: input.venueId,
      startBlock: input.startBlock,
      toBlock: input.to,
    }),
  };
}

export async function commitIndexerWindow(sql: Sql, input: {
  lockHeld: boolean;
  epoch: bigint;
  checkpoints: readonly DiscoveryCheckpoint[];
  headers: readonly ContractRuntimeHeader[];
  scan: ContractWindowScan;
  markets?: readonly { id: string; venueId: string; poolId: string }[];
  swaps?: readonly { id: string; marketId: string; blockNumber: bigint }[];
  snapshots?: readonly { id: string; marketId: string; blockNumber: bigint; source: string; liquidityUsd: string | null }[];
  failBeforeCommit?: boolean;
}): Promise<void> {
  if (!input.lockHeld) throw new WriterLockLost("Discovery writer lock was lost before commit.");
  await assertSessionOwnsWriterLock(sql);
  await sql.query("BEGIN");
  try {
    await holdIndexerCommitLock(sql);
    await assertFenceEpoch(sql, input.epoch);
    if (input.scan.enabled && input.scan.blocks.length > 0) {
      await applyAndSave(sql, input.epoch, input.scan.blocks, input.scan.metadata);
    }
    for (const checkpoint of input.checkpoints) {
      await sql.query(
        `INSERT INTO "DiscoveryIndexerState" (id, "chainId", "venueId", "lastBlock", "safeBlock", "startBlock")
         VALUES ($1, $2, $3, $4::bigint, $5::bigint, $6::bigint)
         ON CONFLICT (id) DO UPDATE SET "lastBlock" = EXCLUDED."lastBlock", "safeBlock" = EXCLUDED."safeBlock", "startBlock" = EXCLUDED."startBlock"`,
        [checkpoint.id, checkpoint.chainId, checkpoint.venueId, checkpoint.lastBlock.toString(), checkpoint.safeBlock.toString(), checkpoint.startBlock.toString()],
      );
      const projector = discoveryProjector(checkpoint.chainId, checkpoint.venueId);
      for (const header of input.headers) {
        if (header.number > checkpoint.lastBlock) continue;
        await sql.query(
          `INSERT INTO "CanonicalBlock" ("projector", "chainId", "number", "hash", "parentHash")
           VALUES ($1, 4663, $2::bigint, $3, $4)
           ON CONFLICT ("projector", "chainId", "number") DO UPDATE SET "hash" = EXCLUDED."hash", "parentHash" = EXCLUDED."parentHash"`,
          [projector, header.number.toString(), header.hash.toLowerCase(), header.parentHash.toLowerCase()],
        );
      }
    }
    for (const market of input.markets ?? []) {
      await sql.query(
        `INSERT INTO "DiscoveredMarket" (id, "chainId", "venueId", "poolId") VALUES ($1, 4663, $2, $3)
         ON CONFLICT (id) DO NOTHING`,
        [market.id, market.venueId, market.poolId],
      );
    }
    for (const swap of input.swaps ?? []) {
      await sql.query(
        `INSERT INTO "DiscoveredSwap" (id, "marketId", "blockNumber") VALUES ($1, $2, $3::bigint)
         ON CONFLICT (id) DO NOTHING`,
        [swap.id, swap.marketId, swap.blockNumber.toString()],
      );
    }
    for (const snapshot of input.snapshots ?? []) {
      await sql.query(
        `INSERT INTO "LiquiditySnapshot" (id, "marketId", "blockNumber", source, "liquidityUsd")
         VALUES ($1, $2, $3::bigint, $4, $5::numeric)
         ON CONFLICT (id) DO NOTHING`,
        [snapshot.id, snapshot.marketId, snapshot.blockNumber.toString(), snapshot.source, snapshot.liquidityUsd],
      );
    }
    if (input.failBeforeCommit) throw new Error("required write failed");
    await assertSessionOwnsWriterLock(sql);
    await assertFenceEpoch(sql, input.epoch);
    await sql.query("COMMIT");
  } catch (error) {
    await sql.query("ROLLBACK");
    throw error;
  }
}

export async function rewindIndexerWindow(sql: Sql, input: {
  lockHeld: boolean;
  epoch: bigint;
  ancestor: { number: bigint; hash: string };
}): Promise<void> {
  if (!input.lockHeld) throw new WriterLockLost("Discovery writer lock was lost before commit.");
  await assertSessionOwnsWriterLock(sql);
  await sql.query("BEGIN");
  try {
    await holdIndexerCommitLock(sql);
    await assertFenceEpoch(sql, input.epoch);
    await rewindAndSave(sql, input.epoch, input.ancestor, []);
    await sql.query(
      `UPDATE "DiscoveryIndexerState" SET "lastBlock" = $1::bigint, "safeBlock" = $1::bigint WHERE "chainId" = 4663 AND "lastBlock" > $1::bigint`,
      [input.ancestor.number.toString()],
    );
    await sql.query(`DELETE FROM "DiscoveredSwap" WHERE "blockNumber" > $1::bigint`, [input.ancestor.number.toString()]);
    await sql.query(`DELETE FROM "CanonicalBlock" WHERE "chainId" = 4663 AND "number" > $1::bigint`, [input.ancestor.number.toString()]);
    await sql.query("COMMIT");
  } catch (error) {
    await sql.query("ROLLBACK");
    throw error;
  }
}

async function holdIndexerCommitLock(sql: Sql): Promise<void> {
  const locked = await sql.query<{ locked: number }>(
    "SELECT CASE WHEN pg_try_advisory_xact_lock($1::integer, $2::integer) THEN 1 ELSE 0 END AS locked",
    [WRITER_LOCK_CLASS_ID, WRITER_LOCK_OBJECT_ID],
  );
  if (Number(locked.rows[0]?.locked) !== 1) {
    throw new WriterLockLost("Discovery writer commit lock is not held by this backend. Refusing the commit.");
  }
}

async function assertSessionOwnsWriterLock(sql: Sql): Promise<void> {
  const held = await sql.query<{ held: number }>(
    "SELECT COUNT(*)::int AS held FROM pg_locks WHERE locktype = 'advisory' AND classid = $1::integer AND objid = $2::integer AND objsubid = 2 AND pid = pg_backend_pid() AND granted = true",
    [WRITER_LOCK_CLASS_ID, WRITER_LOCK_OBJECT_ID],
  );
  if (Number(held.rows[0]?.held) !== 1) {
    throw new WriterLockLost("Discovery writer lock is not held by this session. Refusing the commit.");
  }
}

async function assertFenceEpoch(sql: Sql, epoch: bigint): Promise<void> {
  const rows = await sql.query<{ epoch: string }>(
    `SELECT epoch::text FROM discovery_writer_fence WHERE chain_id = $1 AND role = $2 FOR UPDATE`,
    [4663, "discovery-4663"],
  );
  const seen = rows.rows[0] ? BigInt(rows.rows[0].epoch) : null;
  if (seen == null || seen !== epoch) {
    throw new WriterFenceStale(`Discovery fence epoch ${seen?.toString() ?? "missing"} is not the claimed ${epoch.toString()}. Refusing the commit.`);
  }
}
