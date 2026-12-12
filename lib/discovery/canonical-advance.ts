import { canonicalJournal } from "./canonical-journal";
import { commitCanonicalRewind, forgetOrphanedEvidence } from "./canonical-rewind";
import {
  CANONICAL_REORG_BOUND,
  canonicalHash,
  canonicalHeaderNumbers,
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
  constructor(reason: string) {
    super(`Canonical advance refused: ${reason}. The checkpoint was not moved.`);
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

function headerFrom(number: bigint, block: HeaderRead): CanonicalHeader {
  const header = { number, hash: block.hash ?? "", parentHash: block.parentHash ?? "" };
  if (!canonicalHash(header.hash) || !canonicalHash(header.parentHash) || block.number !== number) {
    throw new CanonicalAdvanceRefused("malformed");
  }
  return { number, hash: header.hash.toLowerCase(), parentHash: header.parentHash.toLowerCase() };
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
}): Promise<{ rewound: boolean; ancestor: bigint | null; record: CanonicalHeader[] }> {
  if (input.to < input.from) throw new CanonicalAdvanceRefused("empty");
  const projector = discoveryProjector(input.chainId, input.venueId);
  const previous = canonicalJournal.tip(projector);
  if (input.checkpointBlock != null && (previous == null || previous.number !== input.checkpointBlock)) {
    throw new CanonicalAdvanceRefused("unverified");
  }
  const numbers = canonicalHeaderNumbers(input.from, input.to, previous?.number ?? null);
  const blocks = await Promise.all(numbers.map(async (number) => headerFrom(number, await input.readHeader(number))));
  const status = statusFor(previous, blocks, input.from, input.to);
  if (status === "extend" || status === "legacy") {
    return { rewound: false, ancestor: null, record: blocks };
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
  return { rewound: true, ancestor: found.ancestor.number, record: [] };
}
