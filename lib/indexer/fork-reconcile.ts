import type { CanonicalHeader } from "@/lib/indexer/canonical";

export type ForkBlock = { number: bigint; hash: string; parentHash: string };

export type ForkCoverage =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Facts above the ancestor are orphaned only when the stored canonical blocks form one
 * parent chain from that ancestor and cover every fact. A gap or a missing block is
 * incomplete: nothing is deleted and ingestion stays halted.
 */
export function forkCoverage(input: {
  ancestor: CanonicalHeader;
  blocks: ForkBlock[];
  factBlocks: bigint[];
}): ForkCoverage {
  const above = input.blocks
    .filter((block) => block.number > input.ancestor.number)
    .sort((left, right) => (left.number < right.number ? -1 : left.number > right.number ? 1 : 0));
  const seen = new Set<string>();
  for (const block of above) {
    const key = block.number.toString();
    if (seen.has(key)) return { ok: false, reason: `Duplicate canonical block ${key} exists above the ancestor.` };
    seen.add(key);
  }
  for (const number of input.factBlocks) {
    if (number <= input.ancestor.number) continue;
    if (!seen.has(number.toString())) {
      return { ok: false, reason: `Canonical block ${number} is missing for a native fact above the ancestor.` };
    }
  }
  let expectedParent = input.ancestor.hash.toLowerCase();
  let expectedNumber = input.ancestor.number + 1n;
  for (const block of above) {
    if (block.number !== expectedNumber) {
      return { ok: false, reason: `Canonical block chain has a gap before ${block.number}.` };
    }
    if (block.parentHash.toLowerCase() !== expectedParent) {
      return { ok: false, reason: `Canonical block ${block.number} does not connect to the verified ancestor.` };
    }
    expectedParent = block.hash.toLowerCase();
    expectedNumber += 1n;
  }
  return { ok: true };
}

/** The native indexer may ingest only after fork facts were reconciled in the same commit. */
export function ingestionAllowed(recovery: { status: string; reconciliation?: "complete" | "incomplete" | null }): boolean {
  return recovery.status === "resumed" && recovery.reconciliation === "complete";
}

export type ForkFact = { id: string; blockNumber: bigint };

/** Complete coverage drops facts above the ancestor. Incomplete coverage leaves them in place. */
export function retainCanonicalFacts(facts: ForkFact[], ancestor: bigint, coverage: ForkCoverage): ForkFact[] {
  if (!coverage.ok) return facts.slice();
  return facts.filter((fact) => fact.blockNumber <= ancestor);
}
