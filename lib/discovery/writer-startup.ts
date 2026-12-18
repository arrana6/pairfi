/**
 * Single Discovery writer startup.
 * Chain identity and the migration flag are checked before any RPC client
 * or database connection. The flag stays false until a separate approval.
 */
import { bindDiscoveryWriterPool, discoveryDatabaseUrl, releaseDiscoveryWriterPrisma } from "@/lib/discovery/db";
import {
  assertLiveProductionActivation,
  assertWriterChainEnv,
  DISCOVERY_WRITER_CHAIN_ID,
  WriterConfigError,
} from "@/lib/discovery/writer-controls";
import {
  WRITER_FENCING_MIGRATION_APPLIED,
  WriterFenceRequired,
  bindWriterFence,
  requireDiscoveryFence,
} from "@/lib/discovery/writer-fence";
import {
  bindWriterLockLifecycle,
  connectDedicatedWriterLock,
  type SessionLockHandle,
} from "@/lib/discovery/writer-lock";
import {
  classifyMetricCursorFailure,
  rejectCallerMetricCursor,
  rejectCallerMetricCursorPreflight,
  verifyDiscoveryMetricCursor,
  type MetricCursorQuery,
} from "@/lib/discovery/activation-readiness";

export function assertDiscoveryWriterMayStart(applied: boolean = WRITER_FENCING_MIGRATION_APPLIED): void {
  if (applied !== true) {
    throw new WriterFenceRequired(
      "WRITER_FENCING_MIGRATION_APPLIED is false. Refusing to construct a chain RPC client or open the discovery database.",
    );
  }
}

export type DiscoveryWriterConnect = typeof connectDedicatedWriterLock;

export async function runReadOnlyMetricCursorPreflight(client: MetricCursorQuery): Promise<void> {
  await verifyDiscoveryMetricCursor(client);
}

type MetricCursorSession = MetricCursorQuery & { end?: () => Promise<void> };

async function probeMetricCursorSession(connect: () => Promise<MetricCursorSession>): Promise<void> {
  let client: MetricCursorSession;
  try {
    client = await connect();
  } catch (error) {
    throw classifyMetricCursorFailure(error);
  }
  try {
    await runReadOnlyMetricCursorPreflight(client);
  } finally {
    await client.end?.()?.catch?.(() => undefined);
  }
}

/**
 * Disposable PostgreSQL tests only. Production boot does not call this and
 * cannot pass a session in its place.
 */
export async function verifyDisposableMetricCursor(connect: () => Promise<MetricCursorSession>): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Disposable DiscoveryMetricCursor verification is refused in production.");
  }
  await probeMetricCursorSession(connect);
}

async function defaultMetricCursorPreflight(): Promise<void> {
  const { Client } = await import("pg");
  const client = new Client({
    connectionString: discoveryDatabaseUrl(),
    connectionTimeoutMillis: 4_000,
    statement_timeout: 3_000,
    application_name: "dexomo-metric-cursor-preflight",
  });
  await probeMetricCursorSession(async () => {
    await client.connect();
    return client;
  });
}

function refuseSubstitutedMetricCursorProbe(hooks: object): void {
  rejectCallerMetricCursor(hooks);
  rejectCallerMetricCursorPreflight(hooks);
}

/**
 * Disposable tests only. Production boot does not call this.
 * A true pair here does not claim a fence, open a database, or construct RPC.
 */
export function assertProductionWriterGatesForTests(fencingApplied: boolean, activationApproved: boolean): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Disposable Discovery writer gate checks are refused in production.");
  }
  if (fencingApplied !== true || activationApproved !== true) {
    throw new WriterConfigError(
      "Discovery writer startup requires WRITER_FENCING_MIGRATION_APPLIED and LIVE_PRODUCTION_ACTIVATION_APPROVED. Refusing before fence, database, and RPC.",
    );
  }
}

export async function confirmDiscoveryMetricCursor(
  hooks: object = {},
  applied: boolean = WRITER_FENCING_MIGRATION_APPLIED,
): Promise<void> {
  assertDiscoveryWriterMayStart(applied);
  refuseSubstitutedMetricCursorProbe(hooks);
  await defaultMetricCursorPreflight();
}

export async function bootDiscoveryWriter<T>(
  run: (lock: SessionLockHandle) => Promise<T>,
  hooks: { connect?: DiscoveryWriterConnect } = {},
): Promise<T> {
  assertWriterChainEnv(process.env);
  assertLiveProductionActivation();
  await confirmDiscoveryMetricCursor(hooks);
  requireDiscoveryFence();
  const databaseUrl = discoveryDatabaseUrl();
  const connect = hooks.connect ?? connectDedicatedWriterLock;
  const writerLock = await connect({ databaseUrl, chainId: DISCOVERY_WRITER_CHAIN_ID });
  const releaseWriterLock = bindWriterLockLifecycle(writerLock);
  try {
    if (writerLock.pool) await bindDiscoveryWriterPool(writerLock.pool);
    const fence = await writerLock.claimFence();
    return await bindWriterFence(fence, () => run(writerLock));
  } finally {
    await releaseDiscoveryWriterPrisma();
    await releaseWriterLock();
  }
}
