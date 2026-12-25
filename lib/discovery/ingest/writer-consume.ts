/**
 * Local staged-window consumption for the fenced writer.
 *
 * Staging cursors never become DiscoveryIndexerState. Canonical writes require
 * the existing writer fence. Production writer startup remains unauthorized.
 */
import { canonicalJournal } from "../canonical-journal";
import { loadCanonicalBlocks, persistCanonicalBlocks } from "../canonical-store";
import { assertDiscoveryFencePresent, guardBoundWriterFence } from "../writer-fence";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../writer-controls";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../writer-fence";
import { consumeDurableStagedWindow, consumeStagedWindow, detectReorg, type VerificationHeader } from "./consumer";
import type { PgIngestStaging } from "./pg-staging";
import type { MemoryIngestStaging } from "./staging";
import { DiscoveryIngestError, type IngestCheckpoint, type NormalizedBlockRecord } from "./types";
import { CANONICAL_REORG_BOUND, discoveryProjector } from "@/lib/indexer/canonical";
import type { Prisma } from "@/lib/generated/prisma/client";

export function assertLocalWriterConsumptionOnly(): void {
  if (LIVE_PRODUCTION_ACTIVATION_APPROVED || WRITER_FENCING_MIGRATION_APPLIED) {
    throw new DiscoveryIngestError(
      "writer-activation",
      "Staged writer consumption stays local until a separate production approval.",
    );
  }
}

type ConsumableStaging = MemoryIngestStaging | PgIngestStaging;

function isMemoryStaging(staging: ConsumableStaging): staging is MemoryIngestStaging {
  return "size" in staging && typeof staging.size === "function";
}

export async function consumeStagedWindowThroughFence(input: {
  staging: ConsumableStaging;
  chainId: number;
  from: bigint;
  to: bigint;
  checkpoint: IngestCheckpoint;
  verificationHeaders: ReadonlyMap<string, VerificationHeader>;
  independent?: readonly NormalizedBlockRecord[] | null;
  venueId: string;
  tx: Prisma.TransactionClient;
  source?: NormalizedBlockRecord["source"];
}): Promise<{ nextCheckpoint: IngestCheckpoint; canonicalWrites: number; rewound: boolean }> {
  assertLocalWriterConsumptionOnly();
  assertDiscoveryFencePresent();
  await guardBoundWriterFence(input.tx);
  const consumed = isMemoryStaging(input.staging)
    ? consumeStagedWindow({
        staging: input.staging,
        chainId: input.chainId,
        from: input.from,
        to: input.to,
        checkpoint: input.checkpoint,
        verificationHeaders: input.verificationHeaders,
        independent: input.independent,
      })
    : await consumeDurableStagedWindow({
        staging: input.staging,
        chainId: input.chainId,
        from: input.from,
        to: input.to,
        checkpoint: input.checkpoint,
        verificationHeaders: input.verificationHeaders,
        independent: input.independent,
        source: input.source,
      });

  const stored = await loadCanonicalBlocks(input.tx, input.chainId, input.venueId);
  const projector = discoveryProjector(input.chainId, input.venueId);
  if (stored.length) canonicalJournal.replace(projector, stored);
  const tip = stored.length ? stored[stored.length - 1]! : null;
  if (input.checkpoint.lastBlock !== (tip?.number ?? input.checkpoint.lastBlock) && tip) {
    throw new DiscoveryIngestError(
      "checkpoint-hash-mismatch",
      "Writer consumer refuses a checkpoint that does not match the stored CanonicalBlock tip.",
    );
  }
  if (tip && tip.number === input.checkpoint.lastBlock && tip.hash !== input.checkpoint.hash) {
    throw new DiscoveryIngestError(
      "checkpoint-hash-mismatch",
      "Writer consumer refuses a checkpoint hash that does not match CanonicalBlock.",
    );
  }
  if (tip && consumed.records[0] && consumed.records[0].parentHash !== tip.hash) {
    const observed = input.verificationHeaders.get(tip.number.toString()) ?? {
      number: tip.number,
      hash: consumed.records[0].parentHash,
      parentHash: tip.parentHash,
    };
    const decision = detectReorg({
      stored: { number: tip.number, hash: tip.hash, parentHash: tip.parentHash },
      observed,
      depth: consumed.records[0].number - tip.number,
    });
    if (decision.reorg) {
      if (!isMemoryStaging(input.staging)) {
        await input.staging.markOrphan(input.chainId, tip.number, tip.hash);
      }
      throw new DiscoveryIngestError(
        decision.refuse || consumed.records[0].number - tip.number > CANONICAL_REORG_BOUND ? "unbounded-reorg" : "canonical-reorg",
        "Canonical reorg refused staged consumption. The writer checkpoint was not moved.",
      );
    }
  }
  for (const record of consumed.records) {
    const existing = stored.find((row) => row.number === record.number);
    if (existing && existing.hash !== record.hash) {
      const decision = detectReorg({
        stored: { number: existing.number, hash: existing.hash, parentHash: existing.parentHash },
        observed: { number: record.number, hash: record.hash, parentHash: record.parentHash },
        depth: (tip?.number ?? record.number) - record.number,
      });
      if (!isMemoryStaging(input.staging)) {
        await input.staging.markOrphan(input.chainId, record.number, existing.hash);
      }
      throw new DiscoveryIngestError(
        decision.refuse ? "unbounded-reorg" : "canonical-reorg",
        "Canonical reorg refused staged consumption. The writer checkpoint was not moved.",
      );
    }
  }

  const canonicalWrites = await persistCanonicalBlocks(input.tx, {
    chainId: input.chainId,
    venueId: input.venueId,
    blocks: consumed.records.map((record) => ({
      number: record.number,
      hash: record.hash,
      parentHash: record.parentHash,
      timestamp: new Date(Number(record.timestamp) * 1000),
    })),
  });
  canonicalJournal.record(
    projector,
    consumed.records.map((record) => ({
      number: record.number,
      hash: record.hash,
      parentHash: record.parentHash,
    })),
  );
  const cursorId = `${input.chainId}:${input.venueId}`;
  const current = await input.tx.discoveryIndexerState.findUnique({ where: { id: cursorId } });
  if (!current) {
    throw new DiscoveryIngestError("checkpoint-missing", "Fenced writer consumption requires an existing DiscoveryIndexerState row.");
  }
  if (current.lastBlock !== input.checkpoint.lastBlock && current.lastBlock !== consumed.nextCheckpoint.lastBlock) {
    throw new DiscoveryIngestError(
      "checkpoint-hash-mismatch",
      "Fenced writer consumption refuses a DiscoveryIndexerState cursor that matches neither the verified checkpoint nor the consumed window.",
    );
  }
  if (consumed.nextCheckpoint.lastBlock < current.lastBlock) {
    throw new DiscoveryIngestError("checkpoint-rewind", "Fenced writer consumption refuses to rewind DiscoveryIndexerState from staging.");
  }
  if (consumed.nextCheckpoint.lastBlock > current.lastBlock) {
    await input.tx.discoveryIndexerState.update({
      where: { id: cursorId },
      data: {
        lastBlock: consumed.nextCheckpoint.lastBlock,
        safeBlock: consumed.nextCheckpoint.safeBlock,
      },
    });
  }
  await guardBoundWriterFence(input.tx);
  return { nextCheckpoint: consumed.nextCheckpoint, canonicalWrites, rewound: false };
}
