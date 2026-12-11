/**
 * Plan for a disposable PostgreSQL 16 lock test.
 * Importing this module does not connect, create a database, or start Docker.
 */
export const DISPOSABLE_LOCK_DATABASE = "dexomo_writer_lock_test";

export const FORBIDDEN_LOCK_DATABASES = [
  "pairfi_discovery",
  "pairfi_agents",
  "pairfi_discovery_old_20261130_105032z",
  "postgres",
] as const;

export const LOCK_TEST_APPROVAL_ENV = "DISCOVERY_WRITER_LOCK_PG16_TEST";
export const LOCK_TEST_APPROVAL_VALUE = "approved";

export type LockTestStep =
  | "client_a_acquires"
  | "client_b_rejected"
  | "client_a_releases"
  | "client_b_acquires"
  | "client_a_disconnects"
  | "lock_absent_after_terminated_session"
  | "pg_locks_shows_classid_objid_objsubid_2"
  | "concurrent_attempts_have_one_holder"
  | "lost_lock_stops_the_owner"
  | "stale_writer_transaction_is_observed_not_fixed"
  | "fence_claim_waits_for_in_flight_write"
  | "stale_epoch_write_aborts"
  | "backfill_and_live_share_one_fence"
  | "database_name_is_the_disposable_database"
  | "cleanup_drops_only_the_disposable_database";

export const LOCK_TEST_STEPS: readonly LockTestStep[] = [
  "client_a_acquires",
  "client_b_rejected",
  "client_a_releases",
  "client_b_acquires",
  "client_a_disconnects",
  "lock_absent_after_terminated_session",
  "pg_locks_shows_classid_objid_objsubid_2",
  "concurrent_attempts_have_one_holder",
  "lost_lock_stops_the_owner",
  "stale_writer_transaction_is_observed_not_fixed",
  "fence_claim_waits_for_in_flight_write",
  "stale_epoch_write_aborts",
  "backfill_and_live_share_one_fence",
  "database_name_is_the_disposable_database",
  "cleanup_drops_only_the_disposable_database",
];

export function assertDisposableLockDatabase(name: string): { ok: true } | { ok: false; reason: string } {
  const bare = name.trim();
  if ((FORBIDDEN_LOCK_DATABASES as readonly string[]).includes(bare) || /pairfi/i.test(bare)) {
    return { ok: false, reason: `Refusing database ${bare}.` };
  }
  if (bare !== DISPOSABLE_LOCK_DATABASE) {
    return { ok: false, reason: `Lock integration requires database ${DISPOSABLE_LOCK_DATABASE}.` };
  }
  return { ok: true };
}

export function databaseNameFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
    return name || null;
  } catch {
    return null;
  }
}

export type LockTestEnv = { [name: string]: string | undefined };

export function assertLockTestApproved(env: LockTestEnv): { ok: true } | { ok: false; reason: string } {
  if (env[LOCK_TEST_APPROVAL_ENV] !== LOCK_TEST_APPROVAL_VALUE) {
    return { ok: false, reason: "PostgreSQL 16 lock test is not approved. No connection was opened." };
  }
  const url = env.DISCOVERY_WRITER_LOCK_TEST_URL;
  if (!url) return { ok: false, reason: "Disposable database URL is missing. No connection was opened." };
  const name = databaseNameFromUrl(url);
  if (!name) return { ok: false, reason: "Disposable database URL is invalid. No connection was opened." };
  return assertDisposableLockDatabase(name);
}
