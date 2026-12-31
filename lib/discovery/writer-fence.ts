/**
 * Discovery writer fence.
 *
 * Authoritative commits take pg_try_advisory_xact_lock(4663, 910001) on the
 * backend that executes the transaction. PostgreSQL holds that lock until the
 * transaction ends and aborts the transaction if that backend disappears, so
 * this connection cannot COMMIT after its own disconnect. The fence row lock
 * still rejects a stale epoch. A statement that never calls this guard can
 * still commit, until the deferred commit-fence trigger is installed.
 *
 * WRITER_FENCING_MIGRATION_APPLIED is false. This module does not connect and
 * does not create the table.
 */
import { readFileSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Prisma } from "@/lib/generated/prisma/client";

import { discoveryTestDatabaseIsOverridden, prisma } from "@/lib/discovery/db";
import { DISCOVERY_WRITER_CHAIN_ID } from "./writer-controls";

export const DISCOVERY_FENCE_ROLE = "discovery-4663";
export const WRITER_FENCE_MIGRATION_VERSION = "discovery_writer_fence_v1";
export const WRITER_FENCING_MIGRATION_APPLIED = false;

export const WRITER_FENCE_CLAIM_SQL =
  "INSERT INTO discovery_writer_fence (chain_id, role, epoch, owner_pid) VALUES ($1::integer, $2::text, 1, $3::integer) " +
  "ON CONFLICT (chain_id, role) DO UPDATE SET epoch = discovery_writer_fence.epoch + 1, owner_pid = EXCLUDED.owner_pid, claimed_at = now() " +
  "RETURNING epoch";

export const DISCOVERY_FENCE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS discovery_writer_fence (
  chain_id integer NOT NULL,
  role text NOT NULL,
  epoch bigint NOT NULL,
  owner_pid integer NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, role)
);
INSERT INTO discovery_writer_fence (chain_id, role, epoch, owner_pid)
VALUES (${DISCOVERY_WRITER_CHAIN_ID}, '${DISCOVERY_FENCE_ROLE}', 0, 0)
ON CONFLICT (chain_id, role) DO NOTHING;
`.trim();

/** Fixture DDL for a disposable database that starts without the table. The v1 migration does not run this. */
export const DISCOVERY_COVERAGE_SPAN_SQL = `
CREATE TABLE IF NOT EXISTS "DiscoveryCoverageSpan" (
  "chainId" integer NOT NULL,
  "venueId" text NOT NULL,
  "fromBlock" bigint NOT NULL,
  "toBlock" bigint NOT NULL,
  "fromTime" timestamp,
  "toTime" timestamp,
  status text NOT NULL,
  swaps integer NOT NULL DEFAULT 0,
  "gapFree" boolean NOT NULL DEFAULT false,
  reason text,
  "checkedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("chainId", "venueId", "fromBlock")
);
`.trim();

const WRITER_FENCE_MIGRATION_SQL_RELATIVE = "docs/discovery/discovery-writer-fence-v1.sql";

/**
 * Webpack rewrites import.meta.url to the build-machine path. On Vercel that
 * becomes /vercel/build/docs/discovery/discovery-writer-fence-v1.sql, which is
 * not present in the serverless runtime. Prefer the packaged project-root file.
 */
function loadWriterFenceMigrationSql(): string {
  try {
    return readFileSync(join(process.cwd(), WRITER_FENCE_MIGRATION_SQL_RELATIVE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../docs/discovery/discovery-writer-fence-v1.sql"),
    "utf8",
  );
}

/** Operator artifact. Loaded from disk so the checksummed file and this constant stay the same bytes. */
export const WRITER_FENCE_MIGRATION_SQL = loadWriterFenceMigrationSql();

type MigrationQuery = (sql: string, params?: readonly unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;

/**
 * Disposable-proof helper. Sets the target GUC only after the session is already
 * on expectedDatabase. Refuses pairfi_discovery so a script cannot apply the live migration.
 */
export async function executeWriterFenceMigration(query: MigrationQuery, expectedDatabase: string): Promise<void> {
  const identity = await query("SELECT current_database() AS name");
  const name = String(identity.rows[0]?.name ?? "");
  if (name !== expectedDatabase) {
    throw new Error(`Refusing writer fence migration on ${name || "an unnamed database"}.`);
  }
  if (name === "pairfi_discovery" || expectedDatabase === "pairfi_discovery") {
    throw new Error("Refusing writer fence migration on pairfi_discovery.");
  }
  await query("SELECT set_config('dexomo.fence_migration_target', $1, false)", [expectedDatabase]);
  await query(WRITER_FENCE_MIGRATION_SQL);
}

/**
 * Live indexing, historical backfill, and catalog shards write the same
 * discovery tables. They share one advisory lock and this one fence role.
 * History cursors stay on their *-history ids. The fence does not change
 * checkpoint meaning. Two of these processes cannot hold the fence at once.
 */
export const DISCOVERY_WRITE_RULES = [
  "live indexing, backfill, and catalog shards share advisory lock (4663, 910001) and fence role discovery-4663",
  "the second process fails closed while the first session holds the lock",
  "a protected write locks the fence row in the same transaction as its commit",
  "a production write with no bound fence throws before any mutation",
  "a write whose epoch is not the current row aborts and does not commit",
  "an ownership claim waits for an in-flight protected transaction before its epoch becomes visible",
  "history venue ids stay *-history; the fence is not a checkpoint",
  "on-demand writes only after it claims this fence, and it skips the write when the lock is busy",
  "reconcile takes this fence for its whole run or it does not persist",
  "pruneDiscovery deletes swaps, candles, metrics, and liquidity only inside a transaction that locks the current fence epoch",
  "canonical history is not deleted while CANONICAL_HISTORY_PRUNE_ENABLED is false",
  "DiscoveryCoverageSpan already exists; the writer migration checks it and does not create, rewrite, or drop it",
] as const;

export class WriterFenceStale extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WriterFenceStale";
  }
}

export class WriterFenceRequired extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WriterFenceRequired";
  }
}

/** The fence epoch still matches, but its advisory-lock owner is gone. */
export class WriterSessionLost extends Error {
  constructor(message = "Discovery writer lock session no longer holds the advisory lock. Refusing the commit.") {
    super(message);
    this.name = "WriterSessionLost";
  }
}

export type WriterFence = {
  chainId: typeof DISCOVERY_WRITER_CHAIN_ID;
  role: typeof DISCOVERY_FENCE_ROLE;
  epoch: bigint;
  ownerPid: number;
};

const active = new AsyncLocalStorage<WriterFence>();
const fencedTransactions = new WeakSet<object>();
let required = false;
let disposableWrites = false;
const PRODUCTION_DATABASES = new Set(["pairfi_discovery", "pairfi", "postgres"]);
const DATABASE_URL_ENVS = ["DISCOVERY_DATABASE_URL", "DATABASE_URL", "AGENTS_DATABASE_URL", "PAIRFI_NATIVE_DATABASE_URL"] as const;

/** Explicit test authorization. Importing this constant does not allow writes. */
export const DISPOSABLE_DISCOVERY_WRITE_AUTHORIZATION = "dexomo-disposable-discovery-writes";

export function requireDiscoveryFence(): void {
  required = true;
}

export function discoveryFenceIsRequired(): boolean {
  return required;
}

export function disposableDiscoveryWritesAllowed(): boolean {
  return disposableWrites;
}

/**
 * Offline fixture escape hatch. A call is required. No production environment
 * variable turns it on. It refuses production and the production database
 * unless the caller already installed a test Prisma override.
 */
function databaseNameFromUrl(raw: string): string {
  try {
    return decodeURIComponent(new URL(raw).pathname).replace(/^\/+/, "").toLowerCase();
  } catch {
    const match = raw.match(/\/([^/?#]*)(?:[?#]|$)/);
    return decodeURIComponent(match?.[1] ?? "").toLowerCase();
  }
}

function refuseProductionDatabaseUrls(env: Record<string, string | undefined>): void {
  for (const name of DATABASE_URL_ENVS) {
    const raw = env[name]?.trim();
    if (!raw) continue;
    const database = databaseNameFromUrl(raw);
    if (PRODUCTION_DATABASES.has(database)) {
      throw new WriterFenceRequired(`Disposable Discovery writes refuse database ${database}.`);
    }
  }
}

export async function allowDisposableDiscoveryWritesForTests(authorization: string): Promise<void> {
  if (authorization !== DISPOSABLE_DISCOVERY_WRITE_AUTHORIZATION) {
    throw new WriterFenceRequired("Disposable Discovery writes require the explicit test authorization.");
  }
  if (process.env.NODE_ENV === "production" || process.env.VERCEL === "1") {
    throw new WriterFenceRequired("Disposable Discovery writes are refused in production.");
  }
  refuseProductionDatabaseUrls(process.env);
  if (discoveryTestDatabaseIsOverridden()) {
    let name = "";
    try {
      const rows = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
      name = String(rows[0]?.name ?? "").toLowerCase();
    } catch {
      throw new WriterFenceRequired("Disposable Discovery writes refuse a client that cannot prove its database name.");
    }
    if (!name || PRODUCTION_DATABASES.has(name)) {
      throw new WriterFenceRequired(`Disposable Discovery writes refuse database ${name || "an empty name"}.`);
    }
  }
  disposableWrites = true;
}

export function resetDiscoveryFenceForTests(): void {
  required = false;
  disposableWrites = false;
}

export function currentWriterFence(): WriterFence | null {
  return active.getStore() ?? null;
}

export function bindWriterFence<T>(fence: WriterFence, fn: () => Promise<T>): Promise<T> {
  return active.run(fence, fn);
}

export function assertDiscoveryFencePresent(): void {
  if (currentWriterFence()) return;
  if (disposableWrites) return;
  throw new WriterFenceRequired("Discovery writes require the current writer fence. Refusing to persist.");
}

/** Take the fence row lock when a fence is bound. Disposable fixtures may proceed without one. */
export async function guardBoundWriterFence(tx: Prisma.TransactionClient): Promise<void> {
  const fence = currentWriterFence();
  if (fence) {
    await guardWriterFence(tx, fence);
    return;
  }
  if (disposableWrites) {
    fencedTransactions.add(tx);
    return;
  }
  throw new WriterFenceRequired("Discovery writes require the current writer fence. Refusing to persist.");
}

export function transactionHoldsWriterFence(tx: object): boolean {
  return fencedTransactions.has(tx);
}

export function writerFenceFromClaim(chainId: number, ownerPid: number, epoch: bigint): WriterFence {
  if (chainId !== DISCOVERY_WRITER_CHAIN_ID) {
    throw new WriterFenceRequired(`Discovery fence refuses chain ${chainId}.`);
  }
  if (!Number.isInteger(ownerPid) || ownerPid <= 0) {
    throw new WriterFenceRequired("Discovery fence claim did not return a backend pid.");
  }
  if (epoch <= 0n) throw new WriterFenceRequired("Discovery fence epoch must advance past 0.");
  return { chainId: DISCOVERY_WRITER_CHAIN_ID, role: DISCOVERY_FENCE_ROLE, epoch, ownerPid };
}

export function parseFenceEpoch(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^[0-9]+$/.test(value)) return BigInt(value);
  throw new WriterFenceStale("Discovery fence returned a malformed epoch.");
}

/**
 * Session advisory lock object 910001. Duplicated here so this module does not
 * import the lock client. A fenced write re-reads it while holding the row lock.
 * Offline doubles that return only `epoch` are unchanged. A PostgreSQL row
 * includes `held`, and a missing owner refuses the commit.
 */
const WRITER_ADVISORY_OBJECT_ID = 910_001;

async function holdWriterCommitLock(tx: Prisma.TransactionClient): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ locked?: number | bigint | string | null }>>`
    SELECT CASE
      WHEN pg_try_advisory_xact_lock(${DISCOVERY_WRITER_CHAIN_ID}::integer, ${WRITER_ADVISORY_OBJECT_ID}::integer)
      THEN 1 ELSE 0
    END AS locked`;
  const row = rows[0];
  if (!row || !Object.prototype.hasOwnProperty.call(row, "locked")) return;
  if (Number(row.locked) !== 1) throw new WriterSessionLost();
}

export async function guardWriterFence(tx: Prisma.TransactionClient, fence: WriterFence): Promise<void> {
  await holdWriterCommitLock(tx);
  const rows = await tx.$queryRaw<Array<{ epoch: bigint | number | string; held?: number | bigint | string | null }>>`
    SELECT epoch,
      (
        SELECT COUNT(*)::int
        FROM pg_locks
        WHERE locktype = 'advisory'
          AND classid = discovery_writer_fence.chain_id
          AND objid = ${WRITER_ADVISORY_OBJECT_ID}
          AND objsubid = 2
          AND pid = discovery_writer_fence.owner_pid
          AND granted = true
      ) AS held
    FROM discovery_writer_fence
    WHERE chain_id = ${fence.chainId} AND role = ${fence.role}
    FOR UPDATE`;
  const row = rows[0];
  const seen = row ? parseFenceEpoch(row.epoch) : null;
  if (seen == null || seen !== fence.epoch) {
    throw new WriterFenceStale(
      `Discovery fence epoch ${seen?.toString() ?? "missing"} is not the claimed ${fence.epoch.toString()}. Refusing the commit.`,
    );
  }
  if (row.held != null && Number(row.held) < 1) {
    throw new WriterSessionLost();
  }
  fencedTransactions.add(tx);
}

/**
 * In-process model of one row lock. It is not PostgreSQL.
 * claim() and begin() take the row exclusively. A claim that starts while a
 * protected transaction holds the row cannot publish its epoch until that
 * transaction commits or aborts.
 */
export class MemoryFenceTable {
  epoch = 0n;
  owner = "";
  private holder: string | null = null;
  private waiters: Array<() => void> = [];

  private async lock(id: string): Promise<void> {
    if (this.holder == null) {
      this.holder = id;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.holder = id;
        resolve();
      });
    });
  }

  private unlock(id: string): void {
    if (this.holder !== id) throw new Error(`fence row is not held by ${id}`);
    const next = this.waiters.shift();
    if (next) next();
    else this.holder = null;
  }

  async claim(owner: string): Promise<bigint> {
    const id = `claim:${owner}:${this.epoch.toString()}`;
    await this.lock(id);
    this.epoch += 1n;
    this.owner = owner;
    const claimed = this.epoch;
    this.unlock(id);
    return claimed;
  }

  async begin(owner: string, expected: bigint): Promise<{ commit: () => Promise<void> } | "stale"> {
    const id = `write:${owner}:${expected.toString()}`;
    await this.lock(id);
    if (this.epoch !== expected) {
      this.unlock(id);
      return "stale";
    }
    let settled = false;
    return {
      commit: async () => {
        if (settled) return;
        settled = true;
        if (this.epoch !== expected) {
          this.unlock(id);
          throw new WriterFenceStale("Discovery fence changed before commit.");
        }
        this.unlock(id);
      },
    };
  }
}
