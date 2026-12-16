/**
 * Offline activation readiness. The disposable proof uses PostgreSQL 16 on
 * 127.0.0.1 only and is removed afterward. It does not open pairfi_discovery.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";

import { ActivationRefused, rejectCallerMetricCursor } from "../lib/discovery/activation-readiness";
import {
  CANONICAL_HISTORY_PRUNE_ENABLED,
  CANONICAL_HISTORY_RETENTION_AUTHORIZATION,
  pruneExpiredCanonicalBlocks,
} from "../lib/discovery/canonical-store";
import { collectIndexerContractWindow, storedContractReceiptBlock } from "../lib/discovery/contract-runtime";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED, skipContractScanWhileDisabled } from "../lib/discovery/contract-creation";
import { caChainLookupEnabled } from "../lib/discovery/ca-chain-lookup";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED, planHeadPublication } from "../lib/discovery/head-publication";
import { resumeFromCheckpoint } from "../lib/discovery/live";
import { LIVE_VENUE_IDS, resolveLiveWriterControls } from "../lib/discovery/writer-controls";
import { WRITER_FENCE_MIGRATION_SQL, WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";

const FENCE_SHA256 = "d484c400ad46962e0bf6094d08b60236c6b4b635ed68c21e544686b13ae39c88";
const HISTORICAL_CHAIN_HEAD = 122049283n;
const port: number = 55438;
const database = "dexomo_block_timestamp_test";

function sha256(bytes: string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function source(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function checkpoint(venueId: "uniswap-v2" | "uniswap-v4", block: bigint) {
  return {
    id: `4663:${venueId}`,
    chainId: 4663,
    venueId,
    lastBlock: block,
    safeBlock: block,
    startBlock: 1n,
  };
}

async function refuseCanonicalDelete() {
  let statements = 0;
  const tx = {
    $queryRaw: async () => {
      statements += 1;
      return [];
    },
    $executeRaw: async () => {
      statements += 1;
      return 1;
    },
  };
  assert.equal(CANONICAL_HISTORY_PRUNE_ENABLED, false);
  assert.equal(await pruneExpiredCanonicalBlocks(tx as never), 0);
  assert.equal(await pruneExpiredCanonicalBlocks(tx as never, 4663, CANONICAL_HISTORY_RETENTION_AUTHORIZATION), 0);
  assert.equal(statements, 0);
  const storage = source("lib/discovery/storage.ts");
  assert.match(storage, /pruneExpiredCanonicalBlocks\(tx\)/);
  assert.doesNotMatch(storage, /CANONICAL_HISTORY_RETENTION_AUTHORIZATION/);
  assert.doesNotMatch(source("indexer/discovery/index.ts"), /pruneExpiredCanonicalBlocks/);
  const rewind = source("lib/discovery/canonical-rewind.ts");
  assert.match(rewind, /number > \$\{input\.ancestor\.number\}/);
  assert.doesNotMatch(rewind, /lastBlock" - /);
  assert.doesNotMatch(source("lib/discovery/canonical-store.ts").slice(0, source("lib/discovery/canonical-store.ts").indexOf("pruneExpiredCanonicalBlocks")), /DELETE FROM "CanonicalBlock"/);
}

async function proveTimestampMigration() {
  if (port === 5432) throw new Error("refusing port 5432");
  const dir = mkdtempSync(join(tmpdir(), "dexomo-timestamp-"));
  const migration = source("docs/discovery/discovery-canonical-timestamp-v1.sql");
  const verify = source("docs/discovery/discovery-canonical-timestamp-v1-verify.sql");
  const adminUrl = `postgresql://postgres@127.0.0.1:${port}/${database}`;
  const migratorUrl = `postgresql://discovery_migrator@127.0.0.1:${port}/${database}`;
  let admin: Client | undefined;
  let migrator: Client | undefined;
  try {
    run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
    run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir}`]);
    run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", database]);
    admin = new Client({ connectionString: adminUrl });
    admin.on("error", () => undefined);
    await admin.connect();
    await admin.query(`
      CREATE ROLE discovery_migrator LOGIN NOSUPERUSER;
      CREATE ROLE discovery_writer LOGIN NOSUPERUSER;
      CREATE ROLE discovery_reader LOGIN NOSUPERUSER;
    `);
    await admin.query(`GRANT USAGE, CREATE ON SCHEMA public TO discovery_migrator`);
    migrator = new Client({ connectionString: migratorUrl });
    migrator.on("error", () => undefined);
    await migrator.connect();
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
      INSERT INTO "CanonicalBlock" VALUES
        ('discovery:4663:uniswap-v2', 4663, 122046236, '${"ab".repeat(32).replace(/^/, "0x")}', '${"cd".repeat(32).replace(/^/, "0x")}'),
        ('discovery:4663:uniswap-v4', 4663, 121787235, '${"11".repeat(32).replace(/^/, "0x")}', '${"22".repeat(32).replace(/^/, "0x")}');
      CREATE TABLE "DiscoveryCoverageSpan" ("chainId" integer PRIMARY KEY);
      INSERT INTO "DiscoveryCoverageSpan" VALUES (4663);
      CREATE TABLE "DiscoveryIndexerState" (
        id text PRIMARY KEY,
        "chainId" integer NOT NULL,
        "venueId" text NOT NULL,
        "lastBlock" bigint NOT NULL,
        "safeBlock" bigint NOT NULL,
        "startBlock" bigint NOT NULL
      );
      INSERT INTO "DiscoveryIndexerState" VALUES
        ('4663:uniswap-v2', 4663, 'uniswap-v2', 122046236, 122046236, 1),
        ('4663:uniswap-v4', 4663, 'uniswap-v4', 121787235, 121787235, 1);
      CREATE TABLE "DiscoveredSwap" (id text PRIMARY KEY);
      CREATE TABLE discovery_writer_fence (
        chain_id integer NOT NULL,
        role text NOT NULL,
        epoch bigint NOT NULL,
        owner_pid integer NOT NULL,
        claimed_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (chain_id, role)
      );
      INSERT INTO discovery_writer_fence (chain_id, role, epoch, owner_pid)
      VALUES (4663, 'discovery-4663', 0, 0);
      COMMENT ON TABLE discovery_writer_fence IS 'discovery_writer_fence_v1';
    `);
    const arm = async (client: Client) => {
      await client.query("SELECT set_config('application_name', 'dexomo-canonical-timestamp-migration', false)");
      await client.query("SELECT set_config('dexomo.canonical_timestamp_target', current_database(), false)");
    };
    await arm(admin);
    await assert.rejects(() => admin!.query(migration), /must run as discovery_migrator/);
    const absent = await migrator.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'CanonicalBlock' AND column_name = 'blockTimestamp'`);
    assert.equal(absent.rowCount, 0);
    await arm(migrator);
    await migrator.query(migration);
    await migrator.query(verify);
    const added = await migrator.query(`
      SELECT udt_name, is_nullable, datetime_precision, column_default
      FROM information_schema.columns
      WHERE table_name = 'CanonicalBlock' AND column_name = 'blockTimestamp'`);
    assert.equal(added.rows[0].udt_name, "timestamp");
    assert.equal(added.rows[0].is_nullable, "YES");
    assert.equal(added.rows[0].datetime_precision, 3);
    assert.equal(added.rows[0].column_default, null);
    const preserved = await migrator.query(`
      SELECT
        (SELECT count(*) FROM "CanonicalBlock") AS canonical_rows,
        (SELECT count(*) FROM "CanonicalBlock" WHERE "blockTimestamp" IS NOT NULL) AS stamped_rows,
        (SELECT count(*) FROM "DiscoveryCoverageSpan") AS coverage_rows,
        (SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2') AS v2,
        (SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v4') AS v4,
        (SELECT epoch::text FROM discovery_writer_fence WHERE chain_id = 4663) AS epoch`);
    assert.equal(Number(preserved.rows[0].canonical_rows), 2);
    assert.equal(Number(preserved.rows[0].stamped_rows), 0);
    assert.equal(Number(preserved.rows[0].coverage_rows), 1);
    assert.equal(preserved.rows[0].v2, "122046236");
    assert.equal(preserved.rows[0].v4, "121787235");
    assert.equal(preserved.rows[0].epoch, "0");
    await migrator.query(migration);
    await migrator.query(`UPDATE "CanonicalBlock" SET "blockTimestamp" = '2026-01-01T00:00:00Z'`);
    await migrator.query(`ALTER TABLE "CanonicalBlock" ALTER COLUMN "blockTimestamp" SET NOT NULL`);
    await assert.rejects(() => migrator!.query(migration), /definition is incompatible/);
    await migrator.query("ROLLBACK");
    const stillRequired = await migrator.query(`SELECT is_nullable FROM information_schema.columns WHERE table_name = 'CanonicalBlock' AND column_name = 'blockTimestamp'`);
    assert.equal(stillRequired.rows[0].is_nullable, "NO");
    assert.equal(Number((await migrator.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 2);
  } finally {
    await migrator?.end().catch(() => undefined);
    await admin?.end().catch(() => undefined);
    spawnSync("pg_ctl", ["-D", dir, "-m", "immediate", "-w", "stop"], { encoding: "utf8" });
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(caChainLookupEnabled({}), false);
  assert.equal(sha256(WRITER_FENCE_MIGRATION_SQL), FENCE_SHA256);
  assert.match(WRITER_FENCE_MIGRATION_SQL, /PRIMARY KEY \(chain_id, role\)/);
  assert.match(WRITER_FENCE_MIGRATION_SQL, /VALUES \(4663, 'discovery-4663', 0, 0\)/);
  assert.match(WRITER_FENCE_MIGRATION_SQL, /discovery_writer_fence_v1/);
  const timestamp = source("docs/discovery/discovery-canonical-timestamp-v1.sql");
  assert.match(timestamp, /pairfi_discovery/);
  assert.match(timestamp, /ADD COLUMN "blockTimestamp" TIMESTAMP\(3\)/);
  assert.doesNotMatch(timestamp, /dexomo_canonical_test/);
  assert.doesNotMatch(timestamp, /UPDATE public\."CanonicalBlock"/);

  const v2 = resumeFromCheckpoint(checkpoint("uniswap-v2", 122046236n), null, 0n);
  const v4 = resumeFromCheckpoint(checkpoint("uniswap-v4", 121787235n), null, 0n);
  assert.equal(v2, 122046237n);
  assert.equal(v4, 121787236n);
  assert.notEqual(v2, HISTORICAL_CHAIN_HEAD);
  assert.notEqual(v4, HISTORICAL_CHAIN_HEAD);
  assert.equal(planHeadPublication({
    enabled: DISCOVERY_HEAD_PUBLICATION_ENABLED,
    chainId: 4663,
    fenceEpoch: 0n,
    safeHead: 122046236n,
    rawHead: HISTORICAL_CHAIN_HEAD,
    current: null,
  }).action, "reject");
  assert.throws(
    () => resolveLiveWriterControls({ ROBINHOOD_CHAIN_ID: "4663", DISCOVERY_VENUES: "uniswap-v3" }),
    /Invalid Discovery venue/,
  );
  assert.deepEqual([...LIVE_VENUE_IDS], ["uniswap-v4", "uniswap-v2"]);
  assert.equal(await storedContractReceiptBlock(), null);
  skipContractScanWhileDisabled();
  const scan = await collectIndexerContractWindow({
    enabled: false,
    chainId: 4663,
    headers: [{ number: 1n, hash: `0x${"ab".repeat(32)}`, parentHash: `0x${"cd".repeat(32)}` }],
    provider: {
      receipts: async () => { throw new Error("receipts must not be read"); },
      traces: async () => { throw new Error("traces must not be read"); },
    },
  });
  assert.equal(scan.blocks.length, 0);
  assert.throws(() => rejectCallerMetricCursor({ metricCursor: true }), ActivationRefused);
  assert.doesNotThrow(() => rejectCallerMetricCursor({}));
  const boot = source("lib/discovery/writer-startup.ts");
  const confirmBody = boot.slice(
    boot.indexOf("export async function confirmDiscoveryMetricCursor"),
    boot.indexOf("export async function bootDiscoveryWriter"),
  );
  assert.ok(confirmBody.indexOf("assertDiscoveryWriterMayStart(applied)") < confirmBody.indexOf("await defaultMetricCursorPreflight()"));
  assert.ok(boot.indexOf("await defaultMetricCursorPreflight()") < boot.indexOf("connect({ databaseUrl"));
  assert.equal(boot.slice(boot.indexOf("export async function bootDiscoveryWriter")).includes("preflight"), false);
  await refuseCanonicalDelete();
  await proveTimestampMigration();
  console.log("PASS activation readiness keeps canonical history and prepares blockTimestamp");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
