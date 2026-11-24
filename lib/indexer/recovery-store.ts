import { prisma } from "@/lib/db";
import { checkpointId } from "@/lib/discovery/identity";
import { Prisma } from "@/lib/generated/prisma/client";
import { nativeProjector, type CanonicalHeader } from "@/lib/indexer/canonical";
import { reconciliationOf } from "@/lib/indexer/chart-gaps";
import { forkCoverage, ingestionAllowed } from "@/lib/indexer/fork-reconcile";
import { eraseNativeForkFacts, writeQuarantine } from "@/lib/indexer/native-canonical";
import {
  assessRecoveryAncestor,
  isRecoveryStorageError,
  planRecoveryApplication,
  recoveryBlocksProjector,
  recoveryHaltMessage,
  verificationPersists,
  type RecoveryProposal,
  type StoredRecovery,
} from "@/lib/indexer/recovery";

export async function openCanonicalRecovery(input: {
  projector: string;
  chainId: number;
  checkpoint: CanonicalHeader | null;
  affectedFrom: bigint | null;
  affectedTo: bigint | null;
  error: string;
  proposed?: RecoveryProposal | null;
  evidence?: unknown;
}) {
  const existing = await prisma.canonicalRecovery.findFirst({
    where: { projector: input.projector, chainId: input.chainId, status: "open" },
  });
  if (existing) return existing;
  return prisma.canonicalRecovery.create({
    data: {
      id: `${input.projector}:${input.chainId}:${input.checkpoint?.number ?? "none"}`,
      projector: input.projector,
      chainId: input.chainId,
      status: "open",
      checkpointNumber: input.checkpoint?.number ?? 0n,
      checkpointHash: input.checkpoint?.hash ?? null,
      checkpointParentHash: input.checkpoint?.parentHash ?? null,
      affectedFrom: input.affectedFrom,
      affectedTo: input.affectedTo,
      error: input.error,
      proposedNumber: input.proposed?.number ?? null,
      proposedHash: input.proposed?.hash ?? null,
      proposedParentHash: input.proposed?.parentHash ?? null,
      evidenceJson: input.evidence ?? undefined,
    },
  });
}

/** Open, verified, and failed rows still halt. A verified row is not clearance to continue. */
export async function openRecoveryFor(projector: string, chainId: number) {
  return prisma.canonicalRecovery.findFirst({
    where: { projector, chainId, status: { in: ["open", "verified", "failed"] } },
    orderBy: { recordedAt: "desc" },
  });
}

function sameAncestor(row: { proposedNumber: bigint | null; proposedHash: string | null; proposedParentHash: string | null }, ancestor: CanonicalHeader) {
  return row.proposedNumber === ancestor.number
    && row.proposedHash?.toLowerCase() === ancestor.hash.toLowerCase()
    && row.proposedParentHash?.toLowerCase() === ancestor.parentHash.toLowerCase();
}

/** Verifies an operator ancestor. The checkpoint stays where it is until applyVerifiedRecovery. */
export async function verifyCanonicalRecovery(input: {
  projector: string;
  chainId: number;
  proposal: RecoveryProposal;
  independent: CanonicalHeader | null;
  operatorNote: string;
}) {
  const decision = assessRecoveryAncestor(input.proposal, input.independent);
  const persisted = verificationPersists(decision);
  const row = await prisma.canonicalRecovery.findFirst({
    where: { projector: input.projector, chainId: input.chainId, status: { in: ["open", "verified", "applied", "resumed"] } },
    orderBy: { recordedAt: "desc" },
  });
  if (!row) throw new Error("No open canonical recovery exists.");
  if (decision.status === "refused") {
    if (row.status === "applied" || row.status === "resumed") return decision;
    await prisma.canonicalRecovery.update({
      where: { id: row.id },
      data: { status: "refused", operatorNote: input.operatorNote, decidedAt: new Date(), evidenceJson: { reason: decision.reason } },
    });
    return decision;
  }
  if ((row.status === "verified" || row.status === "applied" || row.status === "resumed") && sameAncestor(row, decision.ancestor)) {
    return { ...decision, resumeFrom: persisted.status === "verified" ? persisted.resumeFrom : decision.ancestor.number + 1n, checkpointUpdated: false as const };
  }
  if (row.status !== "open" && row.status !== "verified") {
    throw new Error("Recovery was already applied. A different ancestor needs a new halt.");
  }
  await prisma.canonicalRecovery.update({
    where: { id: row.id },
    data: {
      status: "verified",
      proposedNumber: decision.ancestor.number,
      proposedHash: decision.ancestor.hash,
      proposedParentHash: decision.ancestor.parentHash,
      operatorNote: input.operatorNote,
      decidedAt: new Date(),
      evidenceJson: {
        resumeFrom: persisted.status === "verified" ? persisted.resumeFrom.toString() : null,
        ancestor: {
          number: decision.ancestor.number.toString(),
          hash: decision.ancestor.hash,
          parentHash: decision.ancestor.parentHash,
        },
        checkpointUpdated: false,
      },
    },
  });
  return { ...decision, resumeFrom: decision.ancestor.number + 1n, checkpointUpdated: false as const };
}

function asStored(row: {
  projector: string;
  chainId: number;
  status: string;
  checkpointNumber: bigint;
  checkpointHash: string | null;
  checkpointParentHash: string | null;
  proposedNumber: bigint | null;
  proposedHash: string | null;
  proposedParentHash: string | null;
}): StoredRecovery {
  return row;
}

/**
 * Apply a verified ancestor. Native fork facts are removed in the same transaction as the
 * checkpoint move, and only when canonical block evidence covers them. A completed row is
 * a no-op. A header that no longer matches stays halted and deletes nothing.
 */
export async function applyVerifiedRecovery(input: { projector: string; chainId: number; venueId?: string }) {
  const target = input.projector === "native" ? "native" : input.projector.startsWith("discovery:") ? "discovery" : "refused";
  if (target === "refused" || (target === "discovery" && !input.venueId)) {
    return { status: "halted" as const, reason: "Recovery projector is not a native or discovery checkpoint." };
  }
  return prisma.$transaction(async (tx) => {
    const row = await tx.canonicalRecovery.findFirst({
      where: { projector: input.projector, chainId: input.chainId, status: { in: ["verified", "applied", "resumed"] } },
      orderBy: { recordedAt: "desc" },
    });
    if (!row) return { status: "halted" as const, reason: "No verified canonical recovery exists to apply." };
    const current = target === "native"
      ? await tx.indexerState.findUnique({ where: { id: 1 } })
      : await tx.discoveryIndexerState.findUnique({ where: { id: checkpointId(input.chainId, input.venueId!) } });
    if (current && current.chainId !== input.chainId) {
      return { status: "halted" as const, reason: "Checkpoint chain does not match the verified recovery." };
    }
    const header = current?.lastBlockHash && current.lastParentHash
      ? { number: current.lastBlock, hash: current.lastBlockHash, parentHash: current.lastParentHash }
      : null;
    const plan = planRecoveryApplication(asStored(row), header);
    if (plan.status === "failed") {
      await tx.canonicalRecovery.update({
        where: { id: row.id },
        data: { status: "failed", operatorNote: plan.reason, decidedAt: new Date() },
      });
      return plan;
    }
    if (plan.status !== "applied") return plan;
    if (target === "discovery") {
      if (plan.idempotent) return plan;
      await tx.discoveryIndexerState.update({
        where: { id: checkpointId(input.chainId, input.venueId!) },
        data: {
          lastBlock: plan.checkpoint.number,
          safeBlock: plan.checkpoint.number,
          lastBlockHash: plan.checkpoint.hash,
          lastParentHash: plan.checkpoint.parentHash,
        },
      });
      await tx.canonicalRecovery.update({
        where: { id: row.id },
        data: {
          status: "resumed",
          evidenceJson: {
            applied: true,
            resumed: true,
            resumeFrom: plan.resumeFrom.toString(),
            checkpointUpdated: true,
            ancestor: {
              number: plan.checkpoint.number.toString(),
              hash: plan.checkpoint.hash,
              parentHash: plan.checkpoint.parentHash,
            },
          },
        },
      });
      return plan;
    }
    if (plan.idempotent && reconciliationOf(row.evidenceJson) === "complete") {
      return { ...plan, reconciliation: "complete" as const };
    }
    const coverage = await nativeForkCoverage(tx, input.chainId, plan.checkpoint);
    if (!coverage.ok) {
      await writeQuarantine(tx, { chainId: input.chainId, ancestor: plan.checkpoint });
      await tx.canonicalRecovery.update({
        where: { id: row.id },
        data: {
          evidenceJson: {
            ...jsonObject(row.evidenceJson),
            reconciliation: "incomplete",
            suppressAbove: plan.checkpoint.number.toString(),
            reason: coverage.reason,
          },
        },
      });
      return { status: "halted" as const, reason: coverage.reason };
    }
    await writeQuarantine(tx, { chainId: input.chainId, ancestor: plan.checkpoint });
    await eraseNativeForkFacts(tx, { chainId: input.chainId, ancestor: plan.checkpoint });
    if (!plan.idempotent) {
      await tx.indexerState.update({
        where: { id: 1 },
        data: { lastBlock: plan.checkpoint.number, lastBlockHash: plan.checkpoint.hash, lastParentHash: plan.checkpoint.parentHash },
      });
    }
    await tx.canonicalRecovery.update({
      where: { id: row.id },
      data: {
        status: "resumed",
        evidenceJson: {
          ...jsonObject(row.evidenceJson),
          applied: true,
          resumed: true,
          reconciliation: "complete",
          resumeFrom: plan.resumeFrom.toString(),
          checkpointUpdated: true,
          ancestor: {
            number: plan.checkpoint.number.toString(),
            hash: plan.checkpoint.hash,
            parentHash: plan.checkpoint.parentHash,
          },
        },
      },
    });
    return { ...plan, reconciliation: "complete" as const };
  });
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return { ...(value as Record<string, unknown>) };
}

/** Reads canonical blocks and native facts above the ancestor. Writes nothing. */
async function nativeForkCoverage(tx: Prisma.TransactionClient, chainId: number, ancestor: CanonicalHeader) {
  const blocks = await tx.canonicalBlock.findMany({
    where: { projector: nativeProjector(), chainId, number: { gt: ancestor.number } },
    select: { number: true, hash: true, parentHash: true },
  });
  const [trades, fees, protocolFees, deltas, pairs, tokens] = await Promise.all([
    tx.trade.findMany({ where: { blockNumber: { gt: ancestor.number } }, select: { blockNumber: true } }),
    tx.feeChange.findMany({ where: { blockNumber: { gt: ancestor.number } }, select: { blockNumber: true } }),
    tx.protocolFeeEvent.findMany({ where: { blockNumber: { gt: ancestor.number } }, select: { blockNumber: true } }),
    tx.nativeHolderDelta.findMany({ where: { chainId, blockNumber: { gt: ancestor.number } }, select: { blockNumber: true } }),
    tx.pair.findMany({ where: { blockNumber: { gt: ancestor.number } }, select: { blockNumber: true } }),
    tx.token.findMany({ where: { blockNumber: { gt: ancestor.number } }, select: { blockNumber: true } }),
  ]);
  return forkCoverage({
    ancestor,
    blocks,
    factBlocks: [...trades, ...fees, ...protocolFees, ...deltas, ...pairs, ...tokens].map((row) => row.blockNumber),
  });
}

/** Apply a verified ancestor, then mark it resumed once the projector is allowed to continue. */
export async function reconcileProjectorRecovery(input: { projector: string; chainId: number; venueId?: string }) {
  let row: { status: string; id: string; evidenceJson: unknown } | null;
  try {
    row = await prisma.canonicalRecovery.findFirst({
      where: { projector: input.projector, chainId: input.chainId, status: { in: ["open", "verified", "applied", "failed", "resumed"] } },
      orderBy: { recordedAt: "desc" },
    });
  } catch (err) {
    if (isRecoveryStorageError(err)) {
      return { halt: "CanonicalRecovery is unavailable. Projector halted before any checkpoint change.", resumeFrom: null as bigint | null };
    }
    throw err;
  }
  if (!row) return { halt: null as string | null, resumeFrom: null as bigint | null };
  const nativeUnresolved = input.projector === "native" && reconciliationOf(row.evidenceJson) !== "complete";
  if (row.status === "resumed" && !nativeUnresolved) {
    return { halt: null as string | null, resumeFrom: null as bigint | null };
  }
  if (recoveryBlocksProjector(row.status) && row.status !== "verified") {
    return { halt: recoveryHaltMessage(row.status), resumeFrom: null as bigint | null };
  }
  const applied = await applyVerifiedRecovery(input);
  if (applied.status !== "applied") {
    return { halt: "reason" in applied ? applied.reason : recoveryHaltMessage("verified"), resumeFrom: null as bigint | null };
  }
  const reconciliation = "reconciliation" in applied && (applied.reconciliation === "complete" || applied.reconciliation === "incomplete")
    ? applied.reconciliation
    : null;
  if (input.projector === "native" && !ingestionAllowed({ status: "resumed", reconciliation })) {
    return { halt: "Native fork reconciliation is incomplete. Projector remains halted.", resumeFrom: null as bigint | null };
  }
  return { halt: null as string | null, resumeFrom: applied.resumeFrom };
}
