/**
 * Disposable PostgreSQL 16 proof of the real Prisma migration set plus the
 * unapplied V2 production history and metrics files.
 * Refuses port 5432 and any database name containing pairfi.
 * Does not open a network RPC client.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { USDG_ADDRESS } from "../lib/discovery/constants";
import { DiscoveryEngine, MemoryDiscoveryStore } from "../lib/discovery/engine";
import { checkpointId } from "../lib/discovery/identity";
import { commitHistoricalMetricsWindow } from "../lib/discovery/historical-metric-store";
import { commitHistoricalRewind, commitVerifiedReplayWindow, persistEngine } from "../lib/discovery/persist";
import { applyLiveWindow } from "../lib/discovery/live-storage";
import type { DiscoverySwapRecord } from "../lib/discovery/types";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import {
  DISCOVERY_FENCE_ROLE,
  DISCOVERY_FENCE_TABLE_SQL,
  WRITER_FENCE_CLAIM_SQL,
  WRITER_FENCING_MIGRATION_APPLIED,
  WriterFenceStale,
  bindWriterFence,
  writerFenceFromClaim,
} from "../lib/discovery/writer-fence";

const PG = "/opt/homebrew/opt/postgresql@16/bin";
const port = 55451;
const database = "dexomo_probe_v2_schema";
const role = "dexomo_probe_schema";
const migratorRole = "discovery_migrator";
const POOL = `0x${"ab".repeat(20)}`;
const HASH_10 = `0x${"0a".repeat(32)}`;
const HASH_11 = `0x${"0b".repeat(32)}`;
const PARENT = `0x${"09".repeat(32)}`;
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

async function configure(client: Client, applicationName: string, targetKey: string, confirmKey?: string, confirm?: string, target?: string) {
  await client.query("SELECT set_config('application_name', $1, false)", [applicationName]);
  const name = target ?? (await client.query<{ name: string }>("SELECT current_database() AS name")).rows[0]!.name;
  await client.query("SELECT set_config($1, $2, false)", [targetKey, name]);
  if (confirmKey && confirm) await client.query("SELECT set_config($1, $2, false)", [confirmKey, confirm]);
}

async function expectRefusal(client: Client, sql: string, pattern: RegExp) {
  await assert.rejects(() => client.query(sql), pattern);
  await client.query("ROLLBACK");
}

async function grants(client: Client) {
  const result = await client.query<{ table_name: string; grantee: string; privilege_type: string }>(`
    SELECT table_name, grantee, privilege_type
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND table_name IN ('CanonicalBlock', 'DiscoveryIndexerState', 'DiscoveryMetricCursor')
    ORDER BY 1, 2, 3
  `);
  return result.rows;
}

async function main() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.notEqual(port, 5432);
  assert.equal(/pairfi/i.test(database), false);
  const history = readSql("discovery-v2-history-v1-production.sql");
  const metrics = readSql("discovery-v2-metrics-v1-production.sql");
  assert.match(history, /NOT APPLIED/);
  assert.match(metrics, /NOT APPLIED/);
  assert.doesNotMatch(history, /IS DISTINCT FROM 'dexomo_probe_v2_history'/);
  assert.match(readSql("discovery-v2-history-v1.sql"), /dexomo_probe_v2_history/);
  assert.match(readSql("discovery-v2-production-recovery.md"), /Restore the backup/);
  assert.match(history, /current_user IS DISTINCT FROM 'discovery_migrator'/);
  assert.match(metrics, /current_user IS DISTINCT FROM 'discovery_migrator'/);
  assert.match(history, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\."HistoricalV2Event" TO discovery_writer/);
  assert.match(history, /GRANT SELECT ON TABLE public\."HistoricalV2Event" TO discovery_reader/);
  assert.match(metrics, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\."HistoricalV2MetricBucket" TO discovery_writer/);
  assert.match(metrics, /GRANT SELECT ON TABLE public\."HistoricalV2MetricBucket" TO discovery_reader/);
  for (const name of ["discovery-v2-history-v1-production-verify.sql", "discovery-v2-metrics-v1-production-verify.sql"]) {
    const verify = readSql(name);
    assert.match(verify, /SET TRANSACTION READ ONLY/);
    assert.match(verify, /ROLLBACK/);
    assert.match(verify, /current_user IS DISTINCT FROM 'discovery_migrator'/);
    assert.doesNotMatch(verify, /^\s*(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|GRANT)\b/im);
  }

  if (process.env.NODE_ENV === "production") throw new Error("schema proof refuses NODE_ENV=production");
  const dir = mkdtempSync(join(tmpdir(), "dexomo-v2-schema-"));
  const adminUrl = `postgresql://postgres@127.0.0.1:${port}/${database}`;
  const probeUrl = `postgresql://${role}@127.0.0.1:${port}/${database}`;
  const migratorUrl = `postgresql://${migratorRole}@127.0.0.1:${port}/${database}`;
  const admin = new Client({ connectionString: adminUrl });
  admin.on("error", () => undefined);
  try {
    run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
    run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir} -c timezone=UTC`]);
    run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", database]);
    await admin.connect();
    const identity = await admin.query(`SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version`);
    assert.equal(identity.rows[0].name, database);
    assert.equal(Number(identity.rows[0].port), port);
    assert.ok(Number(identity.rows[0].version) >= 160000 && Number(identity.rows[0].version) < 170000);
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
        PRIMARY KEY (projector, "chainId", number),
        CONSTRAINT "CanonicalBlock_chain_4663" CHECK ("chainId" = 4663),
        CONSTRAINT "CanonicalBlock_hash_shape" CHECK (hash ~ '^0x[0-9a-f]{64}$' AND "parentHash" ~ '^0x[0-9a-f]{64}$')
      );
      CREATE INDEX IF NOT EXISTS "CanonicalBlock_projector_chainId_hash_idx"
        ON "CanonicalBlock" (projector, "chainId", hash);
    `);
    await admin.query(DISCOVERY_FENCE_TABLE_SQL);
    await admin.query(`
      CREATE ROLE ${migratorRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      CREATE ROLE discovery_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      CREATE ROLE discovery_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      GRANT CONNECT ON DATABASE ${database} TO ${migratorRole}, discovery_writer, discovery_reader, ${role};
      GRANT USAGE, CREATE ON SCHEMA public TO ${migratorRole};
      GRANT USAGE, CREATE ON SCHEMA public TO ${role};
      GRANT USAGE ON SCHEMA public TO discovery_writer, discovery_reader;
      ALTER TABLE "CanonicalBlock" OWNER TO ${migratorRole};
      ALTER TABLE "DiscoveryIndexerState" OWNER TO ${migratorRole};
      ALTER TABLE "DiscoveryMetricCursor" OWNER TO ${migratorRole};
    `);
    const existingGrants = await grants(admin);
    const probe = new Client({ connectionString: probeUrl });
    const migrator = new Client({ connectionString: migratorUrl });
    probe.on("error", () => undefined);
    migrator.on("error", () => undefined);
    await probe.connect();
    await migrator.connect();
    try {
      await configure(probe, "dexomo-v2-history-migration", "dexomo.v2_history_target", "dexomo.v2_history_confirm", "apply-v2-history");
      await expectRefusal(probe, history, /must run as discovery_migrator/);
      assert.equal((await admin.query(`SELECT to_regclass('public."HistoricalV2Event"') AS rel`)).rows[0].rel, null);
      await configure(migrator, "dexomo-v2-history-migration", "dexomo.v2_history_target");
      await expectRefusal(migrator, history, /confirm apply-v2-history/);
      assert.equal((await admin.query(`SELECT to_regclass('public."HistoricalV2Event"') AS rel`)).rows[0].rel, null);
      await configure(migrator, "dexomo-v2-history-migration", "dexomo.v2_history_target", "dexomo.v2_history_confirm", "apply-v2-history", "dexomo_wrong_target");
      await expectRefusal(migrator, history, /target does not match current_database/);
      assert.equal((await admin.query(`SELECT to_regclass('public."HistoricalV2Event"') AS rel`)).rows[0].rel, null);
      await configure(migrator, "dexomo-v2-history-migration", "dexomo.v2_history_target", "dexomo.v2_history_confirm", "apply-v2-history");
      await migrator.query(history);
      const historyOwner = await admin.query<{ owner: string }>(`
        SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid = 'public."HistoricalV2Event"'::regclass
      `);
      assert.equal(historyOwner.rows[0]?.owner, migratorRole);
      await configure(probe, "dexomo-v2-metrics-migration", "dexomo.v2_metrics_target", "dexomo.v2_metrics_confirm", "apply-v2-metrics");
      await expectRefusal(probe, metrics, /must run as discovery_migrator/);
      assert.equal((await admin.query(`SELECT to_regclass('public."HistoricalV2MetricBucket"') AS rel`)).rows[0].rel, null);
      await configure(migrator, "dexomo-v2-metrics-migration", "dexomo.v2_metrics_target");
      await expectRefusal(migrator, metrics, /confirm apply-v2-metrics/);
      assert.equal((await admin.query(`SELECT to_regclass('public."HistoricalV2MetricBucket"') AS rel`)).rows[0].rel, null);
      await configure(migrator, "dexomo-v2-metrics-migration", "dexomo.v2_metrics_target", "dexomo.v2_metrics_confirm", "apply-v2-metrics", "dexomo_wrong_target");
      await expectRefusal(migrator, metrics, /target does not match current_database/);
      assert.equal((await admin.query(`SELECT to_regclass('public."HistoricalV2MetricBucket"') AS rel`)).rows[0].rel, null);
      await configure(migrator, "dexomo-v2-metrics-migration", "dexomo.v2_metrics_target", "dexomo.v2_metrics_confirm", "apply-v2-metrics");
      await migrator.query(metrics);
      const metricOwner = await admin.query<{ owner: string }>(`
        SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid = 'public."HistoricalV2MetricBucket"'::regclass
      `);
      assert.equal(metricOwner.rows[0]?.owner, migratorRole);
      assert.deepEqual(await grants(admin), existingGrants);
      const beforeVerify = await admin.query(`
        SELECT
          (SELECT count(*)::int FROM "HistoricalV2Event") AS events,
          (SELECT count(*)::int FROM "HistoricalV2MetricBucket") AS buckets,
          (SELECT count(*)::int FROM "DiscoveryMetricCursor") AS cursors
      `);
      await configure(migrator, "dexomo-v2-history-verify", "dexomo.v2_history_target");
      await migrator.query(readSql("discovery-v2-history-v1-production-verify.sql"));
      await configure(migrator, "dexomo-v2-metrics-verify", "dexomo.v2_metrics_target");
      await migrator.query(readSql("discovery-v2-metrics-v1-production-verify.sql"));
      const afterVerify = await admin.query(`
        SELECT
          (SELECT count(*)::int FROM "HistoricalV2Event") AS events,
          (SELECT count(*)::int FROM "HistoricalV2MetricBucket") AS buckets,
          (SELECT count(*)::int FROM "DiscoveryMetricCursor") AS cursors
      `);
      assert.deepEqual(afterVerify.rows[0], beforeVerify.rows[0]);
      assert.equal(Number(afterVerify.rows[0].events), 0);
      await admin.query("BEGIN");
      await admin.query("SET LOCAL ROLE discovery_writer");
      await admin.query(`
        INSERT INTO "HistoricalV2Event" (
          id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
          "amount0In", "amount1In", "amount0Out", "amount1Out"
        ) VALUES (
          'probe', 4663, 'uniswap-v2', $1, 'swap', 1, $2, $2, 0, $3, 1, 0, 0, 1
        )
      `, [POOL, HASH_10, T0]);
      await admin.query("ROLLBACK");
      await admin.query("BEGIN");
      await admin.query("SET LOCAL ROLE discovery_reader");
      assert.equal(Number((await admin.query(`SELECT count(*)::int AS count FROM "HistoricalV2Event"`)).rows[0].count), 0);
      await assert.rejects(() => admin.query(`
        INSERT INTO "HistoricalV2Event" (
          id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
          "amount0In", "amount1In", "amount0Out", "amount1Out"
        ) VALUES (
          'probe', 4663, 'uniswap-v2', $1, 'swap', 1, $2, $2, 0, $3, 1, 0, 0, 1
        )
      `, [POOL, HASH_10, T0]), /permission denied/i);
      await admin.query("ROLLBACK");
    } finally {
      await probe.end().catch(() => undefined);
      await migrator.end().catch(() => undefined);
    }

    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: adminUrl }) });
    setDiscoveryDatabaseForTests(prisma);
    try {
      const claimed = await admin.query<{ epoch: string }>(WRITER_FENCE_CLAIM_SQL, [4663, DISCOVERY_FENCE_ROLE, 1]);
      const fence = writerFenceFromClaim(4663, 1, BigInt(String(claimed.rows[0]?.epoch)));
      const eventId = checkpointId(4663, "uniswap-v2-events");
      await admin.query(`
        INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash", "blockTimestamp")
        VALUES
          ('discovery:4663:uniswap-v2-events', 4663, 10, $1, $2, $3),
          ('discovery:4663:uniswap-v2-events', 4663, 11, $4, $1, $5)
      `, [HASH_10, PARENT, T0, HASH_11, T1]);
      await admin.query(`
        INSERT INTO "HistoricalV2Event" (
          id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
          "amount0In", "amount1In", "amount0Out", "amount1Out"
        )
        SELECT '4663:0x' || lpad(to_hex(g), 64, '0') || ':1', 4663, 'uniswap-v2', $1, 'swap', 10, $2,
          '0x' || lpad(to_hex(g), 64, '0'), 1, $3, 1, 0, 0, 0
        FROM generate_series(1, 100001) AS g
      `, [POOL, HASH_10, T0]);
      await admin.query(`
        INSERT INTO "DiscoveryIndexerState" (id, "chainId", "venueId", "lastBlock", "safeBlock", "startBlock", "updatedAt")
        VALUES ($1, 4663, 'uniswap-v2-events', 10, 10, 10, now())
      `, [eventId]);
      const beforeHeap = process.memoryUsage().heapUsed;
      const derived = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 10n, toBlock: 10n, eventLast: 11n }));
      const afterHeap = process.memoryUsage().heapUsed;
      assert.ok(afterHeap < 256 * 1024 * 1024, `heap ${afterHeap} after folding 100001 events`);
      console.log(`schema fold heap delta bytes=${afterHeap - beforeHeap}`);
      assert.equal(derived.cursor.lastBlock, 10n);
      const hot = await admin.query(`
        SELECT "swapCount"::int AS swaps, volume0::text AS volume0
        FROM "HistoricalV2MetricBucket"
        WHERE "poolAddress" = $1 AND interval = '1d'
      `, [POOL]);
      assert.equal(hot.rows[0].swaps, 100001);
      assert.equal(hot.rows[0].volume0, "100001");
      await bindWriterFence(fence, () => commitVerifiedReplayWindow({
        checkpoint: { id: eventId, chainId: 4663, venueId: "uniswap-v2-events", lastBlock: 11n, safeBlock: 11n, startBlock: 10n },
        events: [{
          chainId: 4663,
          poolAddress: POOL,
          kind: "swap",
          blockNumber: 11n,
          blockHash: HASH_11,
          parentHash: HASH_10,
          txHash: `0x${"cc".repeat(32)}`,
          logIndex: 0,
          timestamp: T1,
          sender: `0x${"11".repeat(20)}`,
          recipient: `0x${"22".repeat(20)}`,
          amount0In: "3",
          amount1In: "0",
          amount0Out: "0",
          amount1Out: "4",
          reserve0: null,
          reserve1: null,
        }],
        canonical: [{ number: 11n, hash: HASH_11, parentHash: HASH_10, timestamp: T1 }],
      }));
      const extended = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 11n, toBlock: 11n, eventLast: 11n }));
      assert.equal(extended.cursor.lastBlock, 11n);
      const grown = await admin.query(`SELECT volume0::text AS volume0, "swapCount"::int AS swaps FROM "HistoricalV2MetricBucket" WHERE "poolAddress" = $1 AND interval = '1d'`, [POOL]);
      assert.equal(grown.rows[0].volume0, "100004");
      assert.equal(grown.rows[0].swaps, 100002);
      const rewound = await bindWriterFence(fence, () => commitHistoricalRewind({
        checkpoint: { id: eventId, chainId: 4663, venueId: "uniswap-v2-events", lastBlock: 11n, safeBlock: 11n, startBlock: 10n },
        ancestorNumber: 10n,
        ancestorHash: HASH_10,
      }));
      assert.equal(rewound.lastBlock, 10n);
      const restored = await admin.query(`SELECT volume0::text AS volume0, "swapCount"::int AS swaps FROM "HistoricalV2MetricBucket" WHERE "poolAddress" = $1 AND interval = '1d'`, [POOL]);
      assert.equal(restored.rows[0].volume0, "100001");
      assert.equal(restored.rows[0].swaps, 100001);
      assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event" WHERE "blockNumber" = 11`)).rows[0].count), 0);
      assert.equal((await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryMetricCursor" WHERE id = '4663:uniswap-v2-events-metrics'`)).rows[0].last, "10");

      await admin.query(`
        INSERT INTO "MarketVenue" (id, "venueId", name, protocol, "chainId", factory, version, "createdAt", "updatedAt")
        VALUES ('v2', 'uniswap-v2', 'v2', 'v2', 4663, 'factory', '2', now(), now());
      `);
      await admin.query(`
        INSERT INTO "DiscoveredAsset" (
          id, "chainId", address, "normalizedAddress", decimals, "firstSeenAt", "firstSeenBlock", source, "metadataStatus", "createdAt", "updatedAt"
        ) VALUES
          ('base', 4663, 'base', 'base', 18, now(), 1, 'test', 'RESOLVED', now(), now()),
          ('quote', 4663, $1, $2, 6, now(), 1, 'test', 'RESOLVED', now(), now())
      `, [USDG_ADDRESS, USDG_ADDRESS.toLowerCase()]);
      const marketId = "4663:uniswap-v2:pool";
      await admin.query(`
        INSERT INTO "DiscoveredMarket" (
          id, "marketKey", "chainId", "venueId", "venueRowId", "poolId", "baseAssetId", "quoteAssetId",
          currency0, currency1, "createdAt", "createdBlock", "discoveredAt", status, classification, "updatedAt"
        ) VALUES (
          $1, $1, 4663, 'uniswap-v2', 'v2', 'pool', 'base', 'quote', 'base', $2, now(), 1, now(), 'ACTIVE', 'OTHER_SUPPORTED_DEX', now()
        )
      `, [marketId, USDG_ADDRESS]);
      await admin.query(`
        INSERT INTO "DiscoveryIndexerState" (id, "chainId", "venueId", "lastBlock", "safeBlock", "startBlock", "updatedAt")
        VALUES ('4663:uniswap-v2', 4663, 'uniswap-v2', 1, 1, 1, now())
      `);
      const overflow = "1" + "0".repeat(78);
      const swap = (amount: string): DiscoverySwapRecord => ({
        id: `swap-${amount.length}`,
        marketId,
        txHash: `0x${"d0".repeat(32)}`,
        logIndex: 0,
        blockNumber: 2n,
        timestamp: new Date(),
        trader: null,
        sender: null,
        amount0: amount,
        amount1: "1",
        baseAmount: amount,
        quoteAmount: "1",
        priceQuote: "1",
        priceUsd: "1",
        side: "BUY",
        sqrtPriceX96: null,
        liquidity: null,
      });
      const store = new MemoryDiscoveryStore();
      store.insertSwap(swap(overflow));
      store.upsertCheckpoint({ id: "4663:uniswap-v2", chainId: 4663, venueId: "uniswap-v2", lastBlock: 3n, safeBlock: 3n, startBlock: 1n });
      const engine = new DiscoveryEngine(store, async () => ({ name: null, symbol: null, decimals: null }));
      await assert.rejects(
        () => bindWriterFence(fence, () => persistEngine(engine)),
        /overflows numeric/,
      );
      assert.equal((await prisma.discoveryIndexerState.findUniqueOrThrow({ where: { id: "4663:uniswap-v2" } })).lastBlock, 1n);
      assert.equal(await prisma.discoveredSwap.count(), 0);
      store.swaps.clear();
      store.insertSwap(swap(overflow));
      await assert.rejects(
        () => bindWriterFence(fence, () => prisma.$transaction(async (tx) => {
          await applyLiveWindow(tx, store, {
            id: "4663:uniswap-v2",
            chainId: 4663,
            venueId: "uniswap-v2",
            lastBlock: 2n,
            safeBlock: 2n,
            startBlock: 1n,
          }, { from: 2n, fromTime: new Date(Date.now() - 60_000), toTime: new Date(), complete: true }, "normal");
        })),
        /overflows numeric|numeric field overflow|22003/i,
      );
      assert.equal((await prisma.discoveryIndexerState.findUniqueOrThrow({ where: { id: "4663:uniswap-v2" } })).lastBlock, 1n);
      assert.equal(await prisma.discoveredSwap.count(), 0);

      await admin.query(WRITER_FENCE_CLAIM_SQL, [4663, DISCOVERY_FENCE_ROLE, 1]);
      await assert.rejects(
        () => bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 10n, toBlock: 10n, eventLast: 11n })),
        (error: unknown) => error instanceof WriterFenceStale,
      );
      console.log("PASS real-schema V2 history, 100001-event reorg, overflow rollback, and fence");
    } finally {
      setDiscoveryDatabaseForTests(null);
      await prisma.$disconnect();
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
