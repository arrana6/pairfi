/** Canonical header linking and bounded reorg detection.
 * A block number without a matching hash is not canonical identity.
 * Header reads are injected. This module does not open an RPC connection.
 */

export const CANONICAL_REORG_BOUND = 64n;

const HASH = /^0x[0-9a-fA-F]{64}$/;

export type CanonicalHeader = {
  number: bigint;
  hash: string;
  parentHash: string;
};

export type ExtensionStatus = "extend" | "legacy" | "empty" | "parent_mismatch" | "gap" | "malformed";

export function discoveryProjector(chainId: number, venueId: string): string {
  return `discovery:${chainId}:${venueId}`;
}

export function canonicalHash(value: string | null | undefined): boolean {
  return Boolean(value && HASH.test(value));
}

export function assertHeader(header: CanonicalHeader): void {
  if (header.number < 0n) throw new Error("Canonical block number is malformed.");
  if (!canonicalHash(header.hash) || !canonicalHash(header.parentHash)) throw new Error("Canonical block hash is malformed.");
}

export function headersLinked(headers: CanonicalHeader[]): boolean {
  for (const header of headers) assertHeader(header);
  for (let i = 1; i < headers.length; i++) {
    const prev = headers[i - 1]!;
    const next = headers[i]!;
    if (next.number !== prev.number + 1n || next.parentHash.toLowerCase() !== prev.hash.toLowerCase()) return false;
  }
  return true;
}

/** Discovery ranges overlap the confirmation window, so the stored tip may sit inside the next range. */
export function overlappingExtension(previous: CanonicalHeader | null, next: CanonicalHeader[]): ExtensionStatus {
  const linked = extensionStatus(null, next);
  if (!previous || linked !== "legacy") return linked;
  const atTip = next.find((header) => header.number === previous.number);
  if (!atTip) return extensionStatus(previous, next);
  return atTip.hash.toLowerCase() === previous.hash.toLowerCase() ? "extend" : "parent_mismatch";
}

/** How a newly indexed range attaches to the stored checkpoint hash. A missing hash is not an extension. */
export function extensionStatus(previous: CanonicalHeader | null, next: CanonicalHeader[]): ExtensionStatus {
  if (!next.length) return "empty";
  try {
    for (const header of next) assertHeader(header);
  } catch {
    return "malformed";
  }
  if (!headersLinked(next)) return "parent_mismatch";
  if (!previous) return "legacy";
  try {
    assertHeader(previous);
  } catch {
    return "malformed";
  }
  const first = next[0]!;
  if (first.number !== previous.number + 1n) return "gap";
  if (first.parentHash.toLowerCase() !== previous.hash.toLowerCase()) return "parent_mismatch";
  return "extend";
}

export function locateCommonAncestor(
  stored: CanonicalHeader[],
  canonical: CanonicalHeader[],
  bound = CANONICAL_REORG_BOUND,
): { ancestor: CanonicalHeader; orphanNumbers: bigint[] } | { error: "unbounded" } {
  if (bound < 0n) return { error: "unbounded" };
  const indexed = [...stored].sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
  if (!indexed.length) return { error: "unbounded" };
  const live = new Map(canonical.map((header) => [header.number.toString(), header]));
  const tip = indexed[indexed.length - 1]!;
  let ancestor: CanonicalHeader | null = null;
  for (let i = indexed.length - 1; i >= 0; i--) {
    const row = indexed[i]!;
    if (tip.number - row.number > bound) break;
    const observed = live.get(row.number.toString());
    if (observed && observed.hash.toLowerCase() === row.hash.toLowerCase()) {
      ancestor = row;
      break;
    }
  }
  if (!ancestor) return { error: "unbounded" };
  return {
    ancestor,
    orphanNumbers: indexed.filter((header) => header.number > ancestor.number).map((header) => header.number),
  };
}

export type CanonicalSpanCoverage = "full" | "tail";

/**
 * `full` means every block from `from` through `to` is present and parent-linked.
 * A wider catch-up sample is `tail` even when the trailing 64 headers link.
 * That sample is not a parent-linked history of the span.
 */
export function canonicalSpanCoverage(
  from: bigint,
  to: bigint,
  headers: readonly CanonicalHeader[],
): CanonicalSpanCoverage {
  if (to < from) return "tail";
  if (to - from + 1n > CANONICAL_REORG_BOUND) return "tail";
  const byNumber = new Map(headers.map((header) => [header.number.toString(), header]));
  const chain: CanonicalHeader[] = [];
  for (let number = from; number <= to; number += 1n) {
    const header = byNumber.get(number.toString());
    if (!header) return "tail";
    chain.push(header);
  }
  try {
    return headersLinked(chain) ? "full" : "tail";
  } catch {
    return "tail";
  }
}

/** Full headers inside the reorg bound. Wider ranges keep the attachment block and the trailing window. */
export function canonicalHeaderNumbers(from: bigint, to: bigint, previousNumber: bigint | null): bigint[] {
  if (to < from) return [];
  const span = to - from + 1n;
  if (span <= CANONICAL_REORG_BOUND) {
    const all: bigint[] = [];
    for (let n = from; n <= to; n += 1n) all.push(n);
    return all;
  }
  const tailFrom = to - CANONICAL_REORG_BOUND + 1n;
  const numbers: bigint[] = [];
  const push = (n: bigint) => {
    if (n < from || n > to || numbers.includes(n)) return;
    numbers.push(n);
  };
  push(from);
  if (previousNumber != null) push(previousNumber);
  for (let n = tailFrom; n <= to; n += 1n) push(n);
  numbers.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return numbers;
}

export function catchUpExtension(
  previous: CanonicalHeader | null,
  headers: CanonicalHeader[],
  from: bigint,
  to: bigint,
): ExtensionStatus {
  if (to < from) return "empty";
  const byNumber = new Map(headers.map((header) => [header.number.toString(), header]));
  const first = byNumber.get(from.toString());
  if (!first) return "gap";
  const tailFrom = to - CANONICAL_REORG_BOUND + 1n > from ? to - CANONICAL_REORG_BOUND + 1n : from;
  const tail: CanonicalHeader[] = [];
  for (let n = tailFrom; n <= to; n += 1n) {
    const header = byNumber.get(n.toString());
    if (!header) return "gap";
    tail.push(header);
  }
  try {
    if (!headersLinked(tail)) return "parent_mismatch";
  } catch {
    return "malformed";
  }
  if (!previous) return "legacy";
  try {
    assertHeader(previous);
  } catch {
    return "malformed";
  }
  if (previous.number + 1n < from || previous.number > to) return "gap";
  if (previous.number + 1n === from) {
    return first.parentHash.toLowerCase() === previous.hash.toLowerCase() ? "extend" : "parent_mismatch";
  }
  const atTip = byNumber.get(previous.number.toString());
  if (!atTip) return "gap";
  return atTip.hash.toLowerCase() === previous.hash.toLowerCase() ? "extend" : "parent_mismatch";
}
