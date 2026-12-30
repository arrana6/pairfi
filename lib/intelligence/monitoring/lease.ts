import type { SqlExecutor } from "../evidence/store";
import { GLOBAL_MONITORING_LEASE_ID } from "./config";

export interface MonitoringLease {
  id: string;
  workerId: string;
  leaseUntilMs: number;
  batchSize: number;
}

export interface LeaseStore {
  tryAcquire(input: { workerId: string; nowMs: number; leaseMs: number; batchSize: number }): Promise<MonitoringLease | null>;
  heartbeat(input: { workerId: string; nowMs: number; leaseMs: number }): Promise<boolean>;
  release(input: { workerId: string; nowMs: number }): Promise<void>;
}

export function createSqlMonitoringLeaseStore(db: SqlExecutor, leaseId = GLOBAL_MONITORING_LEASE_ID): LeaseStore {
  return {
    async tryAcquire({ workerId, nowMs, leaseMs, batchSize }) {
      const until = new Date(nowMs + leaseMs).toISOString();
      const nowIso = new Date(nowMs).toISOString();
      await db.execute(
        `INSERT INTO "MarketMonitoringWorkerLease" ("id","workerId","leaseUntil","batchSize","updatedAt")
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT ("id") DO NOTHING`,
        [leaseId, workerId, until, batchSize, nowIso],
      );
      const rows = await db.query<{ id: string; workerId: string; leaseUntil: string; batchSize: number }>(
        `UPDATE "MarketMonitoringWorkerLease"
         SET "workerId" = $2, "leaseUntil" = $3, "batchSize" = $4, "updatedAt" = $5
         WHERE "id" = $1 AND ("leaseUntil" <= $5::timestamptz OR "workerId" = $2)
         RETURNING "id", "workerId", "leaseUntil"::text AS "leaseUntil", "batchSize"`,
        [leaseId, workerId, until, batchSize, nowIso],
      );
      const row = rows[0];
      if (!row) return null;
      return { id: row.id, workerId: row.workerId, leaseUntilMs: Date.parse(row.leaseUntil), batchSize: row.batchSize };
    },
    async heartbeat({ workerId, nowMs, leaseMs }) {
      const until = new Date(nowMs + leaseMs).toISOString();
      const nowIso = new Date(nowMs).toISOString();
      const rows = await db.query<{ id: string }>(
        `UPDATE "MarketMonitoringWorkerLease"
         SET "leaseUntil" = $3, "updatedAt" = $4
         WHERE "id" = $1 AND "workerId" = $2 AND "leaseUntil" > $4::timestamptz
         RETURNING "id"`,
        [leaseId, workerId, until, nowIso],
      );
      return rows.length > 0;
    },
    async release({ workerId, nowMs }) {
      const nowIso = new Date(nowMs).toISOString();
      await db.execute(
        `UPDATE "MarketMonitoringWorkerLease"
         SET "leaseUntil" = $3, "updatedAt" = $3
         WHERE "id" = $1 AND "workerId" = $2`,
        [leaseId, workerId, nowIso],
      );
    },
  };
}

/** In-memory lease for offline tests. Mimics exclusive ownership + expiry. */
export function createMemoryMonitoringLeaseStore(leaseId = GLOBAL_MONITORING_LEASE_ID): LeaseStore & { state: MonitoringLease | null } {
  const store = {
    state: null as MonitoringLease | null,
    async tryAcquire({ workerId, nowMs, leaseMs, batchSize }: { workerId: string; nowMs: number; leaseMs: number; batchSize: number }) {
      if (store.state && store.state.leaseUntilMs > nowMs && store.state.workerId !== workerId) return null;
      store.state = { id: leaseId, workerId, leaseUntilMs: nowMs + leaseMs, batchSize };
      return { ...store.state };
    },
    async heartbeat({ workerId, nowMs, leaseMs }: { workerId: string; nowMs: number; leaseMs: number }) {
      if (!store.state || store.state.workerId !== workerId || store.state.leaseUntilMs <= nowMs) return false;
      store.state = { ...store.state, leaseUntilMs: nowMs + leaseMs };
      return true;
    },
    async release({ workerId, nowMs }: { workerId: string; nowMs: number }) {
      if (store.state?.workerId === workerId) store.state = { ...store.state, leaseUntilMs: nowMs };
    },
  };
  return store;
}
