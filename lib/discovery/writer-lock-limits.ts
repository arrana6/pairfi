/**
 * Writer-lock limits that local code can state without opening PostgreSQL.
 *
 * The fence protocol lives in writer-fence.ts. Gate D4 proved it on a
 * disposable cluster that was removed. pairfi_discovery still has no fence
 * table. A transaction that does not take the fence row lock can still commit
 * after the advisory lock session dies.
 * SIGKILL cannot run the unlock handler. PostgreSQL drops the session lock
 * only after it notices the backend is gone.
 */
export { WRITER_FENCING_MIGRATION_APPLIED } from "./writer-fence";

export const WRITER_LOCK_GAPS = [
  "discovery_writer_fence is not on pairfi_discovery; disposable proof clusters are removed after each run",
  "publishDiscoveryHead is disabled because the native checkpoint has no monotonic publication version and lives on another database",
  "a transaction that never calls guardWriterFence can still commit after the advisory lock session dies",
  "direct SQL on another backend can still commit until docs/discovery/discovery-writer-commit-fence-v1.sql is applied; that migration is not applied",
  "discoveryDatabaseUrl refuses dexomo_writer_lock_test, so the writer process cannot be pointed at the disposable database",
  "SIGKILL release timing was measured only on a local disposable cluster",
] as const;

export const WRITER_FENCING_PROPOSAL =
  "Apply lib/discovery/writer-fence.ts WRITER_FENCE_MIGRATION_SQL only to dexomo_writer_lock_test after founder approval. Do not apply it to pairfi_discovery.";
