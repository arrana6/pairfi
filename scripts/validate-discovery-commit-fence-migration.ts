/**
 * Disposable PostgreSQL 16 proof for the production commit-fence file.
 * The database is named pairfi_discovery only inside this temporary cluster.
 * Refuses port 5432. Does not open a production host. Removes the cluster.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED, WRITER_COMMIT_FENCE_PRODUCTION_SQL } from "../lib/discovery/writer-commit-fence";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";

const port: number = 55464;
const database = "pairfi_discovery";
const dir = mkdtempSync(join(tmpdir(), "dexomo-commit-fence-"));
const adminUrl = `postgresql://dexomo_probe_admin@127.0.0.1:${port}/${database}`;
const migratorUrl = `postgresql://discovery_migrator@127.0.0.1:${port}/${database}`;
const writerUrl = `postgresql://discovery_writer@127.0.0.1:${port}/${database}`;
const readerUrl = `postgresql://discovery_reader@127.0.0.1:${port}/${database}`;

const required = [
  "discovery_writer_fence",
  "DiscoveryIndexerState",
  "DiscoveryMetricCursor",
  "CanonicalBlock",
  "HistoricalV2Event",
  "HistoricalV2MetricBucket",
  "HistoricalV2LiquidityEvent",
  "HistoricalV4LiquidityEvent",
  "DiscoveredMarket",
  "DiscoveredAsset",
  "DiscoveredSwap",
  "DiscoveredCandle",
  "DiscoveryMetricBucket",
  "LiquiditySnapshot",
  "MarketVenue",
];

const retained = [
  "DiscoveryCoverageSpan",
  "CanonicalRecovery",
  "DiscoveryHistoryGap",
  "DiscoverySwapReceipt",
];

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function client(url: string, applicationName: string): Client {
  const connection = new Client({ connectionString: url, application_name: applicationName });
  connection.on("error", () => undefined);
  return connection;
}

async function clear(connection: Client): Promise<void> {
  await connection.query("ROLLBACK").catch(() => undefined);
}

async function expectRefusal(connection: Client, confirm: string, target: string, pattern: RegExp): Promise<void> {
  await clear(connection);
  await connection.query(`SELECT set_config('dexomo.commit_fence_target', $1, false)`, [target]);
  await connection.query(`SELECT set_config('dexomo.commit_fence_confirm', $1, false)`, [confirm]);
  await assert.rejects(() => connection.query(WRITER_COMMIT_FENCE_PRODUCTION_SQL), pattern);
  await clear(connection);
  const left = await connection.query(`SELECT to_regprocedure('public.dexomo_discovery_commit_fence()') AS fn`);
  assert.equal(left.rows[0]?.fn, null);
}

async function createCatalog(connection: Client): Promise<void> {
  await connection.query(`DROP TABLE IF EXISTS public.future_writer_table`);
  await connection.query(`DROP TABLE IF EXISTS public."DiscoveredContract"`);
  for (const name of [...retained].reverse()) {
    await connection.query(`DROP TABLE IF EXISTS public.${quote(name)}`);
  }
  for (const name of [...required].reverse()) {
    await connection.query(`DROP TABLE IF EXISTS public.${quote(name)}`);
  }
  await connection.query(`
    CREATE TABLE discovery_writer_fence (
      chain_id integer NOT NULL,
      role text NOT NULL,
      epoch bigint NOT NULL,
      owner_pid integer NOT NULL,
      claimed_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (chain_id, role)
    )`);
  for (const name of required) {
    if (name === "discovery_writer_fence") continue;
    await connection.query(`CREATE TABLE public.${quote(name)} (id integer PRIMARY KEY)`);
  }
  await connection.query(`
    CREATE TABLE public."DiscoveryCoverageSpan" (id integer PRIMARY KEY);
    CREATE TABLE public."CanonicalRecovery" (
      id text PRIMARY KEY,
      projector text NOT NULL,
      "chainId" integer NOT NULL,
      status text NOT NULL,
      "checkpointNumber" bigint NOT NULL,
      error text NOT NULL
    );
    CREATE TABLE public."DiscoverySwapReceipt" (
      "chainId" integer NOT NULL,
      "txHash" text NOT NULL,
      "logIndex" integer NOT NULL,
      "marketId" text NOT NULL,
      side text NOT NULL,
      "blockNumber" bigint NOT NULL,
      PRIMARY KEY ("chainId", "txHash", "logIndex")
    );
    CREATE TABLE public."DiscoveryHistoryGap" (
      id text PRIMARY KEY,
      "marketId" text NOT NULL,
      interval text NOT NULL,
      "openTime" timestamp(3) NOT NULL,
      reason text NOT NULL
    );
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      public."DiscoveryCoverageSpan",
      public."CanonicalRecovery",
      public."DiscoveryHistoryGap",
      public."DiscoverySwapReceipt"
      TO discovery_writer;
  `);
}

function quote(name: string): string {
  if (name === "discovery_writer_fence") return name;
  return `"${name}"`;
}

async function main(): Promise<void> {
  assert.notEqual(port, 5432);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  run("initdb", ["-D", dir, "-U", "dexomo_probe_admin", "--auth=trust", "--no-sync", "--locale=C", "--encoding=UTF8"]);
  run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir}`]);
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "dexomo_probe_admin", database]);
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "dexomo_probe_admin", "pairfi"]);

  const admin = client(adminUrl, "dexomo-commit-fence-migration");
  await admin.connect();
  const identity = await admin.query(`SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version, host(inet_server_addr()) AS address`);
  assert.equal(identity.rows[0]?.name, database);
  assert.equal(Number(identity.rows[0]?.port), port);
  assert.notEqual(Number(identity.rows[0]?.port), 5432);
  assert.ok(Number(identity.rows[0]?.version) >= 160000 && Number(identity.rows[0]?.version) < 170000);
  assert.ok(identity.rows[0]?.address === "127.0.0.1" || identity.rows[0]?.address === "::1");
  await admin.query(`
    CREATE ROLE discovery_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    CREATE ROLE discovery_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    CREATE ROLE discovery_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    GRANT CONNECT ON DATABASE pairfi_discovery TO discovery_migrator, discovery_writer, discovery_reader;
    GRANT CONNECT ON DATABASE pairfi TO discovery_migrator;
    GRANT USAGE, CREATE ON SCHEMA public TO discovery_migrator;
    GRANT USAGE ON SCHEMA public TO discovery_writer, discovery_reader;
  `);
  await admin.end();

  const migrator = client(migratorUrl, "dexomo-commit-fence-migration");
  await migrator.connect();

  await expectRefusal(migrator, "apply-commit-fence", database, /apply-commit-fence-production/);
  await expectRefusal(migrator, "apply-commit-fence-production", "dexomo_probe_wrong", /target does not match/);

  const wrongDatabase = client(`postgresql://discovery_migrator@127.0.0.1:${port}/pairfi`, "dexomo-commit-fence-migration");
  await wrongDatabase.connect();
  await expectRefusal(wrongDatabase, "apply-commit-fence-production", "pairfi", /refuses pairfi/);
  await wrongDatabase.end();

  const superuser = client(adminUrl, "dexomo-commit-fence-migration");
  await superuser.connect();
  await expectRefusal(superuser, "apply-commit-fence-production", database, /must run as discovery_migrator/);
  await superuser.query(`ALTER ROLE discovery_migrator SUPERUSER`);
  await superuser.end();
  await expectRefusal(migrator, "apply-commit-fence-production", database, /refuses a superuser/);
  const restoreSuper = client(adminUrl, "dexomo-commit-fence-role");
  await restoreSuper.connect();
  await restoreSuper.query(`ALTER ROLE discovery_migrator NOSUPERUSER`);
  await restoreSuper.end();

  await expectRefusal(migrator, "apply-commit-fence-production", database, /required authoritative table/);

  await createCatalog(migrator);
  await migrator.query(`DROP TABLE public."HistoricalV2MetricBucket"`);
  await expectRefusal(migrator, "apply-commit-fence-production", database, /HistoricalV2MetricBucket is absent/);
  await migrator.query(`CREATE TABLE public."HistoricalV2MetricBucket" (id integer PRIMARY KEY)`);
  await migrator.query(`DROP TABLE public."HistoricalV2LiquidityEvent"`);
  await expectRefusal(migrator, "apply-commit-fence-production", database, /HistoricalV2LiquidityEvent is absent/);
  await migrator.query(`CREATE TABLE public."HistoricalV2LiquidityEvent" (id integer PRIMARY KEY)`);
  await migrator.query(`DROP TABLE public."HistoricalV4LiquidityEvent"`);
  await expectRefusal(migrator, "apply-commit-fence-production", database, /HistoricalV4LiquidityEvent is absent/);
  await migrator.query(`CREATE TABLE public."HistoricalV4LiquidityEvent" (id integer PRIMARY KEY)`);
  await migrator.query(`DROP TABLE public."CanonicalRecovery"`);
  await expectRefusal(migrator, "apply-commit-fence-production", database, /CanonicalRecovery is absent/);
  await migrator.query(`
    CREATE TABLE public."CanonicalRecovery" (
      id text PRIMARY KEY,
      projector text NOT NULL,
      "chainId" integer NOT NULL,
      status text NOT NULL,
      "checkpointNumber" bigint NOT NULL,
      error text NOT NULL
    );
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."CanonicalRecovery" TO discovery_writer;
  `);
  await migrator.query(`CREATE TABLE public.future_writer_table (id integer PRIMARY KEY)`);
  await expectRefusal(migrator, "apply-commit-fence-production", database, /unreviewed public table future_writer_table is present/);
  await migrator.query(`DROP TABLE public.future_writer_table`);

  const roleAdmin = client(adminUrl, "dexomo-commit-fence-role");
  await roleAdmin.connect();
  await roleAdmin.query(`REVOKE ALL ON SCHEMA public FROM discovery_reader`);
  await roleAdmin.query(`REVOKE ALL ON DATABASE pairfi_discovery FROM discovery_reader`);
  await roleAdmin.query(`DROP ROLE discovery_reader`);
  await roleAdmin.end();
  await expectRefusal(migrator, "apply-commit-fence-production", database, /requires discovery_reader/);
  const restoreAdmin = client(adminUrl, "dexomo-commit-fence-role");
  await restoreAdmin.connect();
  await restoreAdmin.query(`CREATE ROLE discovery_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
  await restoreAdmin.query(`GRANT CONNECT ON DATABASE pairfi_discovery TO discovery_reader`);
  await restoreAdmin.query(`GRANT USAGE ON SCHEMA public TO discovery_reader`);
  await restoreAdmin.query(`GRANT discovery_migrator TO discovery_writer`);
  await restoreAdmin.end();
  await expectRefusal(migrator, "apply-commit-fence-production", database, /must not be members of discovery_migrator/);
  const membershipAdmin = client(adminUrl, "dexomo-commit-fence-role");
  await membershipAdmin.connect();
  await membershipAdmin.query(`REVOKE discovery_migrator FROM discovery_writer`);
  await membershipAdmin.end();

  await migrator.query(`SELECT set_config('dexomo.commit_fence_target', $1, false)`, [database]);
  await migrator.query(`SELECT set_config('dexomo.commit_fence_confirm', 'apply-commit-fence-production', false)`);
  await migrator.query(WRITER_COMMIT_FENCE_PRODUCTION_SQL);

  const writer = client(writerUrl, "dexomo-discovery-writer");
  const reader = client(readerUrl, "dexomo-discovery-reader");
  await writer.connect();
  await reader.connect();
  const triggers = await migrator.query(`
    SELECT count(*)::int AS count
    FROM pg_trigger
    WHERE tgname = 'dexomo_discovery_commit_fence' AND NOT tgisinternal AND tgdeferrable AND tginitdeferred`);
  assert.equal(triggers.rows[0]?.count, required.length);
  const owners = await migrator.query(`
    SELECT count(*)::int AS count
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND pg_get_userbyid(c.relowner) = 'discovery_migrator'`);
  assert.equal(owners.rows[0]?.count, required.length + retained.length);
  for (const name of retained) {
    assert.equal(Number((await migrator.query(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgrelid = format('public.%I', $1::text)::regclass AND NOT tgisinternal`, [name])).rows[0]?.count), 0);
    const privileges = await migrator.query(`
      SELECT has_table_privilege('discovery_writer', format('public.%I', $1::text), 'SELECT') AS read,
             has_table_privilege('discovery_writer', format('public.%I', $1::text), 'INSERT') AS insert,
             has_table_privilege('discovery_writer', format('public.%I', $1::text), 'UPDATE') AS update,
             has_table_privilege('discovery_writer', format('public.%I', $1::text), 'DELETE') AS delete`, [name]);
    assert.equal(privileges.rows[0]?.read, true);
    assert.equal(privileges.rows[0]?.insert, false);
    assert.equal(privileges.rows[0]?.update, false);
    assert.equal(privileges.rows[0]?.delete, false);
  }
  await migrator.query(`CREATE TABLE public.future_writer_table (id integer PRIMARY KEY)`);
  await migrator.query(`SELECT set_config('dexomo.commit_fence_target', $1, false)`, [database]);
  await migrator.query(`SELECT set_config('dexomo.commit_fence_confirm', 'apply-commit-fence-production', false)`);
  await assert.rejects(() => migrator.query(WRITER_COMMIT_FENCE_PRODUCTION_SQL), /unreviewed public table future_writer_table is present/);
  await migrator.query("ROLLBACK");
  await migrator.query(`DROP TABLE public.future_writer_table`);
  await migrator.query(`CREATE TABLE public."DiscoveredContract" (id integer PRIMARY KEY)`);
  await migrator.query(WRITER_COMMIT_FENCE_PRODUCTION_SQL);
  assert.equal(Number((await migrator.query(`SELECT count(*)::int AS count FROM pg_trigger WHERE tgrelid = 'public."DiscoveredContract"'::regclass AND tgname = 'dexomo_discovery_commit_fence' AND NOT tgisinternal`)).rows[0]?.count), 1);

  await assert.rejects(
    () => writer.query(`ALTER TABLE public."DiscoveredSwap" DISABLE TRIGGER dexomo_discovery_commit_fence`),
    /must be owner|permission denied/i,
  );
  await assert.rejects(
    () => writer.query(`SET session_replication_role = replica`),
    /permission denied/i,
  );
  await assert.rejects(
    () => writer.query(`SET ROLE discovery_migrator`),
    /permission denied/i,
  );
  await assert.rejects(
    () => writer.query(`INSERT INTO public."DiscoveryCoverageSpan" (id) VALUES (1)`),
    /permission denied/i,
  );
  await assert.rejects(
    () => writer.query(`INSERT INTO public."CanonicalRecovery" (id, projector, "chainId", status, "checkpointNumber", error) VALUES ('r1', 'discovery:4663:uniswap-v2', 4663, 'open', 1, 'halt')`),
    /permission denied/i,
  );
  await assert.rejects(
    () => writer.query(`INSERT INTO public."DiscoverySwapReceipt" ("chainId", "txHash", "logIndex", "marketId", side, "blockNumber") VALUES (4663, '0xabc', 0, 'm1', 'BUY', 1)`),
    /permission denied/i,
  );
  await assert.rejects(
    () => writer.query(`INSERT INTO public."DiscoveryHistoryGap" (id, "marketId", interval, "openTime", reason) VALUES ('g1', 'm1', '5m', now(), 'raw-swap-unavailable')`),
    /permission denied/i,
  );
  await writer.query("BEGIN");
  await writer.query(`INSERT INTO public."DiscoveredSwap" (id) VALUES (1)`);
  await assert.rejects(() => writer.query("COMMIT"), /does not hold advisory lock/);
  await writer.query("ROLLBACK");
  await writer.query("BEGIN");
  const locked = await writer.query(`SELECT pg_try_advisory_xact_lock(4663, 910001) AS locked`);
  assert.equal(locked.rows[0]?.locked, true);
  await writer.query(`INSERT INTO public."DiscoveredSwap" (id) VALUES (2)`);
  await writer.query("COMMIT");
  assert.equal(Number((await migrator.query(`SELECT count(*)::int AS count FROM public."DiscoveredSwap"`)).rows[0]?.count), 1);

  await assert.rejects(
    () => reader.query(`INSERT INTO public."DiscoveredSwap" (id) VALUES (3)`),
    /permission denied/i,
  );
  await migrator.query(`ALTER TABLE public."DiscoveredSwap" DISABLE TRIGGER dexomo_discovery_commit_fence`);
  await writer.query(`INSERT INTO public."DiscoveredSwap" (id) VALUES (4)`);
  assert.equal(Number((await migrator.query(`SELECT count(*)::int AS count FROM public."DiscoveredSwap"`)).rows[0]?.count), 2);
  await migrator.query(`ALTER TABLE public."DiscoveredSwap" ENABLE TRIGGER dexomo_discovery_commit_fence`);
  await writer.query("BEGIN");
  await writer.query(`INSERT INTO public."DiscoveredSwap" (id) VALUES (5)`);
  await assert.rejects(() => writer.query("COMMIT"), /does not hold advisory lock/);
  await writer.query("ROLLBACK");

  await writer.end();
  await reader.end();
  await migrator.end();
  console.log("PASS commit-fence production SQL on disposable pairfi_discovery: exact name, required writer tables, retained catalog tables, unknown table refused, absent contract tables allowed, present contract table fenced, roles, writer cannot disable triggers or set replica");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  spawnSync("pg_ctl", ["-D", dir, "-m", "immediate", "-w", "stop"], { encoding: "utf8" });
  rmSync(dir, { recursive: true, force: true });
});
