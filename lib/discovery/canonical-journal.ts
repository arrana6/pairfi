import { assertHeader, type CanonicalHeader } from "@/lib/indexer/canonical";

/** Process-local canonical headers. A restart without this record cannot treat a block number as identity. */
export class CanonicalJournal {
  private rows = new Map<string, CanonicalHeader[]>();

  list(projector: string): CanonicalHeader[] {
    return [...(this.rows.get(projector) ?? [])];
  }

  tip(projector: string): CanonicalHeader | null {
    const rows = this.rows.get(projector) ?? [];
    return rows.length ? rows[rows.length - 1]! : null;
  }

  record(projector: string, headers: CanonicalHeader[]): void {
    const existing = [...(this.rows.get(projector) ?? [])];
    for (const header of headers) {
      assertHeader(header);
      const at = existing.findIndex((row) => row.number === header.number);
      if (at >= 0) {
        const prior = existing[at]!;
        if (prior.hash.toLowerCase() !== header.hash.toLowerCase()) {
          throw new Error(`Canonical journal already has a different hash at block ${header.number.toString()}.`);
        }
        continue;
      }
      existing.push({ ...header, hash: header.hash.toLowerCase(), parentHash: header.parentHash.toLowerCase() });
    }
    existing.sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
    this.rows.set(projector, existing);
  }

  rewind(projector: string, ancestor: bigint): void {
    const kept = (this.rows.get(projector) ?? []).filter((row) => row.number <= ancestor);
    this.rows.set(projector, kept);
  }

  replace(projector: string, headers: CanonicalHeader[]): void {
    this.rows.set(projector, []);
    this.record(projector, headers);
  }

  reset(): void {
    this.rows.clear();
  }
}

export const canonicalJournal = new CanonicalJournal();
