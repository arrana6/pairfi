import { intelligenceDatabaseUrl, resolveInvestigationStore } from "../evidence/database";
import type { InvestigationStore, SqlExecutor } from "../evidence/store";
import { assertResearchSurface, intelligenceCapabilities } from "../evidence/security";
import {
  assertMonitoringWorkerMayRun,
  monitoringBatchSize,
  monitoringLeaseMs,
  monitoringWorkerEnabled,
} from "./config";
import { runMonitoringEvaluationBatch } from "./batch";
import { createSqlEvaluationStore, type EvaluationStore } from "./evaluations";
import { createSqlMonitoringLeaseStore, type LeaseStore } from "./lease";
import { createMonitoringSqlExecutor } from "./sql";

export interface MonitoringWorkerDeps {
  nowMs?: () => number;
  env?: Record<string, string | undefined>;
  lease?: LeaseStore;
  evaluations?: EvaluationStore;
  store?: InvestigationStore;
  workerId?: string;
  sql?: SqlExecutor;
}

export interface MonitoringWorkerTickResult {
  ran: boolean;
  reason?: string;
  leaseAcquired?: boolean;
  batch?: Awaited<ReturnType<typeof runMonitoringEvaluationBatch>>;
}

export function createMonitoringWorker(deps: MonitoringWorkerDeps = {}) {
  assertResearchSurface(intelligenceCapabilities);
  const env = deps.env ?? process.env;
  const workerId = deps.workerId ?? `monitoring-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  const nowMs = deps.nowMs ?? Date.now;

  return {
    workerId,
    enabled() {
      return monitoringWorkerEnabled(env);
    },
    async tick(): Promise<MonitoringWorkerTickResult> {
      try {
        assertMonitoringWorkerMayRun(env);
      } catch (error) {
        return { ran: false, reason: error instanceof Error ? error.message : "Worker disabled." };
      }

      // Resolve local Evidence DB only. Never Discovery/Native. Never open under VERCEL=1.
      intelligenceDatabaseUrl(env);

      const sql = deps.sql ?? (deps.lease && deps.evaluations ? null : createMonitoringSqlExecutor(env));
      const lease = deps.lease ?? createSqlMonitoringLeaseStore(sql!);
      const evaluations = deps.evaluations ?? createSqlEvaluationStore(sql!);
      const store = deps.store ?? (await resolveInvestigationStore(env));
      const batchSize = monitoringBatchSize(env);
      const leaseMs = monitoringLeaseMs(env);
      const acquired = await lease.tryAcquire({ workerId, nowMs: nowMs(), leaseMs, batchSize });
      if (!acquired) return { ran: false, reason: "Lease held by another worker.", leaseAcquired: false };

      try {
        const batch = await runMonitoringEvaluationBatch({
          nowMs: nowMs(),
          limit: batchSize,
          evaluations,
          rules: {
            async getRule(ownerId, ruleId) {
              return store.getRule(ownerId, ruleId);
            },
          },
          investigations: {
            async getReport(ownerId, investigationId) {
              const record = await store.get(ownerId, investigationId);
              return record?.report ?? null;
            },
          },
        });
        await lease.heartbeat({ workerId, nowMs: nowMs(), leaseMs });
        return { ran: true, leaseAcquired: true, batch };
      } finally {
        await lease.release({ workerId, nowMs: nowMs() });
      }
    },
  };
}

/** Check-config mode: validates gate + URL shape; does not start polling and does not open a pool. */
export function checkMonitoringWorkerConfig(env: Record<string, string | undefined> = process.env): {
  enabled: boolean;
  urlOk: boolean;
  message: string;
} {
  const enabled = monitoringWorkerEnabled(env);
  let urlOk = false;
  try {
    intelligenceDatabaseUrl(env);
    urlOk = true;
  } catch {
    urlOk = false;
  }
  if (env.VERCEL === "1") {
    return { enabled: false, urlOk: false, message: "Worker isolation configuration: PASS (hosted web runtime refused; no worker started)" };
  }
  if (!enabled) {
    return { enabled: false, urlOk, message: "Worker isolation configuration: PASS (disabled by default; no worker started)" };
  }
  if (!urlOk) {
    return { enabled: true, urlOk: false, message: "Worker isolation configuration: FAIL (enabled but Evidence URL invalid)" };
  }
  return { enabled: true, urlOk: true, message: "Worker isolation configuration: PASS (enabled; no worker started in check-config)" };
}
