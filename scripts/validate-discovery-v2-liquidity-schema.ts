/**
 * Disposable PostgreSQL 16 proof of the unapplied V2 Mint/Burn and V4
 * ModifyLiquidity migration, writer persist/rewind, owner/grants, and
 * commit-fence required-table entries.
 * Refuses port 5432 and any database name containing pairfi.
 * Does not open a network RPC client or a production host.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { checkpointId } from "../lib/discovery/identity";
import { commitHistoricalRewind, commitVerifiedReplayWindow } from "../lib/discovery/persist";
import { INGEST_RECEIVER_ACTIVATION_APPROVED, INGEST_STAGING_MIGRATION_APPLIED } from "../lib/discovery/ingest/controls";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED, WRITER_COMMIT_FENCE_PRODUCTION_SQL } from "../lib/discovery/writer-commit-fence";
import {
  DISCOVERY_FENCE_TABLE_SQL,
  WRITER_FENCING_MIGRATION_APPLIED,
  bindWriterFence,
} from "../lib/discovery/writer-fence";
import { openWriterDatabase } from "../lib/discovery/writer-lock";
import type { HistoricalV2LiquidityDraft } from "../lib/discovery/v2";
import type { HistoricalV4LiquidityDraft } from "../lib/discovery/historical-liquidity-store";

const PG = "/opt/homebrew/opt/postgresql@16/bin";
const port = 55466;
const disposableDb = "dexomo_probe_v2_liquidity";
const productionDb = "dexomo_probe_v2_liq_prod";
const migratorRole = "discovery_migrator";
const POOL = `0x${"ab".repeat(20)}`;
const POOL_ID = `0x${"cd".repeat(32)}`;
const HASH_10 = `0x${"0a".repeat(32)}`;
const HASH_11 = `0x${"0b".repeat(32)}`;
const TX_MINT = `0x${"11".repeat(32)}`;
const TX_BURN = `0x${"22".repeat(32)}`;
const TX_V4 = `0x${"33".repeat(32)}`;
const SENDER = `0x${"44".repeat(20)}`;
const RECIPIENT = `0x${"55".repeat(20)}`;
const SALT = `0x${"66".repeat(32)}`;
const T0 = new Date("2026-06-01T00:01:00.000Z");
const T1 = new Date("2026-06-01T00:04:00.000Z");

function run(command: string, args: string[]) {
  const result = spawnSync(join(PG, command), args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
}

function readSql(name: string): string {
  return readFileSync(new URL(`../docs/discovery/${name}`, import.meta.url), "utf8");
}

async function configure(
  client: Client,
  applicationName: string,
  targetKey: string,
  confirmKey?: string,
  confirm?: string,
  target?: string,
) {
  await client.query("SELECT set_config('application_name', $1, false)", [applicationName]);
  const name = target ?? (await client.query<{ name: string }>("SELECT current_database() AS name")).rows[0]!.name;
  await client.query("SELECT set_config($1, $2, false)", [targetKey, name]);
  if (confirmKey && confirm) await client.query("SELECT set_config($1, $2, false)", [confirmKey, confirm]);
}

async function expectRefusal(client: Client, sql: string, pattern: RegExp) {
  await assert.rejects(() => client.query(sql), pattern);
  await client.query("ROLLBACK");
}

function mintDraft(blockNumber: bigint, blockHash: string): HistoricalV2LiquidityDraft {
  return {
    chainId: 4663,
    poolAddress: POOL,
    kind: "mint",
    blockNumber,
    blockHash,
    parentHash: HASH_10,
    txHash: TX_MINT,
    logIndex: 0,
    timestamp: T0,
    sender: SENDER,
    recipient: null,
    amount0: "10",
    amount1: "20",
  };
}

function burnDraft(): HistoricalV2LiquidityDraft {
  return {
    chainId: 4663,
    poolAddress: POOL,
    kind: "burn",
    blockNumber: 11n,
    blockHash: HASH_11,
    parentHash: HASH_10,
    txHash: TX_BURN,
    logIndex: 1,
    timestamp: T1,
    sender: SENDER,
    recipient: RECIPIENT,
    amount0: "3",
    amount1: "4",
  };
}

function v4Draft(): HistoricalV4LiquidityDraft {
  return {
    chainId: 4663,
    poolId: POOL_ID,
    blockNumber: 11n,
    blockHash: HASH_11,
    txHash: TX_V4,
    logIndex: 2,
    timestamp: T1,
    sender: SENDER,
    tickLower: -60,
    tickUpper: 60,
    liquidityDelta: "-7",
    salt: SALT,
  };
}

async function main() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(INGEST_STAGING_MIGRATION_APPLIED, false);
  assert.equal(INGEST_RECEIVER_ACTIVATION_APPROVED, false);
  assert.notEqual(port, 5432);
  assert.equal(/pairfi/i.test(disposableDb), false);
  assert.equal(/pairfi/i.test(productionDb), false);

  const production = readSql("discovery-v2-mint-burn-v4-liquidity-v1-production.sql");
  const disposableSql = readSql("discovery-v2-mint-burn-v4-liquidity-v1.sql");
  assert.match(production, /APPLIED to pairfi_discovery/);
  assert.match(disposableSql, /applied/i);
  assert.match(production, /current_user IS DISTINCT FROM 'discovery_migrator'/);
  assert.match(production, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\."HistoricalV2LiquidityEvent" TO discovery_writer/);
  assert.match(production, /GRANT SELECT ON TABLE public\."HistoricalV2LiquidityEvent" TO discovery_reader/);
  assert.match(production, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\."HistoricalV4LiquidityEvent" TO discovery_writer/);
  assert.match(production, /GRANT SELECT ON TABLE public\."HistoricalV4LiquidityEvent" TO discovery_reader/);
  assert.match(disposableSql, /dexomo_probe_v2_liquidity/);
  assert.match(disposableSql, /refuses port 5432/);
  assert.equal(WRITER_COMMIT_FENCE_PRODUCTION_SQL.includes("HistoricalV2LiquidityEvent"), true);
  assert.equal(WRITER_COMMIT_FENCE_PRODUCTION_SQL.includes("HistoricalV4LiquidityEvent"), true);
  assert.equal(WRITER_COMMIT_FENCE_PRODUCTION_SQL.includes("discovery-v2-mint-burn-v4-liquidity-v1-production.sql"), true);

  if (process.env.NODE_ENV === "production") throw new Error("liquidity schema proof refuses NODE_ENV=production");
  const dir = mkdtempSync(join(tmpdir(), "dexomo-v2-liquidity-"));
  const adminDisposableUrl = `postgresql://postgres@127.0.0.1:${port}/${disposableDb}`;
  const adminProdUrl = `postgresql://postgres@127.0.0.1:${port}/${productionDb}`;
  const migratorUrl = `postgresql://${migratorRole}@127.0.0.1:${port}/${productionDb}`;
  const writerUrl = `postgresql://discovery_writer@127.0.0.1:${port}/${productionDb}`;
  const readerUrl = `postgresql://discovery_reader@127.0.0.1:${port}/${productionDb}`;
  const admin = new Client({ connectionString: adminProdUrl });
  admin.on("error", () => undefined);
  try {
    run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
    run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir} -c timezone=UTC`]);
    run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", disposableDb]);
    run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", productionDb]);
    run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "pairfi"]);

    const disposable = new Client({ connectionString: adminDisposableUrl });
    disposable.on("error", () => undefined);
    await disposable.connect();
    const disposableIdentity = await disposable.query(
      `SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version`,
    );
    assert.equal(disposableIdentity.rows[0].name, disposableDb);
    assert.equal(Number(disposableIdentity.rows[0].port), port);
    assert.ok(Number(disposableIdentity.rows[0].version) >= 160000 && Number(disposableIdentity.rows[0].version) < 170000);
    await disposable.query(disposableSql);
    await disposable.query(`
      INSERT INTO "HistoricalV2LiquidityEvent" (
        id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
        sender, recipient, amount0, amount1
      ) VALUES (
        'mint', 4663, 'uniswap-v2', $1, 'mint', 10, $2, $3, 0, $4, $5, NULL, 10, 20
      )
    `, [POOL, HASH_10, TX_MINT, T0, SENDER]);
    await assert.rejects(
      () => disposable.query(`
        INSERT INTO "HistoricalV2LiquidityEvent" (
          id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
          sender, recipient, amount0, amount1
        ) VALUES (
          'bad-mint', 4663, 'uniswap-v2', $1, 'mint', 10, $2, $3, 1, $4, $5, $6, 1, 1
        )
      `, [POOL, HASH_10, TX_BURN, T0, SENDER, RECIPIENT]),
      /HistoricalV2LiquidityEvent_payload/,
    );
    await disposable.query(`
      INSERT INTO "HistoricalV4LiquidityEvent" (
        id, "chainId", "venueId", "poolId", "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
        sender, "tickLower", "tickUpper", "liquidityDelta", salt
      ) VALUES (
        'v4', 4663, 'uniswap-v4', $1, 11, $2, $3, 2, $4, $5, -60, 60, -7, $6
      )
    `, [POOL_ID, HASH_11, TX_V4, T1, SENDER, SALT]);
    await assert.rejects(
      () => disposable.query(`
        INSERT INTO "HistoricalV4LiquidityEvent" (
          id, "chainId", "venueId", "poolId", "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
          sender, "tickLower", "tickUpper", "liquidityDelta", salt
        ) VALUES (
          'bad-v4', 4663, 'uniswap-v4', $1, 11, $2, $3, 3, $4, $5, 60, -60, 1, $6
        )
      `, [POOL_ID, HASH_11, TX_MINT, T1, SENDER, SALT]),
      /HistoricalV4LiquidityEvent_ticks/,
    );
    await disposable.end();

    const pairfi = new Client({ connectionString: `postgresql://postgres@127.0.0.1:${port}/pairfi` });
    pairfi.on("error", () => undefined);
    await pairfi.connect();
    await expectRefusal(pairfi, disposableSql, /refuses database pairfi/);
    await pairfi.end();

    await admin.connect();
    const identity = await admin.query(
      `SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version`,
    );
    assert.equal(identity.rows[0].name, productionDb);
    assert.equal(Number(identity.rows[0].port), port);
    for (const name of readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
      await admin.query(readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8"));
    }
    await admin.query(`
      CREATE TABLE IF NOT EXISTS "CanonicalBlock" (
        projector text NOT NULL,
        "chainId" integer NOT NULL,
        number bigint NOT NULL,
        hash text NOT NULL,
        "parentHash" text NOT NULL,
        "blockTimestamp" timestamp(3),
        PRIMARY KEY (projector, "chainId", number)
      );
    `);
    // Frontend canonical_indexing creates CanonicalBlock without blockTimestamp.
    // CREATE TABLE IF NOT EXISTS is then a no-op, so add the discovery column.
    await admin.query(`ALTER TABLE "CanonicalBlock" ADD COLUMN IF NOT EXISTS "blockTimestamp" timestamp(3)`);
    await admin.query(DISCOVERY_FENCE_TABLE_SQL);
    await admin.query(`
      CREATE ROLE ${migratorRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      CREATE ROLE discovery_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      CREATE ROLE discovery_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      GRANT CONNECT ON DATABASE ${productionDb} TO ${migratorRole}, discovery_writer, discovery_reader;
      GRANT USAGE, CREATE ON SCHEMA public TO ${migratorRole};
      GRANT USAGE ON SCHEMA public TO discovery_writer, discovery_reader;
      ALTER TABLE "CanonicalBlock" OWNER TO ${migratorRole};
      ALTER TABLE "DiscoveryIndexerState" OWNER TO ${migratorRole};
      ALTER TABLE "DiscoveryMetricCursor" OWNER TO ${migratorRole};
    `);

    const migrator = new Client({ connectionString: migratorUrl });
    migrator.on("error", () => undefined);
    await migrator.connect();
    try {
      await configure(admin, "dexomo-v2-liquidity-migration", "dexomo.v2_liquidity_target", "dexomo.v2_liquidity_confirm", "apply-v2-mint-burn-v4-liquidity");
      await expectRefusal(admin, production, /must run as discovery_migrator/);
      await configure(migrator, "dexomo-v2-history-migration", "dexomo.v2_history_target", "dexomo.v2_history_confirm", "apply-v2-history");
      await migrator.query(readSql("discovery-v2-history-v1-production.sql"));
      await configure(migrator, "dexomo-v2-metrics-migration", "dexomo.v2_metrics_target", "dexomo.v2_metrics_confirm", "apply-v2-metrics");
      await migrator.query(readSql("discovery-v2-metrics-v1-production.sql"));
      await configure(migrator, "dexomo-v2-liquidity-migration", "dexomo.v2_liquidity_target");
      await expectRefusal(migrator, production, /confirm apply-v2-mint-burn-v4-liquidity/);
      await configure(migrator, "dexomo-v2-liquidity-migration", "dexomo.v2_liquidity_target", "dexomo.v2_liquidity_confirm", "apply-v2-mint-burn-v4-liquidity", "dexomo_wrong_target");
      await expectRefusal(migrator, production, /target does not match current_database/);
      await configure(migrator, "dexomo-v2-liquidity-migration", "dexomo.v2_liquidity_target", "dexomo.v2_liquidity_confirm", "apply-v2-mint-burn-v4-liquidity");
      await migrator.query(production);
      for (const table of ["HistoricalV2LiquidityEvent", "HistoricalV4LiquidityEvent"]) {
        const owner = await admin.query<{ owner: string }>(`
          SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid = format('public.%I', $1::text)::regclass
        `, [table]);
        assert.equal(owner.rows[0]?.owner, migratorRole);
      }
      const writer = new Client({ connectionString: writerUrl });
      const reader = new Client({ connectionString: readerUrl });
      writer.on("error", () => undefined);
      reader.on("error", () => undefined);
      await writer.connect();
      await reader.connect();
      try {
        await writer.query(`
          INSERT INTO "HistoricalV2LiquidityEvent" (
            id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
            sender, recipient, amount0, amount1
          ) VALUES (
            'writer-mint', 4663, 'uniswap-v2', $1, 'mint', 10, $2, $3, 9, $4, $5, NULL, 1, 1
          )
        `, [POOL, HASH_10, `0x${"77".repeat(32)}`, T0, SENDER]);
        assert.equal(Number((await reader.query(`SELECT count(*)::int AS count FROM "HistoricalV2LiquidityEvent"`)).rows[0].count), 1);
        await assert.rejects(
          () => reader.query(`DELETE FROM "HistoricalV2LiquidityEvent"`),
          /permission denied/i,
        );
        await writer.query(`DELETE FROM "HistoricalV2LiquidityEvent" WHERE id = 'writer-mint'`);
      } finally {
        await writer.end().catch(() => undefined);
        await reader.end().catch(() => undefined);
      }
    } finally {
      await migrator.end().catch(() => undefined);
    }

    const writerDb = await openWriterDatabase(adminProdUrl);
    setDiscoveryDatabaseForTests(writerDb.prisma);
    try {
      const fence = await writerDb.lock.claimFence();
      const eventId = checkpointId(4663, "uniswap-v2-events");
      await admin.query(`
        INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash", "blockTimestamp")
        VALUES
          ('discovery:4663:uniswap-v2-events', 4663, 10, $1, $2, $3),
          ('discovery:4663:uniswap-v2-events', 4663, 11, $4, $1, $5)
      `, [HASH_10, `0x${"09".repeat(32)}`, T0, HASH_11, T1]);
      await bindWriterFence(fence, () => commitVerifiedReplayWindow({
        checkpoint: { id: eventId, chainId: 4663, venueId: "uniswap-v2-events", lastBlock: 11n, safeBlock: 11n, startBlock: 10n },
        events: [],
        canonical: [],
        liquidityEvents: [mintDraft(10n, HASH_10), burnDraft()],
        v4LiquidityEvents: [v4Draft()],
      }));
      assert.equal(Number((await admin.query(`SELECT count(*)::int AS count FROM "HistoricalV2LiquidityEvent"`)).rows[0].count), 2);
      assert.equal(Number((await admin.query(`SELECT count(*)::int AS count FROM "HistoricalV4LiquidityEvent"`)).rows[0].count), 1);
      await bindWriterFence(fence, () => commitVerifiedReplayWindow({
        checkpoint: { id: eventId, chainId: 4663, venueId: "uniswap-v2-events", lastBlock: 11n, safeBlock: 11n, startBlock: 10n },
        events: [],
        canonical: [],
        liquidityEvents: [mintDraft(10n, HASH_10), burnDraft()],
        v4LiquidityEvents: [v4Draft()],
      }));
      assert.equal(Number((await admin.query(`SELECT count(*)::int AS count FROM "HistoricalV2LiquidityEvent"`)).rows[0].count), 2);
      await assert.rejects(
        () => bindWriterFence(fence, () => commitVerifiedReplayWindow({
          checkpoint: { id: eventId, chainId: 4663, venueId: "uniswap-v2-events", lastBlock: 11n, safeBlock: 11n, startBlock: 10n },
          events: [],
          canonical: [],
          liquidityEvents: [{ ...mintDraft(10n, HASH_11) }],
        })),
        /conflicts with the stored row/,
      );
      const rewound = await bindWriterFence(fence, () => commitHistoricalRewind({
        checkpoint: { id: eventId, chainId: 4663, venueId: "uniswap-v2-events", lastBlock: 11n, safeBlock: 11n, startBlock: 10n },
        ancestorNumber: 10n,
        ancestorHash: HASH_10,
      }));
      assert.equal(rewound.lastBlock, 10n);
      assert.equal(Number((await admin.query(`SELECT count(*)::int AS count FROM "HistoricalV2LiquidityEvent"`)).rows[0].count), 1);
      assert.equal(Number((await admin.query(`SELECT count(*)::int AS count FROM "HistoricalV4LiquidityEvent"`)).rows[0].count), 0);
      assert.equal((await admin.query(`SELECT kind FROM "HistoricalV2LiquidityEvent"`)).rows[0].kind, "mint");
      console.log("PASS unapplied V2 Mint/Burn and V4 ModifyLiquidity migration, persist, rewind, grants, and fence entries");
    } finally {
      setDiscoveryDatabaseForTests(null);
      await writerDb.release().catch(() => undefined);
    }
  } finally {
    await admin.end().catch(() => undefined);
    spawnSync(join(PG, "pg_ctl"), ["-D", dir, "-m", "fast", "-w", "stop"], { encoding: "utf8" });
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
