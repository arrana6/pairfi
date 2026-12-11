/**
 * Process-lifetime Discovery writer lock.
 *
 * PostgreSQL session advisory locks are held until unlock or until this
 * dedicated connection closes. They are not transaction locks.
 * Checkpoint code keeps pg_try_advisory_xact_lock(4663, 512) and
 * pg_advisory_xact_lock(hashtext(cursor id)). This module never takes those keys.
 *
 * A crashed process releases the lock only when PostgreSQL observes the
 * dedicated session is gone. SIGKILL cannot run the unlock handler.
 * The Prisma checkpoint uses another connection. A fenced write locks the
 * epoch row in that transaction. An unfenced write can still commit after
 * the lock session dies. See writer-fence.ts.
 * The live indexer, backfill, and shard claim this lock before writing.
 */
import { Client } from "pg";

import { DISCOVERY_WRITER_CHAIN_ID } from "./writer-controls";
import {
  DISCOVERY_FENCE_ROLE,
  parseFenceEpoch,
  WRITER_FENCE_CLAIM_SQL,
  writerFenceFromClaim,
  type WriterFence,
} from "./writer-fence";

/** Distinct from the storage checkpoint xact lock object id 512. */
export const CHECKPOINT_STORAGE_LOCK_OBJECT_ID = 512;
export const WRITER_LOCK_CLASS_ID = DISCOVERY_WRITER_CHAIN_ID;
export const WRITER_LOCK_OBJECT_ID = 910_001;

export const WRITER_LOCK_TRY_SQL = "SELECT pg_try_advisory_lock($1::integer, $2::integer) AS locked";
export const WRITER_LOCK_UNLOCK_SQL = "SELECT pg_advisory_unlock($1::integer, $2::integer) AS unlocked";
export const WRITER_LOCK_PID_SQL = "SELECT pg_backend_pid() AS pid";
/**
 * PostgreSQL documents two-integer advisory locks with classid = key1,
 * objid = key2, and objsubid = 2. A bigint lock uses objsubid = 1.
 * This filter matched PostgreSQL 16.15 on the disposable database dexomo_writer_lock_test:
 * classid 4663, objid 910001, objsubid 2. It has not been executed on pairfi_discovery.
 */
export const WRITER_LOCK_HELD_SQL =
  "SELECT COUNT(*)::int AS held FROM pg_locks WHERE locktype = 'advisory' AND classid = $1::integer AND objid = $2::integer AND objsubid = 2 AND pid = $3::integer AND granted = true";

export class WriterLockDenied extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WriterLockDenied";
  }
}

export class WriterLockLost extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WriterLockLost";
  }
}

export type WriterLockKeys = { classId: number; objectId: number };

export function writerLockKeys(chainId: number): WriterLockKeys {
  if (chainId !== DISCOVERY_WRITER_CHAIN_ID) {
    throw new WriterLockDenied(`Discovery writer lock refuses chain ${chainId}.`);
  }
  const keys = { classId: WRITER_LOCK_CLASS_ID, objectId: WRITER_LOCK_OBJECT_ID };
  assertWriterLockKeys(keys);
  return keys;
}

export function assertWriterLockKeys(keys: WriterLockKeys): void {
  if (keys.objectId === CHECKPOINT_STORAGE_LOCK_OBJECT_ID) {
    throw new WriterLockDenied("Discovery writer lock collided with the checkpoint storage lock.");
  }
  if (keys.classId !== WRITER_LOCK_CLASS_ID || keys.objectId !== WRITER_LOCK_OBJECT_ID) {
    throw new WriterLockDenied("Discovery writer lock key mismatch.");
  }
}

export function sanitizeDbMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : "database error";
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://redacted");
}

export interface DedicatedQueryClient {
  query(sql: string, params?: readonly unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
  on(event: "error" | "end", listener: (err?: unknown) => void): void;
  end(): Promise<void>;
}

type LockRow = { locked?: unknown; unlocked?: unknown; pid?: unknown; held?: unknown; epoch?: unknown };

function row<T extends LockRow>(result: { rows: Array<Record<string, unknown>> }): T {
  return (result.rows[0] ?? {}) as T;
}

export type SessionLockHandle = {
  readonly keys: WriterLockKeys;
  readonly backendPid: number;
  assertHeld(): Promise<void>;
  /** Increments the shared fence on this same connection. The table must already exist. */
  claimFence(): Promise<WriterFence>;
  release(): Promise<void>;
};

export async function acquireWriterLockOnClient(
  client: DedicatedQueryClient,
  keys: WriterLockKeys,
): Promise<SessionLockHandle> {
  assertWriterLockKeys(keys);
  let lost = false;
  let released = false;
  let backendPid = 0;

  const fail = (error: Error): never => {
    lost = true;
    throw error;
  };

  client.on("error", () => {
    lost = true;
  });
  client.on("end", () => {
    lost = true;
  });

  const attempt = await client.query(WRITER_LOCK_TRY_SQL, [keys.classId, keys.objectId]);
  if (row(attempt).locked !== true) {
    fail(new WriterLockDenied(
      "Discovery writer lock is already held for chain 4663 on this database. Refusing to start.",
    ));
  }

  const pid = await client.query(WRITER_LOCK_PID_SQL);
  const parsedPid = Number(row(pid).pid);
  if (!Number.isInteger(parsedPid) || parsedPid <= 0) {
    await client.query(WRITER_LOCK_UNLOCK_SQL, [keys.classId, keys.objectId]).catch(() => undefined);
    fail(new WriterLockLost("Discovery writer lock did not observe a dedicated backend pid. Refusing to start."));
  }
  backendPid = parsedPid;
  const held = await client.query(WRITER_LOCK_HELD_SQL, [keys.classId, keys.objectId, backendPid]);
  if (Number(row(held).held) !== 1) {
    await client.query(WRITER_LOCK_UNLOCK_SQL, [keys.classId, keys.objectId]).catch(() => undefined);
    fail(new WriterLockLost("Discovery writer lock was not visible on the dedicated session. Refusing to start."));
  }

  return {
    keys,
    get backendPid() {
      return backendPid;
    },
    async claimFence() {
      if (released || lost) throw new WriterLockLost("Discovery writer lock is no longer held. Refusing the fence claim.");
      const claimed = await client.query(WRITER_FENCE_CLAIM_SQL, [keys.classId, DISCOVERY_FENCE_ROLE, backendPid]);
      const epoch = parseFenceEpoch(row(claimed).epoch);
      return writerFenceFromClaim(keys.classId, backendPid, epoch);
    },
    async assertHeld() {
      if (released || lost) throw new WriterLockLost("Discovery writer lock is no longer held. Stopping.");
      try {
        const current = await client.query(WRITER_LOCK_PID_SQL);
        if (Number(row(current).pid) !== backendPid) {
          lost = true;
          throw new WriterLockLost("Discovery writer lock session changed. Stopping.");
        }
        const still = await client.query(WRITER_LOCK_HELD_SQL, [keys.classId, keys.objectId, backendPid]);
        if (Number(row(still).held) !== 1) {
          lost = true;
          throw new WriterLockLost("Discovery writer lock is no longer granted on this session. Stopping.");
        }
      } catch (err) {
        lost = true;
        if (err instanceof WriterLockLost) throw err;
        throw new WriterLockLost(`Discovery writer lock check failed. Stopping. ${sanitizeDbMessage(err)}`);
      }
    },
    async release() {
      if (released) return;
      released = true;
      if (lost) {
        await client.end().catch(() => undefined);
        return;
      }
      const unlocked = await client.query(WRITER_LOCK_UNLOCK_SQL, [keys.classId, keys.objectId]);
      await client.end().catch(() => undefined);
      lost = true;
      if (row(unlocked).unlocked !== true) {
        throw new WriterLockLost("Discovery writer lock unlock did not confirm release.");
      }
    },
  };
}

export async function connectDedicatedWriterLock(input: {
  databaseUrl: string;
  chainId: number;
}): Promise<SessionLockHandle> {
  const keys = writerLockKeys(input.chainId);
  const client = new Client({
    connectionString: input.databaseUrl,
    application_name: "dexomo-discovery-writer-lock",
    keepAlive: true,
  });
  try {
    await client.connect();
    return await acquireWriterLockOnClient(client, keys);
  } catch (err) {
    await client.end().catch(() => undefined);
    if (err instanceof WriterLockDenied || err instanceof WriterLockLost) throw err;
    throw new WriterLockDenied(
      `Discovery writer lock connection failed. Refusing to start. ${sanitizeDbMessage(err)}`,
    );
  }
}

export function bindWriterLockLifecycle(
  lock: Pick<SessionLockHandle, "release">,
  signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"],
): () => Promise<void> {
  let pending: Promise<void> | null = null;
  const release = () => {
    if (!pending) pending = lock.release();
    return pending;
  };
  const onSignal = () => {
    void release().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  for (const signal of signals) process.once(signal, onSignal);
  return async () => {
    for (const signal of signals) process.off(signal, onSignal);
    await release();
  };
}

/**
 * In-process stand-in for two OS processes sharing one database lock.
 * Tests use this. It does not open PostgreSQL.
 */
export class MemoryWriterLockScope {
  private owner: string | null = null;

  heldBy(): string | null {
    return this.owner;
  }

  tryAcquire(ownerId: string): MemoryWriterLock {
    if (this.owner != null) {
      throw new WriterLockDenied("Discovery writer lock is already held for chain 4663 on this database. Refusing to start.");
    }
    this.owner = ownerId;
    let lost = false;
    const scope = this;
    const markLost = () => {
      lost = true;
      if (scope.owner === ownerId) scope.owner = null;
    };
    return {
      ownerId,
      assertHeld() {
        if (lost || scope.owner !== ownerId) {
          throw new WriterLockLost("Discovery writer lock is no longer held. Stopping.");
        }
      },
      async release() {
        if (scope.owner === ownerId) scope.owner = null;
        lost = true;
      },
      disconnect: markLost,
      crash: markLost,
    };
  }
}

export type MemoryWriterLock = {
  ownerId: string;
  assertHeld(): void;
  release(): Promise<void>;
  disconnect(): void;
  crash(): void;
};
