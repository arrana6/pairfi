import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/discovery/db";
import { assertDiscoveryFencePresent, currentWriterFence, guardWriterFence } from "@/lib/discovery/writer-fence";
import { discoveryStoragePolicy, modeForBytes, type StorageMode, type StoragePolicy } from "./storage-policy";
import { pruneExpiredCanonicalBlocks } from "./canonical-store";
import { isStorageFullError } from "./db-retry";

type Db = typeof prisma;
/** One short transaction, at most batch rows per derived table; never touches catalog/cursors. */
export async function pruneDiscovery(db: Db = prisma, now = new Date(), policy = discoveryStoragePolicy()) {
  if (!policy.enabled) return 0;
  assertDiscoveryFencePresent();
  const fence = currentWriterFence();
  return db.$transaction(async (tx) => {
    if (fence) await guardWriterFence(tx, fence);
    await tx.$executeRaw`SET LOCAL lock_timeout = '200ms'`;
    await tx.$executeRaw`SET LOCAL statement_timeout = '1500ms'`;
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(4663, 512) AS locked`;
    if (!lock.locked) return 0;
    const rawCutoff = new Date(now.getTime() - policy.rawHours * 3_600_000);
    let count = await tx.$executeRaw`DELETE FROM "DiscoveredSwap" WHERE ctid IN
      (SELECT ctid FROM "DiscoveredSwap" WHERE timestamp < ${rawCutoff}
       ORDER BY timestamp LIMIT ${policy.batch} FOR UPDATE SKIP LOCKED)`;
    // Candidate scan is time-indexed. Recent unsupported intervals are harmless until they age out.
    const maxHours = Math.max(...Object.values(policy.candleHours));
    const cutoff = new Date(now.getTime() - Math.min(...Object.values(policy.candleHours)) * 3_600_000);
    const clauses = Object.entries(policy.candleHours).map(([interval, hours]) => Prisma.sql`
      (interval = ${interval} AND "openTime" < ${new Date(now.getTime() - hours * 3_600_000)})`);
    count += await tx.$executeRaw`DELETE FROM "DiscoveredCandle" WHERE ctid IN
      (SELECT ctid FROM "DiscoveredCandle" WHERE "openTime" < ${cutoff} AND
       (${Prisma.join(clauses, " OR ")} OR interval NOT IN ('5m','1h','1d') OR
        "openTime" < ${new Date(now.getTime() - maxHours * 3_600_000)})
       ORDER BY "openTime" LIMIT ${policy.batch} FOR UPDATE SKIP LOCKED)`;
    count += await tx.$executeRaw`DELETE FROM "DiscoveryMetricBucket" WHERE ctid IN
      (SELECT ctid FROM "DiscoveryMetricBucket" WHERE "openTime" < ${new Date(now.getTime() - policy.metricHours * 3_600_000)}
       ORDER BY "openTime" LIMIT ${policy.batch} FOR UPDATE SKIP LOCKED)`;
    // No public V1 reader uses historical liquidity. Current liquidity lives on DiscoveredMarket.
    count += await tx.$executeRaw`DELETE FROM "LiquiditySnapshot" WHERE ctid IN
      (SELECT ctid FROM "LiquiditySnapshot" LIMIT ${policy.batch} FOR UPDATE SKIP LOCKED)`;
    // Canonical history stays. pruneExpiredCanonicalBlocks returns before DELETE
    // until a separate change sets CANONICAL_HISTORY_PRUNE_ENABLED.
    count += await pruneExpiredCanonicalBlocks(tx);
    return count;
  }, { timeout: 8000, maxWait: 1000 });
}

export class DiscoveryStorageGuard {
  mode: StorageMode = "normal";
  private nextAt = 0;
  private forcedUntil = 0;
  private pending: Promise<StorageMode> | undefined;
  constructor(private db: Db = prisma, readonly policy: StoragePolicy = discoveryStoragePolicy()) {}
  storageFull(now = Date.now()) {
    this.mode = "critical";
    this.forcedUntil = now + this.policy.fullBackoffMs;
    this.nextAt = 0;
  }
  async tick(now = new Date()): Promise<StorageMode> {
    if (this.pending) return this.pending;
    if (now.getTime() < this.nextAt) return this.mode;
    this.nextAt = now.getTime() + this.policy.cadenceMs;
    this.pending = this.maintain(now).finally(() => { this.pending = undefined; });
    return this.pending;
  }
  private async maintain(now: Date) {
    const previous = this.mode;
    try { await pruneDiscovery(this.db, now, this.policy); }
    catch (error) {
      if (isStorageFullError(error)) this.storageFull(now.getTime());
      // Retention is best effort; a busy table must not block catalog/current-state writes.
      console.warn("[discovery] bounded retention deferred", (error as Error).message?.split("\n")[0]);
    }
    try {
      const [row] = await this.db.$queryRaw<{ bytes: bigint }[]>`SELECT
        ((SELECT sum(pg_database_size(oid)) FROM pg_database) +
         (SELECT coalesce(sum(pg_relation_size(oid)),0) FROM pg_class WHERE relisshared))::bigint AS bytes`;
      this.mode = now.getTime() < this.forcedUntil ? "critical" : modeForBytes(Number(row.bytes), this.policy);
      if (this.mode !== previous) console.warn(`[discovery] storage mode=${this.mode} usedMiB=${(Number(row.bytes)/1024**2).toFixed(2)}`);
    } catch {
      // Unknown capacity is never permission to resume optional history writes.
      this.mode = "critical";
      if (previous !== "critical") console.warn("[discovery] storage capacity unavailable; optional writes paused");
    }
    return this.mode;
  }
}
export const discoveryStorage = new DiscoveryStorageGuard();
