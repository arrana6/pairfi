/**
 * Short-lived Discovery ownership for writers that are not the long-running indexer.
 * The advisory lock and the fence claim are released when the function returns.
 * A busy lock is not a license to write without an epoch.
 */
import { bindDiscoveryWriterPool, discoveryDatabaseUrl, releaseDiscoveryWriterPrisma } from "@/lib/discovery/db";
import { assertLiveProductionActivation, DISCOVERY_WRITER_CHAIN_ID } from "@/lib/discovery/writer-controls";
import { bindWriterFence, requireDiscoveryFence } from "@/lib/discovery/writer-fence";
import { WriterLockDenied, connectDedicatedWriterLock } from "@/lib/discovery/writer-lock";
import { assertDiscoveryWriterMayStart } from "@/lib/discovery/writer-startup";

export async function withDiscoveryOwnership<T>(fn: () => Promise<T>): Promise<T> {
  assertLiveProductionActivation();
  assertDiscoveryWriterMayStart();
  requireDiscoveryFence();
  const lock = await connectDedicatedWriterLock({
    databaseUrl: discoveryDatabaseUrl(),
    chainId: DISCOVERY_WRITER_CHAIN_ID,
  });
  try {
    if (lock.pool) await bindDiscoveryWriterPool(lock.pool);
    const fence = await lock.claimFence();
    return await bindWriterFence(fence, fn);
  } finally {
    await releaseDiscoveryWriterPrisma();
    await lock.release();
  }
}

export async function tryDiscoveryOwnership<T>(fn: () => Promise<T>): Promise<
  { status: "owned"; value: T } | { status: "busy" }
> {
  try {
    return { status: "owned", value: await withDiscoveryOwnership(fn) };
  } catch (err) {
    if (err instanceof WriterLockDenied && /already held/.test(err.message)) return { status: "busy" };
    throw err;
  }
}
