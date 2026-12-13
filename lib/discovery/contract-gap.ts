/**
 * Check catch-up headers against hashes already stored for the venue.
 * A mismatch throws. This function does not read RPC and does not write.
 */
import type { CanonicalHeader } from "@/lib/indexer/canonical";
import { assertHeader } from "@/lib/indexer/canonical";

export class ContractGapRefused extends Error {
  readonly reason: "hash-mismatch" | "parent-mismatch" | "gap" | "malformed";
  constructor(reason: ContractGapRefused["reason"], detail: string) {
    super(detail);
    this.name = "ContractGapRefused";
    this.reason = reason;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function normalized(header: CanonicalHeader): CanonicalHeader {
  assertHeader(header);
  return {
    number: header.number,
    hash: header.hash.toLowerCase(),
    parentHash: header.parentHash.toLowerCase(),
  };
}

/**
 * Accept only proposed headers that start at resumeFrom, link together,
 * and match any durable row at the same block. Missing durable rows are
 * not filled from the block number.
 */
export function verifyContractGapHeaders(input: {
  resumeFrom: bigint;
  durable: readonly CanonicalHeader[];
  proposed: readonly CanonicalHeader[];
}): CanonicalHeader[] {
  if (input.resumeFrom < 0n) {
    throw new ContractGapRefused("malformed", "Contract catch-up resume block is malformed. The contract cursor was not moved.");
  }
  if (!input.proposed.length) {
    throw new ContractGapRefused("gap", "Contract catch-up has no headers. The contract cursor was not moved.");
  }
  const durableByNumber = new Map<string, CanonicalHeader>();
  for (const header of input.durable) {
    const row = normalized(header);
    const key = row.number.toString();
    const prior = durableByNumber.get(key);
    if (prior && (prior.hash !== row.hash || prior.parentHash !== row.parentHash)) {
      throw new ContractGapRefused(
        "hash-mismatch",
        `Durable canonical rows disagree at block ${key}. The contract cursor was not moved.`,
      );
    }
    durableByNumber.set(key, row);
  }
  const ordered = [...input.proposed].map(normalized).sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
  if (ordered[0]!.number !== input.resumeFrom) {
    throw new ContractGapRefused(
      "gap",
      `Contract catch-up starts at block ${ordered[0]!.number.toString()} instead of ${input.resumeFrom.toString()}. The contract cursor was not moved.`,
    );
  }
  const accepted: CanonicalHeader[] = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const header = ordered[index]!;
    if (index > 0 && header.number !== ordered[index - 1]!.number + 1n) {
      throw new ContractGapRefused(
        "gap",
        `Contract catch-up skips block ${(ordered[index - 1]!.number + 1n).toString()}. The contract cursor was not moved.`,
      );
    }
    const stored = durableByNumber.get(header.number.toString());
    if (stored && (stored.hash !== header.hash || stored.parentHash !== header.parentHash)) {
      throw new ContractGapRefused(
        "hash-mismatch",
        `Header at block ${header.number.toString()} does not match the durable canonical hash. The contract cursor was not moved.`,
      );
    }
    const parentNumber = header.number - 1n;
    const parent = index === 0 ? durableByNumber.get(parentNumber.toString()) : ordered[index - 1];
    if (parent && parent.hash !== header.parentHash) {
      throw new ContractGapRefused(
        "parent-mismatch",
        `Header at block ${header.number.toString()} does not link to the durable parent. The contract cursor was not moved.`,
      );
    }
    accepted.push(header);
  }
  return accepted;
}
