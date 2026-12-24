/**
 * In-memory durable staging for offline ingest.
 *
 * This store is not a canonical table and is not wired to production
 * PostgreSQL. Adapters may write here. They may not write CanonicalBlock,
 * checkpoints, catalog, swaps, liquidity, or history tables.
 */
import { assertNormalizedRecord, recordFingerprint } from "./normalize";
import { DiscoveryIngestError, type NormalizedBlockRecord } from "./types";

export type StagingWriteResult = {
  inserted: boolean;
  duplicate: boolean;
  key: string;
};

function stagingKey(record: NormalizedBlockRecord): string {
  return `${record.chainId}:${record.number}:${record.hash}:${record.source}`;
}

export class MemoryIngestStaging {
  private readonly rows = new Map<string, NormalizedBlockRecord>();
  private readonly deliveries = new Map<string, string>();
  private readonly orphans = new Set<string>();

  write(record: NormalizedBlockRecord): StagingWriteResult {
    const normalized = assertNormalizedRecord(record);
    const key = stagingKey(normalized);
    const deliveryKey = `${normalized.source}:${normalized.deliveryId}`;
    const existingDelivery = this.deliveries.get(deliveryKey);
    if (existingDelivery && existingDelivery !== key) {
      throw new DiscoveryIngestError("delivery-conflict", "deliveryId was reused for a different block identity.");
    }
    const existing = this.rows.get(key);
    if (existing) {
      if (recordFingerprint(existing) !== recordFingerprint(normalized)) {
        throw new DiscoveryIngestError("staging-conflict", "Staging already holds a different payload for this block identity.");
      }
      this.deliveries.set(deliveryKey, key);
      return { inserted: false, duplicate: true, key };
    }
    this.rows.set(key, normalized);
    this.deliveries.set(deliveryKey, key);
    return { inserted: true, duplicate: false, key };
  }

  markOrphan(chainId: number, number: bigint, hash: string): void {
    this.orphans.add(`${chainId}:${number}:${hash.toLowerCase()}`);
  }

  isOrphan(record: NormalizedBlockRecord): boolean {
    return this.orphans.has(`${record.chainId}:${record.number}:${record.hash}`);
  }

  read(chainId: number, number: bigint, hash: string, source?: NormalizedBlockRecord["source"]): NormalizedBlockRecord | null {
    if (source) return this.rows.get(`${chainId}:${number}:${hash.toLowerCase()}:${source}`) ?? null;
    for (const row of this.rows.values()) {
      if (row.chainId === chainId && row.number === number && row.hash === hash.toLowerCase() && !this.isOrphan(row)) {
        return row;
      }
    }
    return null;
  }

  contiguous(chainId: number, from: bigint, to: bigint, source?: NormalizedBlockRecord["source"]): NormalizedBlockRecord[] {
    const out: NormalizedBlockRecord[] = [];
    for (let number = from; number <= to; number += 1n) {
      const matches = [...this.rows.values()].filter(
        (row) =>
          row.chainId === chainId &&
          row.number === number &&
          !this.isOrphan(row) &&
          (source == null || row.source === source),
      );
      if (matches.length === 0) {
        throw new DiscoveryIngestError("staging-gap", `Staging is missing block ${number.toString()}.`);
      }
      const hashes = new Set(matches.map((row) => row.hash));
      if (hashes.size !== 1) {
        throw new DiscoveryIngestError("staging-fork", `Staging has conflicting hashes at block ${number.toString()}.`);
      }
      out.push(matches[0]!);
    }
    return out;
  }

  lastDurableBlock(chainId: number, source?: NormalizedBlockRecord["source"]): bigint | null {
    let last: bigint | null = null;
    for (const row of this.rows.values()) {
      if (row.chainId !== chainId || this.isOrphan(row)) continue;
      if (source && row.source !== source) continue;
      if (last == null || row.number > last) last = row.number;
    }
    return last;
  }

  size(): number {
    return this.rows.size;
  }
}

export function refuseCanonicalWrite(target: string): never {
  throw new DiscoveryIngestError(
    "canonical-write-refused",
    `Ingest adapters cannot write canonical target '${target}'. The fenced writer remains the sole canonical mutator.`,
  );
}
