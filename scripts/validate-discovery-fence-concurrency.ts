/**
 * PostgreSQL 16 writer-fence concurrency harness.
 *
 * The default run is offline. It does not open a socket, create a database,
 * or start the Discovery writer. The live section runs only when
 * DEXOMO_FENCE_PG16_EXECUTE=1 and DEXOMO_PROBE_DATABASE_URL names a loopback
 * dexomo_probe_ database on a port other than 5432.
 *
 * Provision an isolated cluster, then remove it. Do not point this at
 * pairfi_discovery.
 *
 *   initdb -D /tmp/dexomo-probe-fence16 --username=dexomo_probe_admin --auth=trust --locale=C --encoding=UTF8
 *   pg_ctl -D /tmp/dexomo-probe-fence16 -l /tmp/dexomo-probe-fence16/server.log -o "-p 55440 -k /tmp/dexomo-probe-fence16 -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp/dexomo-probe-fence16" start
 *   psql -h 127.0.0.1 -p 55440 -d postgres -c "CREATE ROLE dexomo_probe_fence LOGIN PASSWORD 'probe-only-secret' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;"
 *   psql -h 127.0.0.1 -p 55440 -d postgres -c "CREATE DATABASE dexomo_probe_fence16 OWNER dexomo_probe_fence;"
 *   psql -h 127.0.0.1 -p 55440 -d dexomo_probe_fence16 -c "GRANT USAGE, CREATE ON SCHEMA public TO dexomo_probe_fence;"
 *   DEXOMO_FENCE_PG16_EXECUTE=1 DEXOMO_PROBE_DATABASE_URL='postgresql://dexomo_probe_fence:probe-only-secret@127.0.0.1:55440/dexomo_probe_fence16' pnpm exec tsx scripts/validate-discovery-fence-concurrency.ts
 *   pg_ctl -D /tmp/dexomo-probe-fence16 stop -m fast
 *   rm -rf /tmp/dexomo-probe-fence16
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { commitIndexerWindow } from "../lib/discovery/indexer-window";
import { checkpointId } from "../lib/discovery/identity";
import { commitVerifiedReplayWindow, persistCheckpoint } from "../lib/discovery/persist";
import { CANONICAL_HISTORY_PRUNE_ENABLED } from "../lib/discovery/canonical-store";
import {
  DISCOVERY_FENCE_ROLE,
  DISCOVERY_FENCE_TABLE_SQL,
  WRITER_FENCE_CLAIM_SQL,
  WRITER_FENCING_MIGRATION_APPLIED,
  WriterFenceRequired,
  WriterFenceStale,
  bindWriterFence,
  guardWriterFence,
  parseFenceEpoch,
  writerFenceFromClaim,
  type WriterFence,
} from "../lib/discovery/writer-fence";
import { WRITER_LOCK_GAPS } from "../lib/discovery/writer-lock-limits";
import {
  WriterLockDenied,
  WriterLockLost,
  acquireWriterLockOnClient,
  openWriterDatabase,
} from "../lib/discovery/writer-lock";
import { DISCOVERY_WRITER_CHAIN_ID, LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { assertLoopbackServerAddress } from "./discovery-probe/run";

const EXECUTE_ENV = "DEXOMO_FENCE_PG16_EXECUTE";
const URL_ENV = "DEXOMO_PROBE_DATABASE_URL";
const PRODUCTION_ROLES = ["discovery_writer", "discovery_reader", "discovery_migrator"] as const;
const PRODUCTION_URL_ENV = ["DISCOVERY_DATABASE_URL", "DATABASE_URL", "AGENTS_DATABASE_URL", "PAIRFI_NATIVE_DATABASE_URL"] as const;
const GUARD_SQL = "SELECT epoch FROM discovery_writer_fence WHERE chain_id = $1::integer AND role = $2::text FOR UPDATE";
const WRITE_TABLE = "dexomo_probe_fence_write";

type Target = { connectionString: string; database: string; user: string; host: string; port: string };

function identity(value: string | undefined): string {
  return decodeURIComponent(value ?? "").trim();
}

export function assertFenceConcurrencyTarget(
  raw: string | undefined,
  env: Record<string, string | undefined> = {},
): Target {
  const value = raw?.trim() ?? "";
  if (!value) throw new Error(`${URL_ENV} is missing. Refusing to open a database connection.`);
  if (value.includes("#")) throw new Error("Refusing a PostgreSQL URL fragment.");
  if (value.includes("?")) throw new Error("Refusing PostgreSQL URL query parameters.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${URL_ENV} is malformed. Refusing to open a database connection.`);
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error(`${URL_ENV} must be a PostgreSQL URL.`);
  }
  const database = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  if (/pairfi/i.test(database) || database === "postgres") {
    throw new Error(`Refusing database ${database || "an empty name"}.`);
  }
  if (!/^dexomo_probe_[a-z0-9_]+$/.test(database)) {
    throw new Error(`Refusing database ${database}. The fence test requires a dexomo_probe_ database.`);
  }
  const user = identity(url.username);
  const password = identity(url.password);
  if (!user || !password) throw new Error(`${URL_ENV} is missing credentials. Refusing to open a database connection.`);
  if (PRODUCTION_ROLES.includes(user as (typeof PRODUCTION_ROLES)[number]) || !user.startsWith("dexomo_probe_")) {
    throw new Error("Refusing the database role. The fence test requires a dedicated dexomo_probe_ role.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host !== "127.0.0.1" && host !== "::1") {
    throw new Error(`Refusing database host ${host || "an empty host"}. The fence test only opens loopback TCP.`);
  }
  if (!url.port) throw new Error("Refusing an omitted port.");
  if (url.port === "5432") throw new Error("Refusing port 5432. The fence test uses a dedicated loopback port.");
  if (value.includes("%")) throw new Error("Refusing an encoded host, database, or separator.");
  for (const name of PRODUCTION_URL_ENV) {
    const configured = env[name]?.trim();
    if (!configured) continue;
    try {
      const production = new URL(configured);
      if (identity(production.username) === user || (identity(production.password) && identity(production.password) === password)) {
        throw new Error("Refusing production database credentials.");
      }
      const productionDatabase = decodeURIComponent(production.pathname).replace(/^\/+/, "");
      if (productionDatabase === database) throw new Error(`Refusing database ${database}.`);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Refusing")) throw error;
    }
  }
  return { connectionString: value, database, user, host, port: url.port };
}

function openClient(target: Target, applicationName: string, statementTimeoutMs: number): Client {
  return new Client({
    connectionString: target.connectionString,
    application_name: applicationName,
    connectionTimeoutMillis: 2_000,
    statement_timeout: statementTimeoutMs,
    query_timeout: statementTimeoutMs,
  });
}

async function connectClient(target: Target, applicationName: string, statementTimeoutMs = 5_000): Promise<Client> {
  const client = openClient(target, applicationName, statementTimeoutMs);
  await client.connect();
  await client.query("SELECT set_config('lock_timeout', '2000', false)");
  return client;
}

async function waitForBarrier(label: string, predicate: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Barrier ${label} was not reached. The test will not treat a timeout as success.`);
}

function blockerPids(value: unknown): number[] {
  if (Array.isArray(value)) return value.map((item) => Number(item));
  return [];
}

async function guardedInsert(
  client: Client,
  fence: WriterFence,
  id: number,
  writer: string,
  alreadyOpen = false,
): Promise<void> {
  if (!alreadyOpen) await client.query("BEGIN");
  try {
    const locked = await client.query(GUARD_SQL, [fence.chainId, fence.role]);
    const seen = locked.rows[0] ? parseFenceEpoch(locked.rows[0].epoch) : null;
    if (seen == null || seen !== fence.epoch) {
      throw new WriterFenceStale(
        `Discovery fence epoch ${seen?.toString() ?? "missing"} is not the claimed ${fence.epoch.toString()}. Refusing the commit.`,
      );
    }
    await client.query(
      `INSERT INTO ${WRITE_TABLE} (id, writer, epoch) VALUES ($1::integer, $2::text, $3::bigint)`,
      [id, writer, fence.epoch.toString()],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function prepareFixture(admin: Client, target: Target): Promise<void> {
  const identity = await admin.query("SELECT current_database() AS database, current_user AS user, current_setting('server_version_num') AS version, host(inet_server_addr()) AS address");
  const row = identity.rows[0] ?? {};
  assert.equal(row.database, target.database);
  assert.equal(row.user, target.user);
  const version = Number(row.version);
  assert.ok(version >= 160000 && version < 170000, `Refusing PostgreSQL version ${row.version}.`);
  assertLoopbackServerAddress(row.address == null ? null : String(row.address));
  const role = await admin.query("SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication FROM pg_roles WHERE rolname = current_user");
  const privileges = role.rows[0];
  assert.equal(privileges?.rolsuper, false);
  assert.equal(privileges?.rolcreatedb, false);
  assert.equal(privileges?.rolcreaterole, false);
  assert.equal(privileges?.rolreplication, false);
  await admin.query(DISCOVERY_FENCE_TABLE_SQL);
  await admin.query(
    "UPDATE discovery_writer_fence SET epoch = 0, owner_pid = 0 WHERE chain_id = $1::integer AND role = $2::text",
    [DISCOVERY_WRITER_CHAIN_ID, DISCOVERY_FENCE_ROLE],
  );
  await admin.query(`DROP TABLE IF EXISTS ${WRITE_TABLE}`);
  await admin.query(`CREATE TABLE ${WRITE_TABLE} (id integer PRIMARY KEY, writer text NOT NULL, epoch bigint NOT NULL)`);
}

async function runLive(target: Target): Promise<void> {
  const clients: Client[] = [];
  let admin: Client | undefined;
  const track = (client: Client) => {
    clients.push(client);
    return client;
  };
  try {
    const session = track(await connectClient(target, "dexomo-fence-admin"));
    admin = session;
    await prepareFixture(session, target);

    const first = track(await connectClient(target, "dexomo-fence-a"));
    const second = track(await connectClient(target, "dexomo-fence-b"));
    const [left, right] = await Promise.allSettled([
      acquireWriterLockOnClient(first, { classId: 4663, objectId: 910_001 }),
      acquireWriterLockOnClient(second, { classId: 4663, objectId: 910_001 }),
    ]);
    const acquired = [left, right].filter((result) => result.status === "fulfilled");
    const denied = [left, right].filter((result) => result.status === "rejected");
    assert.equal(acquired.length, 1);
    assert.equal(denied.length, 1);
    assert.ok(denied[0]?.status === "rejected" && denied[0].reason instanceof WriterLockDenied);
    const winner = acquired[0]?.status === "fulfilled" ? acquired[0].value : undefined;
    assert.ok(winner);
    const held = await session.query(
      "SELECT COUNT(*)::int AS held FROM pg_locks WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2 AND granted = true",
    );
    assert.equal(Number(held.rows[0]?.held), 1);
    await winner.release();

    const epochClient = track(await connectClient(target, "dexomo-fence-epoch"));
    const epochLock = await acquireWriterLockOnClient(epochClient, { classId: 4663, objectId: 910_001 });
    const epochs: bigint[] = [];
    epochs.push((await epochLock.claimFence()).epoch);
    await epochLock.release();
    const successor = track(await connectClient(target, "dexomo-fence-epoch-2"));
    const successorLock = await acquireWriterLockOnClient(successor, { classId: 4663, objectId: 910_001 });
    epochs.push((await successorLock.claimFence()).epoch);
    await successorLock.release();
    const third = track(await connectClient(target, "dexomo-fence-epoch-3"));
    const thirdLock = await acquireWriterLockOnClient(third, { classId: 4663, objectId: 910_001 });
    epochs.push((await thirdLock.claimFence()).epoch);
    await thirdLock.release();
    assert.deepEqual(epochs, [1n, 2n, 3n]);

    const writerA = track(await connectClient(target, "dexomo-fence-writer-a"));
    const lockA = await acquireWriterLockOnClient(writerA, { classId: 4663, objectId: 910_001 });
    const fenceA = await lockA.claimFence();
    assert.equal(fenceA.epoch, 4n);
    const writeA = track(await connectClient(target, "dexomo-fence-write-a"));
    const writePid = Number((await writeA.query("SELECT pg_backend_pid() AS pid")).rows[0]?.pid);
    await writeA.query("BEGIN");
    const seen = await writeA.query(GUARD_SQL, [fenceA.chainId, DISCOVERY_FENCE_ROLE]);
    assert.equal(parseFenceEpoch(seen.rows[0]?.epoch), fenceA.epoch);
    await writerA.end();
    await waitForBarrier("Writer A's advisory lock is gone", async () => {
      const heldNow = await session.query(
        "SELECT COUNT(*)::int AS held FROM pg_locks WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2 AND granted = true",
      );
      return Number(heldNow.rows[0]?.held) === 0;
    });
    const writerB = track(await connectClient(target, "dexomo-fence-writer-b", 15_000));
    await writerB.query("SELECT set_config('lock_timeout', '0', false)");
    const lockB = await acquireWriterLockOnClient(writerB, { classId: 4663, objectId: 910_001 });
    let claimB: WriterFence | undefined;
    let claimBError: unknown;
    const claimBDone = lockB.claimFence().then(
      (fence) => {
        claimB = fence;
      },
      (error) => {
        claimBError = error;
      },
    );
    await waitForBarrier("successor claim waits for the in-flight row lock", async () => {
      if (claimB || claimBError) throw new Error("The successor fence claim finished before Writer A's transaction released the row.");
      const blockers = await session.query("SELECT pg_blocking_pids($1::integer) AS blockers", [lockB.backendPid]);
      return blockerPids(blockers.rows[0]?.blockers).includes(writePid);
    });
    await writeA.query(`INSERT INTO ${WRITE_TABLE} (id, writer, epoch) VALUES (1, 'A', $1::bigint)`, [fenceA.epoch.toString()]);
    await writeA.query("COMMIT");
    await claimBDone;
    assert.equal(claimBError, undefined);
    assert.equal(claimB?.epoch, 5n);
    const committed = await session.query(`SELECT writer, epoch::text FROM ${WRITE_TABLE} WHERE id = 1`);
    assert.equal(committed.rows[0]?.writer, "A");
    assert.equal(committed.rows[0]?.epoch, "4");
    await assert.rejects(
      () => guardedInsert(writeA, fenceA, 2, "A-stale"),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    const stale = await session.query(`SELECT COUNT(*)::int AS count FROM ${WRITE_TABLE} WHERE id = 2`);
    assert.equal(Number(stale.rows[0]?.count), 0);
    const epochAfterStale = await session.query("SELECT epoch::text FROM discovery_writer_fence WHERE chain_id = 4663 AND role = $1", [DISCOVERY_FENCE_ROLE]);
    assert.equal(epochAfterStale.rows[0]?.epoch, "5");
    await lockB.release();

    const earlyA = track(await connectClient(target, "dexomo-fence-early-a"));
    const earlyLock = await acquireWriterLockOnClient(earlyA, { classId: 4663, objectId: 910_001 });
    const earlyFence = await earlyLock.claimFence();
    const earlyWrite = track(await connectClient(target, "dexomo-fence-early-write"));
    await earlyWrite.query("BEGIN");
    await earlyA.end();
    await waitForBarrier("early Writer A's advisory lock is gone", async () => {
      const heldNow = await session.query(
        "SELECT COUNT(*)::int AS held FROM pg_locks WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2 AND granted = true",
      );
      return Number(heldNow.rows[0]?.held) === 0;
    });
    const earlyB = track(await connectClient(target, "dexomo-fence-early-b"));
    const earlyLockB = await acquireWriterLockOnClient(earlyB, { classId: 4663, objectId: 910_001 });
    const earlyClaimB = await earlyLockB.claimFence();
    assert.equal(earlyClaimB.epoch, earlyFence.epoch + 1n);
    await assert.rejects(
      () => guardedInsert(earlyWrite, earlyFence, 3, "A-before-guard", true),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    const absent = await session.query(`SELECT COUNT(*)::int AS count FROM ${WRITE_TABLE} WHERE id = 3`);
    assert.equal(Number(absent.rows[0]?.count), 0);
    await earlyLockB.release();

    const crash = track(await connectClient(target, "dexomo-fence-crash"));
    const crashLock = await acquireWriterLockOnClient(crash, { classId: 4663, objectId: 910_001 });
    const crashPid = crashLock.backendPid;
    await crash.end();
    await assert.rejects(
      () => crashLock.assertHeld(),
      (error: unknown) => error instanceof WriterLockLost,
    );
    await waitForBarrier("crashed session no longer holds the advisory lock", async () => {
      const pending = await session.query(
        "SELECT COUNT(*)::int AS held FROM pg_locks WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2 AND pid = $1::integer",
        [crashPid],
      );
      return Number(pending.rows[0]?.held) === 0;
    });
    const gone = await session.query(
      "SELECT COUNT(*)::int AS held FROM pg_locks WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2 AND pid = $1::integer",
      [crashPid],
    );
    assert.equal(Number(gone.rows[0]?.held), 0);
    const replacement = track(await connectClient(target, "dexomo-fence-replacement"));
    const replacementLock = await acquireWriterLockOnClient(replacement, { classId: 4663, objectId: 910_001 });
    await replacementLock.release();

    const retryLockClient = track(await connectClient(target, "dexomo-fence-retry-lock"));
    const retryLock = await acquireWriterLockOnClient(retryLockClient, { classId: 4663, objectId: 910_001 });
    const retryFence = await retryLock.claimFence();
    const retryWrite = track(await connectClient(target, "dexomo-fence-retry"));
    await retryWrite.query("BEGIN");
    await retryWrite.query("SET LOCAL statement_timeout = '200ms'");
    await assert.rejects(() => retryWrite.query("SELECT pg_sleep(1)"), /timeout|cancel/i);
    await retryWrite.query("ROLLBACK");
    assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM ${WRITE_TABLE} WHERE id = 4`)).rows[0]?.count), 0);
    await guardedInsert(retryWrite, retryFence, 4, "retry");
    await assert.rejects(() => guardedInsert(retryWrite, retryFence, 4, "retry-again"));
    const retried = await session.query(`SELECT COUNT(*)::int AS count, max(writer) AS writer FROM ${WRITE_TABLE} WHERE id = 4`);
    assert.equal(Number(retried.rows[0]?.count), 1);
    assert.equal(retried.rows[0]?.writer, "retry");
    await retryLock.release();

    await proveProductionWrites(session, target);
    console.log("PASS live fence concurrency: one advisory holder, epochs advance, in-flight commit before successor claim, stale rollback, timeout rollback, duplicate retry rejected, disconnect releases the lock");
  } finally {
    await admin?.query(`DROP TABLE IF EXISTS ${WRITE_TABLE}`).catch(() => undefined);
    await Promise.all(clients.map(async (client) => client.end().catch(() => undefined)));
  }
}

async function proveProductionWrites(session: Client, target: Target): Promise<void> {
  await session.query(`
    DROP TABLE IF EXISTS replay_event;
    DROP TABLE IF EXISTS "DiscoveredMarket";
    DROP TABLE IF EXISTS "CanonicalBlock";
    DROP TABLE IF EXISTS "DiscoveryIndexerState";
    CREATE TABLE "DiscoveryIndexerState" (
      id text PRIMARY KEY,
      "chainId" integer NOT NULL,
      "venueId" text NOT NULL,
      "lastBlock" bigint NOT NULL,
      "safeBlock" bigint NOT NULL,
      "startBlock" bigint NOT NULL,
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      UNIQUE ("chainId", "venueId")
    );
    CREATE TABLE "CanonicalBlock" (
      projector text NOT NULL,
      "chainId" integer NOT NULL,
      number bigint NOT NULL,
      hash text NOT NULL,
      "parentHash" text NOT NULL,
      PRIMARY KEY (projector, "chainId", number)
    );
    CREATE TABLE "DiscoveredMarket" (
      id text PRIMARY KEY,
      "chainId" integer NOT NULL,
      "venueId" text NOT NULL,
      "poolId" text NOT NULL
    );
  `);
  const epochRow = await session.query<{ epoch: string; owner_pid: number }>(
    "SELECT epoch::text, owner_pid FROM discovery_writer_fence WHERE chain_id = 4663 AND role = $1",
    [DISCOVERY_FENCE_ROLE],
  );
  const epoch = BigInt(String(epochRow.rows[0]?.epoch));
  const ownerPid = Number(epochRow.rows[0]?.owner_pid);
  const checkpoint = { id: "4663:uniswap-v2", chainId: 4663, venueId: "uniswap-v2", lastBlock: 4n, safeBlock: 4n, startBlock: 1n };
  const input = {
    lockHeld: true,
    epoch,
    checkpoints: [checkpoint],
    headers: [{ number: 4n, hash: `0x${"11".repeat(32)}`, parentHash: `0x${"22".repeat(32)}` }],
    scan: { enabled: false, calls: [], blocks: [], metadata: new Map(), status: "skipped" as const, reason: null, scannedThrough: null },
    markets: [{ id: "4663:uniswap-v2:pool", venueId: "uniswap-v2", poolId: "pool" }],
  };
  await assert.rejects(
    () => commitIndexerWindow(session, input),
    (error: unknown) => error instanceof WriterLockLost,
  );
  assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM "DiscoveryIndexerState"`)).rows[0]?.count), 0);
  const locked = await session.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(4663, 910001) AS locked");
  assert.equal(locked.rows[0]?.locked, true);
  await assert.rejects(
    () => commitIndexerWindow(session, { ...input, failBeforeCommit: true }),
    /required write failed/,
  );
  assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM "CanonicalBlock"`)).rows[0]?.count), 0);
  assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM "DiscoveredMarket"`)).rows[0]?.count), 0);
  await commitIndexerWindow(session, input);
  assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState"`)).rows[0]?.last, "4");
  assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM "CanonicalBlock"`)).rows[0]?.count), 1);
  assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM "DiscoveredMarket"`)).rows[0]?.count), 1);
  await session.query("SELECT pg_advisory_unlock(4663, 910001)");
  const writer = await openWriterDatabase(target.connectionString);
  const prisma = writer.prisma;
  setDiscoveryDatabaseForTests(prisma);
  await session.query(
    "UPDATE discovery_writer_fence SET owner_pid = $1 WHERE chain_id = 4663 AND role = $2",
    [writer.lock.backendPid, DISCOVERY_FENCE_ROLE],
  );
  try {
    await assert.rejects(
      () => persistCheckpoint({ ...checkpoint, lastBlock: 9n }),
      (error: unknown) => error instanceof WriterFenceRequired,
    );
    assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState"`)).rows[0]?.last, "4");
    const fence = writerFenceFromClaim(4663, ownerPid > 0 ? ownerPid : 1, epoch);
    await bindWriterFence(fence, () => persistCheckpoint({ ...checkpoint, lastBlock: 6n }));
    assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState"`)).rows[0]?.last, "6");
    await assert.rejects(() => bindWriterFence(fence, () => prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
      await tx.discoveryIndexerState.update({ where: { id: checkpoint.id }, data: { lastBlock: 99n } });
      await tx.$executeRaw`INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash") VALUES ('discovery:4663:uniswap-v2', 4663, 99, '0x99', '0x98')`;
      await tx.$executeRaw`INSERT INTO "DiscoveredMarket" (id, "chainId", "venueId", "poolId") VALUES ('partial', 4663, 'uniswap-v2', 'partial')`;
      throw new Error("partial");
    })), /partial/);
    assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState"`)).rows[0]?.last, "6");
    assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM "CanonicalBlock" WHERE number = 99`)).rows[0]?.count), 0);
    assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM "DiscoveredMarket" WHERE id = 'partial'`)).rows[0]?.count), 0);

    await session.query(`
      CREATE TABLE replay_event (
        id text PRIMARY KEY,
        block bigint NOT NULL
      );
    `);
    const eventCheckpoint = {
      id: checkpointId(4663, "uniswap-v2-events"),
      chainId: 4663,
      venueId: "uniswap-v2-events",
      lastBlock: 10n,
      safeBlock: 10n,
      startBlock: 1n,
    };
    await bindWriterFence(fence, () => commitVerifiedReplayWindow({
      checkpoint: eventCheckpoint,
      events: [],
      canonical: [],
    }));
    assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = $1`, [eventCheckpoint.id])).rows[0]?.last, "10");
    assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0]?.last, "6");
    assert.equal((await session.query(`SELECT to_regclass('public."DiscoveryMetricCursor"') AS rel`)).rows[0]?.rel, null);

    await assert.rejects(() => bindWriterFence(fence, () => prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
      await tx.$executeRaw`INSERT INTO replay_event (id, block) VALUES ('interrupted', 11)`;
      await tx.discoveryIndexerState.update({ where: { id: eventCheckpoint.id }, data: { lastBlock: 11n } });
      throw new Error("replay interrupted");
    })), /replay interrupted/);
    assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = $1`, [eventCheckpoint.id])).rows[0]?.last, "10");
    assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM replay_event WHERE id = 'interrupted'`)).rows[0]?.count), 0);

    await bindWriterFence(fence, () => prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
      await tx.$executeRaw`INSERT INTO replay_event (id, block) VALUES ('swap-a', 10)`;
    }));
    await assert.rejects(() => bindWriterFence(fence, () => prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
      await tx.$executeRaw`INSERT INTO replay_event (id, block) VALUES ('swap-a', 10)`;
      await tx.discoveryIndexerState.update({ where: { id: eventCheckpoint.id }, data: { lastBlock: 12n } });
    })));
    assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = $1`, [eventCheckpoint.id])).rows[0]?.last, "10");
    assert.equal(Number((await session.query(`SELECT COUNT(*)::int AS count FROM replay_event`)).rows[0]?.count), 1);

    await session.query("BEGIN");
    await session.query(
      "SELECT epoch FROM discovery_writer_fence WHERE chain_id = 4663 AND role = $1 FOR UPDATE",
      [DISCOVERY_FENCE_ROLE],
    );
    await assert.rejects(() => prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('lock_timeout', '400ms', true)`;
      await guardWriterFence(tx, fence);
      await tx.discoveryIndexerState.update({ where: { id: eventCheckpoint.id }, data: { lastBlock: 13n } });
    }), /lock timeout|canceling statement/i);
    await session.query("ROLLBACK");
    assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = $1`, [eventCheckpoint.id])).rows[0]?.last, "10");

    await session.query(WRITER_FENCE_CLAIM_SQL, [4663, DISCOVERY_FENCE_ROLE, 1]);
    await assert.rejects(
      () => bindWriterFence(fence, () => commitVerifiedReplayWindow({
        checkpoint: { ...eventCheckpoint, lastBlock: 14n, safeBlock: 14n },
        events: [],
        canonical: [],
      })),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    assert.equal((await session.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = $1`, [eventCheckpoint.id])).rows[0]?.last, "10");
    console.log(`PASS live production writes on ${target.database}: unfenced checkpoint refused, advisory lock required, failed window rolled back, fenced checkpoint committed, replay rollback, duplicate, competing lock, and stale epoch held the event cursor`);
  } finally {
    setDiscoveryDatabaseForTests(null);
    await writer.release().catch(() => undefined);
    await session.query(`
      DROP TABLE IF EXISTS replay_event;
      DROP TABLE IF EXISTS "DiscoveredMarket";
      DROP TABLE IF EXISTS "CanonicalBlock";
      DROP TABLE IF EXISTS "DiscoveryIndexerState";
    `).catch(() => undefined);
  }
}

function offline(): void {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(CANONICAL_HISTORY_PRUNE_ENABLED, false);
  assert.ok(WRITER_LOCK_GAPS.some((gap) => gap.includes("never calls guardWriterFence")));
  const fenceSource = readFileSync(new URL("../lib/discovery/writer-fence.ts", import.meta.url), "utf8");
  assert.match(fenceSource, /SELECT epoch,/);
  assert.match(fenceSource, /FROM pg_locks/);
  assert.match(fenceSource, /FROM discovery_writer_fence/);
  assert.match(fenceSource, /FOR UPDATE/);
  assert.match(fenceSource, /WriterSessionLost/);
  const self = readFileSync(new URL(import.meta.url), "utf8");
  const gate = self.indexOf("Live PostgreSQL 16 section was not started");
  const liveCall = self.lastIndexOf("await runLive(");
  assert.ok(gate >= 0 && liveCall > gate);

  const valid = "postgresql://dexomo_probe_fence:probe-only-secret@127.0.0.1:55440/dexomo_probe_fence16";
  assert.throws(() => assertFenceConcurrencyTarget(undefined), /missing/);
  assert.throws(() => assertFenceConcurrencyTarget("not-a-url"), /malformed/);
  assert.throws(() => assertFenceConcurrencyTarget("postgresql://dexomo_probe_fence:probe-only-secret@127.0.0.1:55440/pairfi_discovery"), /pairfi_discovery/);
  assert.throws(() => assertFenceConcurrencyTarget("postgresql://discovery_writer:probe-only-secret@127.0.0.1:55440/dexomo_probe_fence16"), /dedicated dexomo_probe_ role/);
  assert.throws(() => assertFenceConcurrencyTarget("postgresql://dexomo_probe_fence:probe-only-secret@10.1.2.3:55440/dexomo_probe_fence16"), /10\.1\.2\.3/);
  assert.throws(() => assertFenceConcurrencyTarget("postgresql://dexomo_probe_fence@127.0.0.1:55440/dexomo_probe_fence16"), /missing credentials/);
  assert.throws(() => assertFenceConcurrencyTarget("postgresql://dexomo_probe_fence:probe-only-secret@127.0.0.1:5432/dexomo_probe_fence16"), /5432/);
  assert.throws(() => assertFenceConcurrencyTarget(`${valid}?sslmode=disable`), /query parameters/);
  assert.throws(() => assertFenceConcurrencyTarget(valid, {
    DISCOVERY_DATABASE_URL: "postgresql://discovery_writer:probe-only-secret@127.0.0.1:5432/pairfi_discovery",
  }), /production database credentials/);
  const accepted = assertFenceConcurrencyTarget(valid);
  assert.equal(accepted.database, "dexomo_probe_fence16");
  assert.equal(accepted.port, "55440");
  assert.doesNotThrow(() => assertLoopbackServerAddress("127.0.0.1"));
  assert.doesNotThrow(() => assertLoopbackServerAddress("::1"));
  assert.throws(() => assertLoopbackServerAddress("10.0.0.1"), /non-loopback/);
}

async function main(): Promise<void> {
  offline();
  if (process.env[EXECUTE_ENV] !== "1") {
    console.log("PASS fence concurrency harness is offline. Live PostgreSQL 16 section was not started.");
    return;
  }
  const target = assertFenceConcurrencyTarget(process.env[URL_ENV], process.env);
  await runLive(target);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
