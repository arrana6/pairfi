/**
 * Single Discovery writer startup.
 * Chain identity and the migration flag are checked before any RPC client
 * or database connection. The flag stays false until a separate approval.
 */
import { discoveryDatabaseUrl } from "@/lib/discovery/db";
import { assertWriterChainEnv, DISCOVERY_WRITER_CHAIN_ID } from "@/lib/discovery/writer-controls";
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
import { assertMetricCursorConfirmed } from "@/lib/discovery/activation-readiness";

export function assertDiscoveryWriterMayStart(applied: boolean = WRITER_FENCING_MIGRATION_APPLIED): void {
  if (applied !== true) {
    throw new WriterFenceRequired(
      "WRITER_FENCING_MIGRATION_APPLIED is false. Refusing to construct a chain RPC client or open the discovery database.",
    );
  }
}

export type DiscoveryWriterConnect = typeof connectDedicatedWriterLock;

export async function bootDiscoveryWriter<T>(
  run: (lock: SessionLockHandle) => Promise<T>,
  hooks: { connect?: DiscoveryWriterConnect; metricCursor?: boolean } = {},
): Promise<T> {
  assertWriterChainEnv(process.env);
  assertDiscoveryWriterMayStart();
  assertMetricCursorConfirmed(hooks.metricCursor);
  requireDiscoveryFence();
  const databaseUrl = discoveryDatabaseUrl();
  const connect = hooks.connect ?? connectDedicatedWriterLock;
  const writerLock = await connect({ databaseUrl, chainId: DISCOVERY_WRITER_CHAIN_ID });
  const releaseWriterLock = bindWriterLockLifecycle(writerLock);
  try {
    const fence = await writerLock.claimFence();
    return await bindWriterFence(fence, () => run(writerLock));
  } finally {
    await releaseWriterLock();
  }
}
