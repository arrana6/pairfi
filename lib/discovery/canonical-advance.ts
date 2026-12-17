import { canonicalJournal } from "./canonical-journal";
import { loadCanonicalBlocks, type CanonicalRecord } from "./canonical-store";
import { commitCanonicalRewind, forgetOrphanedEvidence } from "./canonical-rewind";
import { prisma } from "@/lib/discovery/db";
import {
  CANONICAL_REORG_BOUND,
  canonicalHash,
  canonicalHeaderNumbers,
  canonicalSpanCoverage,
  catchUpExtension,
  discoveryProjector,
  extensionStatus,
  locateCommonAncestor,
  overlappingExtension,
  type CanonicalHeader,
  type ExtensionStatus,
} from "@/lib/indexer/canonical";

export class CanonicalAdvanceRefused extends Error {
  readonly reason: string;
  constructor(reason: string, detail?: string) {
    super(detail ?? `Canonical advance refused: ${reason}. The checkpoint was not moved.`);
    this.name = "CanonicalAdvanceRefused";
    this.reason = reason;
  }
}

type HeaderRead = {
  number?: bigint | null;
  hash?: string | null;
  parentHash?: string | null;
  timestamp?: bigint | number | null;
};

export type CanonicalStore = Parameters<typeof forgetOrphanedEvidence>[0];

function headerFrom(number: bigint, block: HeaderRead): CanonicalRecord {
  const header = { number, hash: block.hash ?? "", parentHash: block.parentHash ?? "" };
  if (!canonicalHash(header.hash) || !canonicalHash(header.parentHash) || block.number !== number) {
    throw new CanonicalAdvanceRefused("malformed");
  }
  const timestamp = block.timestamp == null ? null : new Date(Number(block.timestamp) * 1000);
  return {
    number,
    hash: header.hash.toLowerCase(),
    parentHash: header.parentHash.toLowerCase(),
    timestamp: timestamp && Number.isFinite(timestamp.getTime()) ? timestamp : null,
  };
}

function statusFor(
  previous: CanonicalHeader | null,
  headers: CanonicalHeader[],
  from: bigint,
  to: bigint,
): ExtensionStatus {
  const window = headers
    .filter((header) => header.number >= from && header.number <= to)
    .sort((a, b) => (a.number < b.number ? -1 : 1));
  if (previous && previous.number >= from && previous.number <= to) return overlappingExtension(previous, window);
  if (to - from + 1n > CANONICAL_REORG_BOUND) return catchUpExtension(previous, headers, from, to);
  return extensionStatus(previous, window);
}

/**
 * Verifies parent-hash continuity before a window is ingested.
 * A block number alone does not extend the journal.
 * A reorg deeper than the recovery bound refuses the advance.
 */
export async function assessIndexerWindow(input: {
  chainId: number;
  venueId: string;
  from: bigint;
  to: bigint;
  checkpointBlock: bigint | null;
  readHeader: (number: bigint) => Promise<HeaderRead>;
  store?: CanonicalStore;
  /** Load CanonicalBlock rows before trusting a checkpoint. Offline fixtures leave this false. */
  durable?: boolean;
}): Promise<{ rewound: boolean; ancestor: bigint | null; record: CanonicalRecord[]; parentLinked?: boolean }> {
  if (input.to < input.from) throw new CanonicalAdvanceRefused("empty");
  const projector = discoveryProjector(input.chainId, input.venueId);
  if (input.durable && !canonicalJournal.tip(projector)) {
    try {
      const stored = await loadCanonicalBlocks(prisma, input.chainId, input.venueId);
      if (stored.length) canonicalJournal.replace(projector, stored);
    } catch {
      throw new CanonicalAdvanceRefused(
        "canonical-table-absent",
        "Canonical advance refused: CanonicalBlock is not readable. Apply docs/discovery/discovery-canonical-block-v1.sql on the approved database before indexing. The checkpoint was not moved.",
      );
    }
  }
  const previous = canonicalJournal.tip(projector);
  if (input.checkpointBlock != null && (previous == null || previous.number !== input.checkpointBlock)) {
    throw new CanonicalAdvanceRefused(
      previous == null ? "unverified" : "checkpoint-hash-mismatch",
      previous == null
        ? "Canonical advance refused: checkpoint has no durable CanonicalBlock hash. Do not invent one from the block number. Use planLegacyCheckpointResync for the bounded header range. The checkpoint was not moved."
        : `Canonical advance refused: checkpoint block ${input.checkpointBlock.toString()} does not match stored hash at block ${previous.number.toString()}. The checkpoint was not moved.`,
    );
  }
  const numbers = canonicalHeaderNumbers(input.from, input.to, previous?.number ?? null);
  const blocks = await Promise.all(numbers.map(async (number) => headerFrom(number, await input.readHeader(number))));
  const status = statusFor(previous, blocks, input.from, input.to);
  if (status === "extend" || status === "legacy") {
    const parentLinked = canonicalSpanCoverage(input.from, input.to, blocks) === "full";
    return { rewound: false, ancestor: null, record: blocks, parentLinked };
  }
  if (status !== "parent_mismatch") throw new CanonicalAdvanceRefused(status);
  const stored = canonicalJournal.list(projector);
  const tip = stored.length ? stored[stored.length - 1]!.number : input.checkpointBlock ?? input.from;
  const lookup: bigint[] = [];
  for (const row of stored) {
    if (tip - row.number <= CANONICAL_REORG_BOUND) lookup.push(row.number);
  }
  const reread = await Promise.all(lookup.map(async (number) => headerFrom(number, await input.readHeader(number))));
  const observed = [...reread, ...blocks];
  const found = locateCommonAncestor(stored, observed, CANONICAL_REORG_BOUND);
  if ("error" in found) throw new CanonicalAdvanceRefused("unbounded");
  const ancestorRead = await input.readHeader(found.ancestor.number);
  if (ancestorRead.timestamp == null) throw new CanonicalAdvanceRefused("malformed");
  const orphanNotBefore = new Date(Number(ancestorRead.timestamp) * 1000);
  await commitCanonicalRewind({
    chainId: input.chainId,
    venueId: input.venueId,
    ancestor: found.ancestor,
    orphanNotBefore,
  });
  canonicalJournal.rewind(projector, found.ancestor.number);
  if (input.store) {
    forgetOrphanedEvidence(input.store, {
      chainId: input.chainId,
      venueId: input.venueId,
      ancestor: found.ancestor.number,
      orphanNotBefore,
    });
  }
  return { rewound: true, ancestor: found.ancestor.number, record: [], parentLinked: false };
}
