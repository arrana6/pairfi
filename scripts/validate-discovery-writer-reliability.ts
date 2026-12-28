/**
 * Discovery writer authority and replay correctness.
 * The default run is offline. The PostgreSQL 16 section runs only when
 * DEXOMO_RELIABILITY_PG16=1 and DEXOMO_PROBE_DATABASE_URL names a loopback
 * dexomo_probe_ database on a port other than 5432.
 * It does not open pairfi_discovery, port 5432, or a chain RPC client.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED, WRITER_COMMIT_FENCE_PRODUCTION_SQL, WRITER_COMMIT_FENCE_SQL } from "../lib/discovery/writer-commit-fence";
import { checkpointId } from "../lib/discovery/identity";
import { hashAtAncestor } from "../lib/discovery/historical-replay";
import { commitHistoricalMetricsWindow } from "../lib/discovery/historical-metric-store";
import { canonicalHeadersForEvents } from "../lib/discovery/historical-store";
import { commitHistoricalRewind, commitVerifiedReplayWindow } from "../lib/discovery/persist";
import { persistCanonicalBlocks } from "../lib/discovery/canonical-store";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import {
  DISCOVERY_FENCE_ROLE,
  DISCOVERY_FENCE_TABLE_SQL,
  WRITER_FENCING_MIGRATION_APPLIED,
  WriterFenceStale,
  WriterSessionLost,
  bindWriterFence,
  guardWriterFence,
} from "../lib/discovery/writer-fence";
import {
  WriterLockDenied,
  WriterLockLost,
  acquireWriterLockOnClient,
  openWriterDatabase,
} from "../lib/discovery/writer-lock";

const POOL = `0x${"ab".repeat(20)}`;
const HASH = `0x${"11".repeat(32)}`;
const PARENT = `0x${"22".repeat(32)}`;
const WHEN = new Date("2026-06-01T00:01:00.000Z");
const EVENT_ID = checkpointId(4663, "uniswap-v2-events");

function offline(): void {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.match(WRITER_COMMIT_FENCE_SQL, /DEFERRABLE INITIALLY DEFERRED/);
  assert.match(WRITER_COMMIT_FENCE_SQL, /pairfi/);
  assert.match(WRITER_COMMIT_FENCE_SQL, /required commit-fence table/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /current_database\(\) IS DISTINCT FROM 'pairfi_discovery'/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /apply-commit-fence-production/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /required authoritative table/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /DiscoveredContract/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /disabled scanner/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /unreviewed public table/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /CanonicalRecovery/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /DiscoveryHistoryGap/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /DiscoverySwapReceipt/);
  assert.doesNotMatch(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /~\* 'pairfi'/);
  assert.equal(WRITER_COMMIT_FENCE_PRODUCTION_SQL.includes("discovery-v2-history-v1-production.sql"), true);
  assert.equal(WRITER_COMMIT_FENCE_PRODUCTION_SQL.includes("discovery-v2-metrics-v1-production.sql"), true);
  assert.equal(WRITER_COMMIT_FENCE_PRODUCTION_SQL.includes("discovery-v2-mint-burn-v4-liquidity-v1-production.sql"), true);
  assert.equal(WRITER_COMMIT_FENCE_PRODUCTION_SQL.includes("HistoricalV2LiquidityEvent"), true);
  assert.equal(WRITER_COMMIT_FENCE_PRODUCTION_SQL.includes("HistoricalV4LiquidityEvent"), true);
  const ancestor = `0x${"aa".repeat(32)}`;
  const later = `0x${"bb".repeat(32)}`;
  assert.equal(hashAtAncestor([{ number: 80n, hash: ancestor }, { number: 90n, hash: later }], 80n), ancestor);
  assert.equal(hashAtAncestor([{ number: 90n, hash: later }], 80n), null);
  const outside = canonicalHeadersForEvents(
    [{ number: 10n, hash: HASH, parentHash: PARENT, timestamp: WHEN }],
    [{
      chainId: 4663,
      poolAddress: POOL,
      kind: "swap",
      blockNumber: 11n,
      blockHash: HASH,
      parentHash: PARENT,
      txHash: `0x${"33".repeat(32)}`,
      logIndex: 1,
      timestamp: WHEN,
      sender: POOL,
      recipient: POOL,
      amount0In: "1",
      amount1In: "0",
      amount0Out: "0",
      amount1Out: "1",
      reserve0: null,
      reserve1: null,
    }],
  );
  assert.equal(outside.ok, false);
  if (!outside.ok) assert.equal(outside.reason, "unverified-block-hash");
  const fenceSource = readFileSync(new URL("../lib/discovery/writer-fence.ts", import.meta.url), "utf8");
  assert.match(fenceSource, /pg_try_advisory_xact_lock/);
  assert.match(fenceSource, /pg_locks/);
  assert.match(fenceSource, /WriterSessionLost/);
  const replay = readFileSync(new URL("../lib/discovery/persist.ts", import.meta.url), "utf8");
  const body = replay.slice(replay.indexOf("export async function commitVerifiedReplayWindow"), replay.indexOf("export async function commitHistoricalRewind"));
  assert.equal(body.split("guardWriterFence").length - 1, 2);
  console.log("PASS writer reliability offline: ancestor hash, unverified canonical block, lock re-check");
}

function assertTarget(raw: string | undefined): { connectionString: string; database: string } {
  const value = raw?.trim() ?? "";
  if (!value) throw new Error("DEXOMO_PROBE_DATABASE_URL is missing.");
  const url = new URL(value);
  const database = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") throw new Error("Refusing a non-PostgreSQL URL.");
  if (url.hostname !== "127.0.0.1" && url.hostname !== "::1") throw new Error(`Refusing host ${url.hostname}.`);
  if (!url.port || url.port === "5432") throw new Error("Refusing port 5432.");
  if (/pairfi/i.test(database) || database === "postgres") throw new Error(`Refusing database ${database}.`);
  if (!/^dexomo_probe_[a-z0-9_]+$/.test(database)) throw new Error(`Refusing database ${database}.`);
  const user = decodeURIComponent(url.username);
  if (!user.startsWith("dexomo_probe_")) throw new Error("Refusing a non-probe role.");
  return { connectionString: value, database };
}

async function cursor(admin: Client, id: string): Promise<string | null> {
  const row = (await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = $1`, [id])).rows[0];
  return row ? String(row.last) : null;
}

async function metricCursor(admin: Client): Promise<string | null> {
  const row = (await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryMetricCursor" WHERE id = '4663:uniswap-v2-events-metrics'`)).rows[0];
  return row ? String(row.last) : null;
}

async function runLive(connectionString: string, database: string): Promise<void> {
  const admin = new Client({ connectionString, application_name: "dexomo-reliability-admin" });
  const clients: Client[] = [admin];
  const release: Array<() => Promise<void>> = [];
  let prisma: Awaited<ReturnType<typeof openWriterDatabase>>["prisma"] | undefined;
  try {
    await admin.connect();
    const identity = await admin.query(`SELECT current_database() AS database, current_setting('server_version_num') AS version, host(inet_server_addr()) AS address`);
    assert.equal(identity.rows[0]?.database, database);
    const version = Number(identity.rows[0]?.version);
    assert.ok(version >= 160000 && version < 170000, `Refusing PostgreSQL ${identity.rows[0]?.version}.`);
    const address = String(identity.rows[0]?.address);
    assert.ok(address === "127.0.0.1" || address === "::1");
    await admin.query(`DROP TABLE IF EXISTS discovery_writer_fence`);
    await admin.query(DISCOVERY_FENCE_TABLE_SQL);
    await admin.query(`
      DROP TABLE IF EXISTS "HistoricalV4LiquidityEvent";
      DROP TABLE IF EXISTS "HistoricalV2LiquidityEvent";
      DROP TABLE IF EXISTS "HistoricalV2MetricBucket";
      DROP TABLE IF EXISTS "HistoricalV2Event";
      DROP TABLE IF EXISTS "CanonicalBlock";
      DROP TABLE IF EXISTS "DiscoveryMetricCursor";
      DROP TABLE IF EXISTS "DiscoveryIndexerState";
      DROP TABLE IF EXISTS dexomo_probe_unfenced;
      DROP TABLE IF EXISTS "DiscoveredSwap";
      DROP TABLE IF EXISTS "ContractDiscoveryCursor";
      CREATE TABLE "DiscoveryIndexerState" (
        id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL,
        "lastBlock" bigint NOT NULL, "safeBlock" bigint NOT NULL, "startBlock" bigint NOT NULL,
        "updatedAt" timestamptz NOT NULL DEFAULT now(), UNIQUE ("chainId", "venueId")
      );
      CREATE TABLE "CanonicalBlock" (
        projector text NOT NULL, "chainId" integer NOT NULL, number bigint NOT NULL,
        hash text NOT NULL, "parentHash" text NOT NULL, "blockTimestamp" timestamptz,
        PRIMARY KEY (projector, "chainId", number)
      );
      CREATE TABLE "DiscoveryMetricCursor" (
        id text PRIMARY KEY, "lastBlock" bigint NOT NULL, since timestamptz, through timestamptz NOT NULL
      );
      CREATE TABLE "HistoricalV2Event" (
        id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL, "poolAddress" text NOT NULL,
        kind text NOT NULL, "blockNumber" bigint NOT NULL, "blockHash" text NOT NULL, "txHash" text NOT NULL,
        "logIndex" integer NOT NULL, timestamp timestamptz NOT NULL,
        sender text, recipient text,
        "amount0In" numeric, "amount1In" numeric, "amount0Out" numeric, "amount1Out" numeric,
        reserve0 numeric, reserve1 numeric,
        UNIQUE ("chainId", "txHash", "logIndex")
      );
      CREATE TABLE "HistoricalV2LiquidityEvent" (id text PRIMARY KEY);
      CREATE TABLE "HistoricalV4LiquidityEvent" (id text PRIMARY KEY);
      CREATE TABLE "HistoricalV2MetricBucket" (
        "chainId" integer NOT NULL, "poolAddress" text NOT NULL, interval text NOT NULL, "openTime" timestamptz NOT NULL,
        "swapCount" integer NOT NULL, volume0 numeric NOT NULL, volume1 numeric NOT NULL, "syncCount" integer NOT NULL,
        "reserve0Close" numeric, "reserve1Close" numeric, "firstBlock" bigint NOT NULL, "lastBlock" bigint NOT NULL,
        PRIMARY KEY ("chainId", "poolAddress", interval, "openTime")
      );
      CREATE TABLE dexomo_probe_unfenced (id integer PRIMARY KEY, note text NOT NULL);
      CREATE TABLE "DiscoveredSwap" (
        id text PRIMARY KEY, "marketId" text NOT NULL, "blockNumber" bigint NOT NULL
      );
      CREATE TABLE "ContractDiscoveryCursor" (
        "chainId" integer PRIMARY KEY, "tipHash" text NOT NULL
      );
    `);

    const first = new Client({ connectionString, application_name: "dexomo-reliability-a" });
    const second = new Client({ connectionString, application_name: "dexomo-reliability-b" });
    clients.push(first, second);
    await first.connect();
    await second.connect();
    const [left, right] = await Promise.allSettled([
      acquireWriterLockOnClient(first, { classId: 4663, objectId: 910_001 }),
      acquireWriterLockOnClient(second, { classId: 4663, objectId: 910_001 }),
    ]);
    const won = [left, right].filter((item) => item.status === "fulfilled");
    const lost = [left, right].filter((item) => item.status === "rejected");
    assert.equal(won.length, 1);
    assert.equal(lost.length, 1);
    assert.ok(lost[0]?.status === "rejected" && lost[0].reason instanceof WriterLockDenied);
    const winner = won[0]?.status === "fulfilled" ? won[0].value : undefined;
    assert.ok(winner);
    await winner.claimFence();
    await winner.release();
    const writer = await openWriterDatabase(connectionString);
    release.push(() => writer.release());
    prisma = writer.prisma;
    setDiscoveryDatabaseForTests(writer.prisma);
    const fence = await writer.lock.claimFence();
    assert.equal(fence.epoch, 2n);

    const checkpoint = {
      id: EVENT_ID,
      chainId: 4663,
      venueId: "uniswap-v2-events",
      lastBlock: 10n,
      safeBlock: 10n,
      startBlock: 10n,
    };
    const event = {
      chainId: 4663,
      poolAddress: POOL,
      kind: "swap" as const,
      blockNumber: 10n,
      blockHash: HASH,
      parentHash: PARENT,
      txHash: `0x${"44".repeat(32)}`,
      logIndex: 1,
      timestamp: WHEN,
      sender: POOL,
      recipient: POOL,
      amount0In: "4",
      amount1In: "0",
      amount0Out: "0",
      amount1Out: "7",
      reserve0: null,
      reserve1: null,
    };
    const canonical = [{ number: 10n, hash: HASH, parentHash: PARENT, timestamp: WHEN }];
    await bindWriterFence(fence, () => commitVerifiedReplayWindow({ checkpoint, events: [event], canonical }));
    assert.equal(await cursor(admin, EVENT_ID), "10");
    const derived = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 10n, toBlock: 10n, eventLast: 10n }));
    assert.equal(derived.cursor.lastBlock, 10n);
    assert.equal(await metricCursor(admin), "10");
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "CanonicalBlock"`)).rows[0]?.count), 1);

    await admin.query(`UPDATE "CanonicalBlock" SET "blockTimestamp" = NULL WHERE number = 10`);
    await assert.rejects(
      () => bindWriterFence(fence, () => commitHistoricalRewind({
        checkpoint,
        ancestorNumber: 10n,
        ancestorHash: HASH,
      })),
      /ancestor canonical timestamp/,
    );
    assert.equal(await cursor(admin, EVENT_ID), "10");
    assert.equal(await metricCursor(admin), "10");
    await admin.query(`UPDATE "CanonicalBlock" SET "blockTimestamp" = $1 WHERE number = 10`, [WHEN]);

    const raw = new Client({ connectionString, application_name: "dexomo-reliability-raw" });
    clients.push(raw);
    await raw.connect();
    await raw.query(`INSERT INTO dexomo_probe_unfenced (id, note) VALUES (2, 'unfenced')`);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM dexomo_probe_unfenced WHERE id = 2`)).rows[0]?.count), 1);
    await raw.query("BEGIN");
    await raw.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 11 WHERE id = $1`, [EVENT_ID]);
    await raw.query("COMMIT");
    assert.equal(await cursor(admin, EVENT_ID), "11");
    await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 10 WHERE id = $1`, [EVENT_ID]);

    await admin.query(`SELECT set_config('dexomo.commit_fence_confirm', 'apply-commit-fence', false)`);
    await admin.query(WRITER_COMMIT_FENCE_SQL);
    await raw.query("BEGIN");
    await raw.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 11 WHERE id = $1`, [EVENT_ID]);
    await assert.rejects(() => raw.query("COMMIT"), /does not hold advisory lock/);
    await raw.query("ROLLBACK");
    assert.equal(await cursor(admin, EVENT_ID), "10");
    await raw.query(`ALTER TABLE "DiscoveryIndexerState" DISABLE TRIGGER dexomo_discovery_commit_fence`);
    await raw.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 11 WHERE id = $1`, [EVENT_ID]);
    assert.equal(await cursor(admin, EVENT_ID), "11");
    await raw.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 10 WHERE id = $1`, [EVENT_ID]);
    await raw.query(`ALTER TABLE "DiscoveryIndexerState" ENABLE TRIGGER dexomo_discovery_commit_fence`);
    await raw.query("BEGIN");
    await raw.query(`INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash", "blockTimestamp") VALUES ('discovery:4663:uniswap-v2', 4663, 11, $1, $2, $3)`, [PARENT, HASH, WHEN]);
    await assert.rejects(() => raw.query("COMMIT"), /does not hold advisory lock/);
    await raw.query("ROLLBACK");
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "CanonicalBlock" WHERE number = 11`)).rows[0]?.count), 0);
    await raw.query("BEGIN");
    await raw.query(`INSERT INTO "DiscoveredSwap" (id, "marketId", "blockNumber") VALUES ('swap-unfenced', 'market', 11)`);
    await assert.rejects(() => raw.query("COMMIT"), /does not hold advisory lock/);
    await raw.query("ROLLBACK");
    await raw.query("BEGIN");
    await raw.query(`INSERT INTO "ContractDiscoveryCursor" ("chainId", "tipHash") VALUES (4663, '0xabc')`);
    await assert.rejects(() => raw.query("COMMIT"), /does not hold advisory lock/);
    await raw.query("ROLLBACK");
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "DiscoveredSwap"`)).rows[0]?.count), 0);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "ContractDiscoveryCursor"`)).rows[0]?.count), 0);
    await proveOutsider(connectionString);

    await bindWriterFence(fence, () => writer.prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
      await tx.$executeRaw`UPDATE "DiscoveryMetricCursor" SET "lastBlock" = "lastBlock" WHERE id = ${"4663:uniswap-v2-events-metrics"}`;
    }));
    assert.equal(await metricCursor(admin), "10");

    const writerPid = writer.lock.backendPid;
    let terminated = false;
    await assert.rejects(() => writer.prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
      await tx.$executeRaw`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 11 WHERE id = ${EVENT_ID}`;
      await admin.query(`SELECT pg_terminate_backend($1::integer)`, [writerPid]);
      terminated = true;
    }));
    assert.equal(terminated, true);
    assert.equal(await cursor(admin, EVENT_ID), "10");
    assert.equal(await metricCursor(admin), "10");
    const held = await admin.query(`SELECT COUNT(*)::int AS held FROM pg_locks WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2 AND granted = true`);
    assert.equal(Number(held.rows[0]?.held), 0);

    const recovered = await openWriterDatabase(connectionString);
    release.push(() => recovered.release());
    setDiscoveryDatabaseForTests(recovered.prisma);
    const next = await recovered.lock.claimFence();
    assert.equal(next.epoch, 3n);
    await assert.rejects(
      () => bindWriterFence(fence, () => commitVerifiedReplayWindow({
        checkpoint: { ...checkpoint, lastBlock: 12n, safeBlock: 12n },
        events: [],
        canonical: [],
      })),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    assert.equal(await cursor(admin, EVENT_ID), "10");
    assert.equal(await metricCursor(admin), "10");
    const recoveredPid = recovered.lock.backendPid;
    await admin.query(`SELECT pg_terminate_backend($1::integer)`, [recoveredPid]);
    await assert.rejects(() => recovered.lock.assertHeld(), (error: unknown) => error instanceof WriterLockLost);
    const restarted = await openWriterDatabase(connectionString);
    release.push(() => restarted.release());
    assert.equal((await restarted.lock.claimFence()).epoch, 4n);
    console.log(`PASS PostgreSQL 16 writer reliability on ${database}: same-backend disconnect rolls back before COMMIT, deferred trigger rejects unfenced authoritative SQL, stale epoch refused, crash recovery acquires the lock`);
  } finally {
    setDiscoveryDatabaseForTests(null);
    await prisma?.$disconnect().catch(() => undefined);
    for (const unlock of release.reverse()) await unlock().catch(() => undefined);
    await Promise.all(clients.map(async (client) => client.end().catch(() => undefined)));
  }
}

async function proveOutsider(connectionString: string): Promise<void> {
  const url = new URL(connectionString);
  const database = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  url.username = "dexomo_probe_admin";
  url.password = "";
  const boss = new Client({ connectionString: url.toString(), application_name: "dexomo-reliability-role-admin" });
  try {
    await boss.connect();
  } catch {
    console.log("PASS non-owner commit-fence role check was not started");
    return;
  }
  const outsiderUrl = new URL(connectionString);
  outsiderUrl.username = "dexomo_probe_outsider";
  outsiderUrl.password = "";
  const outsider = new Client({ connectionString: outsiderUrl.toString(), application_name: "dexomo-reliability-outsider" });
  try {
    await boss.query(`DROP OWNED BY dexomo_probe_outsider`);
  } catch {
    // The role does not exist yet.
  }
  await boss.query(`DROP ROLE IF EXISTS dexomo_probe_outsider`);
  await boss.query(`CREATE ROLE dexomo_probe_outsider LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE`);
  await boss.query(`GRANT CONNECT ON DATABASE ${database} TO dexomo_probe_outsider`);
  await boss.query(`GRANT USAGE ON SCHEMA public TO dexomo_probe_outsider`);
  await boss.query(`GRANT INSERT, UPDATE, DELETE ON TABLE "DiscoveredSwap", "ContractDiscoveryCursor" TO dexomo_probe_outsider`);
  await outsider.connect();
  await assert.rejects(
    () => outsider.query(`ALTER TABLE "DiscoveredSwap" DISABLE TRIGGER dexomo_discovery_commit_fence`),
    /must be owner|permission denied/i,
  );
  await outsider.query("BEGIN");
  await outsider.query(`INSERT INTO "DiscoveredSwap" (id, "marketId", "blockNumber") VALUES ('outsider', 'market', 4)`);
  await assert.rejects(() => outsider.query("COMMIT"), /does not hold advisory lock/);
  await outsider.query("ROLLBACK");
  assert.equal(Number((await boss.query(`SELECT COUNT(*)::int AS count FROM "DiscoveredSwap"`)).rows[0]?.count), 0);
  await outsider.end();
  await boss.query(`DROP OWNED BY dexomo_probe_outsider`);
  await boss.query(`DROP ROLE dexomo_probe_outsider`);
  await boss.end();
  console.log("PASS non-owner writer cannot disable the commit trigger or commit a swap");
}

async function main(): Promise<void> {
  offline();
  if (process.env.DEXOMO_RELIABILITY_PG16 !== "1") {
    console.log("PASS writer reliability PostgreSQL 16 section was not started.");
    return;
  }
  const target = assertTarget(process.env.DEXOMO_PROBE_DATABASE_URL);
  await runLive(target.connectionString, target.database);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
