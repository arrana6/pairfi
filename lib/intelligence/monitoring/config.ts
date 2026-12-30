/** Monitoring worker stays off unless explicitly enabled. Never auto-start from Next.js. */

export const MONITORING_WORKER_ENABLED_ENV = "PAIRFI_MONITORING_WORKER_ENABLED";
export const DEFAULT_MONITORING_BATCH_SIZE = 10;
export const MAX_MONITORING_BATCH_SIZE = 25;
export const DEFAULT_LEASE_MS = 30_000;
export const GLOBAL_MONITORING_LEASE_ID = "pairfi-monitoring-worker";

export function monitoringWorkerEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[MONITORING_WORKER_ENABLED_ENV] === "1";
}

export function monitoringBatchSize(env: Record<string, string | undefined> = process.env): number {
  const raw = env.PAIRFI_MONITORING_WORKER_BATCH_SIZE?.trim();
  if (!raw) return DEFAULT_MONITORING_BATCH_SIZE;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) return DEFAULT_MONITORING_BATCH_SIZE;
  return Math.min(value, MAX_MONITORING_BATCH_SIZE);
}

export function monitoringLeaseMs(env: Record<string, string | undefined> = process.env): number {
  const raw = env.PAIRFI_MONITORING_WORKER_LEASE_MS?.trim();
  if (!raw) return DEFAULT_LEASE_MS;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 5_000 || value > 300_000) return DEFAULT_LEASE_MS;
  return value;
}

export function assertMonitoringWorkerMayRun(env: Record<string, string | undefined> = process.env): void {
  if (env.VERCEL === "1") {
    throw new Error("Monitoring worker cannot run inside the hosted Vercel web runtime.");
  }
  if (!monitoringWorkerEnabled(env)) {
    throw new Error(`Monitoring worker is disabled. Set ${MONITORING_WORKER_ENABLED_ENV}=1 to enable intentionally.`);
  }
}
