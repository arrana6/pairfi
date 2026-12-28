/**
 * Disposable ordered-migration proof. Database name pairfi_discovery exists
 * only in this temporary cluster. Port is not 5432. The cluster is removed.
 * This does not apply SQL to production and does not change activation flags.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED, WRITER_COMMIT_FENCE_PRODUCTION_SQL } from "../lib/discovery/writer-commit-fence";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { DISCOVERY_COVERAGE_SPAN_SQL, WRITER_FENCE_MIGRATION_SQL, WRITER_FENCING_MIGRATION_APPLIED, WriterFenceStale, bindWriterFence, guardWriterFence } from "../lib/discovery/writer-fence";
import { openWriterDatabase } from "../lib/discovery/writer-lock";
import { bootDiscoveryWriter } from "../lib/discovery/writer-startup";

const port: number = 55465;
const database = "pairfi_discovery";
const dir = mkdtempSync(join(tmpdir(), "dexomo-release-sequence-"));
const adminUrl = `postgresql://dexomo_probe_admin@127.0.0.1:${port}/${database}`;
const migratorUrl = `postgresql://discovery_migrator@127.0.0.1:${port}/${database}`;
const writerUrl = `postgresql://discovery_writer@127.0.0.1:${port}/${database}`;

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function sql(name: string): string {
  return readFileSync(new URL(`../docs/discovery/${name}`, import.meta.url), "utf8");
}

function client(url: string): Client {
  const connection = new Client({ connectionString: url });
  connection.on("error", () => undefined);
  return connection;
}

async function configure(connection: Client, name: string, targetKey: string, confirmKey: string, confirm: string): Promise<void> {
  await connection.query("ROLLBACK").catch(() => undefined);
  await connection.query(`SELECT set_config('application_name', $1, false)`, [name]);
  await connection.query(`SELECT set_config($1, current_database(), false)`, [targetKey]);
  await connection.query(`SELECT set_config($1, $2, false)`, [confirmKey, confirm]);
}

async function main(): Promise<void> {
  assert.notEqual(port, 5432);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  await assert.rejects(() => bootDiscoveryWriter(async () => undefined), /LIVE_PRODUCTION_ACTIVATION_APPROVED/);

  run("initdb", ["-D", dir, "-U", "dexomo_probe_admin", "--auth=trust", "--no-sync", "--locale=C", "--encoding=UTF8"]);
  run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir}`]);
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "dexomo_probe_admin", database]);

  const admin = client(adminUrl);
  await admin.connect();
  const identity = await admin.query(`SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version`);
  assert.equal(identity.rows[0]?.name, database);
  assert.equal(Number(identity.rows[0]?.port), port);
  assert.ok(Number(identity.rows[0]?.version) >= 160000 && Number(identity.rows[0]?.version) < 170000);
  await admin.query(`
    CREATE ROLE discovery_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    CREATE ROLE discovery_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    CREATE ROLE discovery_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    GRANT CONNECT ON DATABASE pairfi_discovery TO discovery_migrator, discovery_writer, discovery_reader;
    GRANT USAGE, CREATE ON SCHEMA public TO discovery_migrator;
    GRANT USAGE ON SCHEMA public TO discovery_writer, discovery_reader;
  `);
  await admin.end();

  const migrator = client(migratorUrl);
  await migrator.connect();
  await migrator.query(DISCOVERY_COVERAGE_SPAN_SQL);
  await migrator.query(`
    CREATE TABLE "CanonicalBlock" (
      projector text NOT NULL,
      "chainId" integer NOT NULL,
      number bigint NOT NULL,
      hash text NOT NULL,
      "parentHash" text NOT NULL,
      PRIMARY KEY (projector, "chainId", number)
    );
    CREATE INDEX "CanonicalBlock_projector_chainId_hash_idx"
      ON "CanonicalBlock" (projector, "chainId", hash);
    CREATE TABLE "DiscoveredAsset" (id integer PRIMARY KEY);
    CREATE TABLE "DiscoveredMarket" (id integer PRIMARY KEY);
    CREATE TABLE "DiscoveredSwap" (id integer PRIMARY KEY);
    CREATE TABLE "DiscoveredCandle" (id integer PRIMARY KEY);
    CREATE TABLE "LiquiditySnapshot" (id integer PRIMARY KEY);
    CREATE TABLE "MarketVenue" (id integer PRIMARY KEY);
    CREATE TABLE "DiscoveryMetricBucket" (id integer PRIMARY KEY);
    CREATE TABLE "DiscoveryIndexerState" (id text PRIMARY KEY, "lastBlock" bigint NOT NULL);
    CREATE TABLE "DiscoveryMetricCursor" (id text PRIMARY KEY, "lastBlock" bigint NOT NULL);
    CREATE TABLE "CanonicalRecovery" (
      id text PRIMARY KEY,
      projector text NOT NULL,
      "chainId" integer NOT NULL,
      status text NOT NULL,
      "checkpointNumber" bigint NOT NULL,
      "checkpointHash" text,
      "checkpointParentHash" text,
      "affectedFrom" bigint,
      "affectedTo" bigint,
      error text NOT NULL,
      "proposedNumber" bigint,
      "proposedHash" text,
      "proposedParentHash" text,
      "evidenceJson" jsonb,
      "operatorNote" text,
      "recordedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "decidedAt" timestamp(3)
    );
    CREATE TABLE "DiscoverySwapReceipt" (
      "chainId" integer NOT NULL,
      "txHash" text NOT NULL,
      "logIndex" integer NOT NULL,
      "marketId" text NOT NULL,
      side text NOT NULL,
      "blockNumber" bigint NOT NULL,
      PRIMARY KEY ("chainId", "txHash", "logIndex")
    );
    CREATE TABLE "DiscoveryHistoryGap" (
      id text PRIMARY KEY,
      "marketId" text NOT NULL,
      interval text NOT NULL,
      "openTime" timestamp(3) NOT NULL,
      reason text NOT NULL
    );
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      "DiscoveryCoverageSpan",
      "CanonicalRecovery",
      "DiscoveryHistoryGap",
      "DiscoverySwapReceipt"
      TO discovery_writer;
    GRANT SELECT ON TABLE "DiscoveredAsset", "DiscoveredMarket", "DiscoveredSwap", "DiscoveryCoverageSpan" TO discovery_reader;
  `);
  await migrator.query(
    `INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash") VALUES ('discovery:4663:uniswap-v2', 4663, 1, $1, $2)`,
    [`0x${"11".repeat(32)}`, `0x${"22".repeat(32)}`],
  );

  const locker = client(writerUrl);
  await locker.connect();
  await locker.query("BEGIN");
  await locker.query(`LOCK TABLE "DiscoveryCoverageSpan" IN ACCESS EXCLUSIVE MODE`);
  await configure(migrator, "dexomo-fence-migration", "dexomo.fence_migration_target", "dexomo.unused_confirm", "unused");
  await assert.rejects(() => migrator.query(WRITER_FENCE_MIGRATION_SQL), /lock timeout|canceling statement due to lock timeout/i);
  await migrator.query("ROLLBACK");
  await locker.query("ROLLBACK");
  await locker.end();

  await configure(migrator, "dexomo-fence-migration", "dexomo.fence_migration_target", "dexomo.unused_confirm", "unused");
  await migrator.query(WRITER_FENCE_MIGRATION_SQL);
  assert.equal(Number((await migrator.query(`SELECT epoch FROM discovery_writer_fence WHERE chain_id = 4663`)).rows[0]?.epoch), 0);
  const productionCatalog = await migrator.query(`
    SELECT count(*)::int AS count
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'`);
  assert.equal(productionCatalog.rows[0]?.count, 15);
  assert.equal(await migrator.query(`SELECT to_regclass('public."HistoricalV2Event"') AS rel`).then((result) => result.rows[0]?.rel), null);
  assert.equal(await migrator.query(`SELECT to_regclass('public."HistoricalV2MetricBucket"') AS rel`).then((result) => result.rows[0]?.rel), null);

  await assert.rejects(() => migrator.query(sql("discovery-canonical-block-v1.sql")), /refuses database pairfi_discovery/);
  await migrator.query("ROLLBACK");
  const beforeTimestamp = await migrator.query(`
    SELECT hash, "parentHash" FROM "CanonicalBlock" WHERE number = 1`);
  await configure(migrator, "dexomo-canonical-timestamp-migration", "dexomo.canonical_timestamp_target", "dexomo.unused_confirm", "unused");
  await migrator.query(sql("discovery-canonical-timestamp-v1.sql"));
  const timestampColumn = await migrator.query(`
    SELECT udt_name, is_nullable, column_default, datetime_precision
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'CanonicalBlock' AND column_name = 'blockTimestamp'`);
  assert.equal(timestampColumn.rows[0]?.udt_name, "timestamp");
  assert.equal(timestampColumn.rows[0]?.is_nullable, "YES");
  assert.equal(timestampColumn.rows[0]?.column_default, null);
  assert.equal(Number(timestampColumn.rows[0]?.datetime_precision), 3);
  const afterTimestamp = await migrator.query(`
    SELECT hash, "parentHash", "blockTimestamp" FROM "CanonicalBlock" WHERE number = 1`);
  assert.equal(afterTimestamp.rows[0]?.hash, beforeTimestamp.rows[0]?.hash);
  assert.equal(afterTimestamp.rows[0]?.parentHash, beforeTimestamp.rows[0]?.parentHash);
  assert.equal(afterTimestamp.rows[0]?.blockTimestamp, null);
  await configure(migrator, "dexomo-v2-history-migration", "dexomo.v2_history_target", "dexomo.v2_history_confirm", "apply-v2-history");
  await migrator.query(sql("discovery-v2-history-v1-production.sql"));
  await configure(migrator, "dexomo-v2-metrics-migration", "dexomo.v2_metrics_target", "dexomo.v2_metrics_confirm", "apply-v2-metrics");
  await migrator.query(sql("discovery-v2-metrics-v1-production.sql"));
  await configure(migrator, "dexomo-v2-liquidity-migration", "dexomo.v2_liquidity_target", "dexomo.v2_liquidity_confirm", "apply-v2-mint-burn-v4-liquidity");
  await migrator.query(sql("discovery-v2-mint-burn-v4-liquidity-v1-production.sql"));

  await configure(migrator, "dexomo-commit-fence-migration", "dexomo.commit_fence_target", "dexomo.commit_fence_confirm", "apply-commit-fence-production");
  await migrator.query(WRITER_COMMIT_FENCE_PRODUCTION_SQL);
  assert.equal(await migrator.query(`SELECT to_regclass('public."DiscoveredContract"') AS rel`).then((result) => result.rows[0]?.rel), null);
  for (const name of ["DiscoveryCoverageSpan", "CanonicalRecovery", "DiscoveryHistoryGap", "DiscoverySwapReceipt"]) {
    const retained = await migrator.query(`
      SELECT has_table_privilege('discovery_writer', format('public.%I', $1::text), 'SELECT') AS read,
             has_table_privilege('discovery_writer', format('public.%I', $1::text), 'INSERT') AS insert,
             has_table_privilege('discovery_writer', format('public.%I', $1::text), 'UPDATE') AS update,
             has_table_privilege('discovery_writer', format('public.%I', $1::text), 'DELETE') AS delete`, [name]);
    assert.equal(retained.rows[0]?.read, true);
    assert.equal(retained.rows[0]?.insert, false);
    assert.equal(retained.rows[0]?.update, false);
    assert.equal(retained.rows[0]?.delete, false);
    assert.equal(Number((await migrator.query(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgrelid = format('public.%I', $1::text)::regclass AND NOT tgisinternal`, [name])).rows[0]?.count), 0);
  }
  const coverageWriter = client(writerUrl);
  await coverageWriter.connect();
  await assert.rejects(
    () => coverageWriter.query(`INSERT INTO "DiscoveryCoverageSpan" ("chainId", "venueId", "fromBlock", "toBlock", status) VALUES (4663, 'uniswap-v2', 1, 1, 'closed')`),
    /permission denied/i,
  );
  await assert.rejects(
    () => coverageWriter.query(`INSERT INTO "CanonicalRecovery" (id, projector, "chainId", status, "checkpointNumber", error) VALUES ('r1', 'discovery:4663:uniswap-v2', 4663, 'open', 1, 'halt')`),
    /permission denied/i,
  );
  await assert.rejects(
    () => coverageWriter.query(`INSERT INTO "DiscoverySwapReceipt" ("chainId", "txHash", "logIndex", "marketId", side, "blockNumber") VALUES (4663, '0xabc', 0, 'm1', 'BUY', 1)`),
    /permission denied/i,
  );
  await assert.rejects(
    () => coverageWriter.query(`INSERT INTO "DiscoveryHistoryGap" (id, "marketId", interval, "openTime", reason) VALUES ('g1', 'm1', '5m', now(), 'raw-swap-unavailable')`),
    /permission denied/i,
  );
  await coverageWriter.end();
  assert.match(String((await migrator.query(`SELECT to_regprocedure('public.dexomo_discovery_commit_fence()') AS fn`)).rows[0]?.fn), /^dexomo_discovery_commit_fence/);

  const sessionsBefore = await migrator.query(`SELECT count(*)::int AS count FROM pg_stat_activity WHERE application_name = 'dexomo-discovery-writer-lock'`);
  assert.equal(sessionsBefore.rows[0]?.count, 0);
  const writer = await openWriterDatabase(writerUrl);
  const fence = await writer.lock.claimFence();
  assert.equal(fence.epoch, 1n);
  await bindWriterFence(fence, () => writer.prisma.$transaction(async (tx) => {
    await guardWriterFence(tx, fence);
    await tx.$executeRaw`INSERT INTO "DiscoveredSwap" (id) VALUES (1)`;
    await tx.$executeRaw`INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash", "blockTimestamp")
      VALUES ('discovery:4663:uniswap-v2', 4663, 2, ${`0x${"33".repeat(32)}`}, ${`0x${"11".repeat(32)}`}, ${new Date("2026-06-01T00:00:00.000Z")})`;
  }));
  await writer.release();

  const successor = await openWriterDatabase(writerUrl);
  const next = await successor.lock.claimFence();
  assert.equal(next.epoch, 2n);
  await assert.rejects(
    () => bindWriterFence(fence, () => successor.prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
    })),
    (error: unknown) => error instanceof WriterFenceStale,
  );
  const pid = successor.lock.backendPid;
  const stopper = client(adminUrl);
  await stopper.connect();
  await assert.rejects(() => successor.prisma.$transaction(async (tx) => {
    await guardWriterFence(tx, next);
    await tx.$executeRaw`INSERT INTO "DiscoveredSwap" (id) VALUES (2)`;
    const stopped = await stopper.query(`SELECT pg_terminate_backend($1::integer) AS stopped`, [pid]);
    assert.equal(stopped.rows[0]?.stopped, true);
  }));
  await stopper.end();
  assert.equal(Number((await migrator.query(`SELECT count(*)::int AS count FROM "DiscoveredSwap"`)).rows[0]?.count), 1);
  let locks = 1;
  for (let attempt = 0; attempt < 20 && locks !== 0; attempt += 1) {
    locks = Number((await migrator.query(`SELECT count(*)::int AS count FROM pg_locks WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND granted`)).rows[0]?.count);
    if (locks !== 0) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(locks, 0);
  await successor.release().catch(() => undefined);
  const recovered = await openWriterDatabase(writerUrl);
  const recoveredFence = await recovered.lock.claimFence();
  assert.equal(recoveredFence.epoch, 3n);
  await recovered.release();
  await migrator.end();
  console.log("PASS release sequence: 15-table production catalog, existing CanonicalBlock gains blockTimestamp, history and metrics commit, retained tables lose writer mutation, commit fence allows absent contract tables, installed trigger keeps epoch and crash recovery");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  spawnSync("pg_ctl", ["-D", dir, "-m", "immediate", "-w", "stop"], { encoding: "utf8" });
  rmSync(dir, { recursive: true, force: true });
});
