/**
 * Historical V2 metrics. The default run does not open a database.
 * The live section runs only for loopback dexomo_probe_v2_history on a port
 * other than 5432 when DEXOMO_V2_METRICS_EXECUTE=1.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { checkpointId } from "../lib/discovery/identity";
import { aggregateHistoricalV2Metrics, planHistoricalV2Metrics } from "../lib/discovery/historical-metrics";
import { HISTORICAL_V2_METRIC_CURSOR_ID } from "../lib/discovery/historical-metrics";
import { commitHistoricalMetricsWindow, rewindHistoricalV2Metrics } from "../lib/discovery/historical-metric-store";
import { invalidateHistoricalV2Fork } from "../lib/discovery/historical-store";
import type { HistoricalV2EventDraft } from "../lib/discovery/historical-store";
import { commitHistoricalRewind, commitVerifiedReplayWindow } from "../lib/discovery/persist";
import { pruneDiscovery } from "../lib/discovery/storage";
import { startDiscoveryHistoricalMetrics } from "../indexer/discovery/historical-metrics";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import {
  DISCOVERY_FENCE_ROLE,
  DISCOVERY_FENCE_TABLE_SQL,
  WRITER_FENCE_CLAIM_SQL,
  WRITER_FENCING_MIGRATION_APPLIED,
  WriterFenceStale,
  bindWriterFence,
  guardWriterFence,
  writerFenceFromClaim,
} from "../lib/discovery/writer-fence";

const POOL = `0x${"ab".repeat(20)}`;
const POOL2 = `0x${"cd".repeat(20)}`;
const UNIT = 10n ** 30n;
const HASH_10 = `0x${"0a".repeat(32)}`;
const HASH_11 = `0x${"0b".repeat(32)}`;
const HASH_12 = `0x${"0c".repeat(32)}`;
const PARENT = `0x${"09".repeat(32)}`;
const T0 = new Date("2026-06-01T00:01:00.000Z");
const T1 = new Date("2026-06-01T00:04:00.000Z");
const T2 = new Date("2026-06-01T00:06:00.000Z");
const T12 = new Date("2026-06-01T00:04:30.000Z");
const T14 = new Date("2026-06-01T00:07:00.000Z");
const HASH_13 = `0x${"0d".repeat(32)}`;
const HASH_14 = `0x${"0e".repeat(32)}`;

function swap(logIndex: number, block: bigint, hash: string, parent: string, tx: string, timestamp: Date, amounts: [string, string, string, string]): HistoricalV2EventDraft {
  return {
    chainId: 4663,
    poolAddress: POOL,
    kind: "swap",
    blockNumber: block,
    blockHash: hash,
    parentHash: parent,
    txHash: tx,
    logIndex,
    timestamp,
    sender: `0x${"11".repeat(20)}`,
    recipient: `0x${"22".repeat(20)}`,
    amount0In: amounts[0],
    amount1In: amounts[1],
    amount0Out: amounts[2],
    amount1Out: amounts[3],
    reserve0: null,
    reserve1: null,
  };
}

function sync(block: bigint, hash: string, parent: string, timestamp: Date): HistoricalV2EventDraft {
  return {
    chainId: 4663,
    poolAddress: POOL,
    kind: "sync",
    blockNumber: block,
    blockHash: hash,
    parentHash: parent,
    txHash: `0x${"bb".repeat(32)}`,
    logIndex: 2,
    timestamp,
    sender: null,
    recipient: null,
    amount0In: null,
    amount1In: null,
    amount0Out: null,
    amount1Out: null,
    reserve0: "1000",
    reserve1: "2500",
  };
}

function offline(): void {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  const events = [
    swap(1, 10n, HASH_10, PARENT, `0x${"aa".repeat(32)}`, T0, ["5", "0", "0", "9"]),
    sync(10n, HASH_10, PARENT, T0),
    swap(0, 11n, HASH_11, HASH_10, `0x${"cc".repeat(32)}`, T1, ["0", "4", "2", "0"]),
  ];
  const buckets = aggregateHistoricalV2Metrics(events);
  const five = buckets.find((row) => row.interval === "5m");
  assert.equal(five?.swapCount, 2);
  assert.equal(five?.volume0, "7");
  assert.equal(five?.volume1, "13");
  assert.equal(five?.syncCount, 1);
  assert.equal(five?.reserve0Close, "1000");
  assert.equal(five?.reserve1Close, "2500");
  assert.equal(five?.openTime.toISOString(), "2026-06-01T00:00:00.000Z");
  assert.equal(buckets.filter((row) => row.swapCount === 2).length, 3);
  assert.equal(aggregateHistoricalV2Metrics([]).length, 0);

  const behind = planHistoricalV2Metrics({
    eventStart: null,
    eventLast: null,
    metricLast: null,
    requestedFrom: 10n,
    requestedTo: 11n,
  });
  assert.equal(behind.blocked, "event-coverage-behind");
  const gap = planHistoricalV2Metrics({
    eventStart: 10n,
    eventLast: 12n,
    metricLast: 10n,
    requestedFrom: 12n,
    requestedTo: 12n,
  });
  assert.equal(gap.blocked, "metric-gap");
  const ahead = planHistoricalV2Metrics({
    eventStart: 10n,
    eventLast: 11n,
    metricLast: 12n,
    requestedFrom: 13n,
    requestedTo: 13n,
  });
  assert.equal(ahead.blocked, "metric-ahead");
  const capped = planHistoricalV2Metrics({
    eventStart: 10n,
    eventLast: 11n,
    metricLast: null,
    requestedFrom: 10n,
    requestedTo: 20n,
  });
  assert.equal(capped.to, 11n);
  assert.equal(capped.blocked, null);

  const sql = readFileSync(new URL("../docs/discovery/discovery-v2-metrics-v1.sql", import.meta.url), "utf8");
  assert.match(sql, /NOT APPLIED/);
  assert.doesNotMatch(sql, /DROP TABLE/i);
  assert.doesNotMatch(sql, /ALTER TABLE "HistoricalV2Event"/);
  const indexer = readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
  assert.equal(indexer.includes("historical-metrics"), false);
  console.log("PASS v2 metrics: raw volume is derived, price and USD stay unavailable, gaps do not advance");
}

function probeUrl(): string {
  const value = process.env.DEXOMO_PROBE_DATABASE_URL?.trim() ?? "";
  const url = new URL(value);
  const database = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  if (url.hostname !== "127.0.0.1" || url.port === "5432" || database !== "dexomo_probe_v2_history") {
    throw new Error("Refusing the v2 metrics probe URL.");
  }
  if (/pairfi/i.test(value)) throw new Error("Refusing a pairfi database.");
  return value;
}

async function bucket(admin: Client, interval: string, pool = POOL, open = "2026-06-01T00:00:00.000Z"): Promise<{ swapCount: number; volume0: string; volume1: string; syncCount: number; reserve0: string | null; reserve1: string | null }> {
  const row = (await admin.query(`
    SELECT "swapCount"::int AS "swapCount", volume0::text AS volume0, volume1::text AS volume1,
      "syncCount"::int AS "syncCount", "reserve0Close"::text AS reserve0, "reserve1Close"::text AS reserve1
    FROM "HistoricalV2MetricBucket"
    WHERE interval = $1 AND "poolAddress" = $2 AND "openTime" = $3
  `, [interval, pool, open])).rows[0];
  return {
    swapCount: Number(row?.swapCount),
    volume0: String(row?.volume0),
    volume1: String(row?.volume1),
    syncCount: Number(row?.syncCount),
    reserve0: row?.reserve0 == null ? null : String(row.reserve0),
    reserve1: row?.reserve1 == null ? null : String(row.reserve1),
  };
}

async function live(): Promise<void> {
  const connectionString = probeUrl();
  const admin = new Client({ connectionString });
  await admin.connect();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  setDiscoveryDatabaseForTests(prisma);
  try {
    await admin.query(readFileSync(new URL("../docs/discovery/discovery-v2-history-v1.sql", import.meta.url), "utf8"));
    await admin.query(readFileSync(new URL("../docs/discovery/discovery-v2-metrics-v1.sql", import.meta.url), "utf8"));
    await admin.query(`TRUNCATE "HistoricalV2Event", "HistoricalV2MetricBucket"`);
    await admin.query(DISCOVERY_FENCE_TABLE_SQL);
    await admin.query(`
      DROP TABLE IF EXISTS "DiscoveredSwap";
      DROP TABLE IF EXISTS "DiscoveredCandle";
      DROP TABLE IF EXISTS "DiscoveryMetricBucket";
      DROP TABLE IF EXISTS "LiquiditySnapshot";
      DROP TABLE IF EXISTS "CanonicalBlock";
      DROP TABLE IF EXISTS "DiscoveryIndexerState";
      DROP TABLE IF EXISTS "DiscoveryMetricCursor";
      DROP TABLE IF EXISTS "DiscoveredMarket";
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
      CREATE TABLE "DiscoveredSwap" (id text PRIMARY KEY, timestamp timestamptz NOT NULL);
      CREATE TABLE "DiscoveredCandle" ("marketId" text, "interval" text, "openTime" timestamptz);
      CREATE TABLE "DiscoveryMetricBucket" ("marketId" text, "openTime" timestamptz, "quoteAmount" numeric);
      CREATE TABLE "LiquiditySnapshot" (id text PRIMARY KEY);
      CREATE TABLE "DiscoveredMarket" (
        id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL, "poolAddress" text NOT NULL
      );
    `);
    await admin.query(
      `INSERT INTO "DiscoveredMarket" (id, "chainId", "venueId", "poolAddress") VALUES ('4663:uniswap-v2:pool', 4663, 'uniswap-v2', $1)`,
      [POOL],
    );
    const claimed = await admin.query<{ epoch: string }>(WRITER_FENCE_CLAIM_SQL, [4663, DISCOVERY_FENCE_ROLE, 1]);
    const fence = writerFenceFromClaim(4663, 1, BigInt(String(claimed.rows[0]?.epoch)));
    const checkpoint = {
      id: checkpointId(4663, "uniswap-v2-events"),
      chainId: 4663,
      venueId: "uniswap-v2-events",
      lastBlock: 11n,
      safeBlock: 11n,
      startBlock: 10n,
    };
    const events = [
      swap(1, 10n, HASH_10, PARENT, `0x${"aa".repeat(32)}`, T0, ["5", "0", "0", "9"]),
      sync(10n, HASH_10, PARENT, T0),
      swap(0, 11n, HASH_11, HASH_10, `0x${"cc".repeat(32)}`, T1, ["0", "4", "2", "0"]),
    ];
    await bindWriterFence(fence, () => commitVerifiedReplayWindow({
      checkpoint,
      events,
      canonical: [
        { number: 10n, hash: HASH_10, parentHash: PARENT, timestamp: T0 },
        { number: 11n, hash: HASH_11, parentHash: HASH_10, timestamp: T1 },
      ],
    }));
    await prisma.$executeRaw`
      INSERT INTO "HistoricalV2Event" (
        id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
        "amount0In", "amount1In", "amount0Out", "amount1Out"
      )
      SELECT '4663:0x' || lpad(to_hex(g), 64, '0') || ':1', 4663, 'uniswap-v2', ${POOL2}, 'swap', 10, ${HASH_10},
        '0x' || lpad(to_hex(g), 64, '0'), 1, ${T0}, ${UNIT.toString()}::numeric, 0, 0, 0
      FROM generate_series(1, 500) AS g`;
    const beforeHeap = process.memoryUsage().heapUsed;
    const first = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 10n, toBlock: 10n, eventLast: 11n }));
    const afterHeap = process.memoryUsage().heapUsed;
    assert.ok(afterHeap < 256 * 1024 * 1024, `heap ${afterHeap} after folding 500 events from ${beforeHeap}`);
    console.log(`historical metric fold heap delta bytes=${afterHeap - beforeHeap}`);
    assert.equal(first.outcome, "derived");
    assert.equal(first.cursor.lastBlock, 10n);
    assert.equal((await bucket(admin, "5m", POOL2)).volume0, (500n * UNIT).toString());
    let five = await bucket(admin, "5m");
    assert.equal(five.swapCount, 1);
    assert.equal(five.volume0, "5");
    assert.equal(five.volume1, "9");
    const second = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 11n, toBlock: 11n, eventLast: 11n }));
    assert.equal(second.cursor.lastBlock, 11n);
    five = await bucket(admin, "5m");
    assert.equal(five.swapCount, 2);
    assert.equal(five.volume0, "7");
    assert.equal(five.volume1, "13");
    assert.equal((await bucket(admin, "5m", POOL2)).volume0, (500n * UNIT).toString());
    assert.equal((await bucket(admin, "5m", POOL2)).swapCount, 500);
    assert.equal(five.syncCount, 1);
    assert.equal(five.reserve0, "1000");
    assert.equal(five.reserve1, "2500");

    await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 11n, toBlock: 11n, eventLast: 11n }));
    five = await bucket(admin, "5m");
    assert.equal(five.volume0, "7");
    assert.equal(five.swapCount, 2);
    const span = (await admin.query(`SELECT "firstBlock"::text AS first, "lastBlock"::text AS last FROM "HistoricalV2MetricBucket" WHERE interval = '5m' AND "poolAddress" = $1 AND "openTime" = '2026-06-01T00:00:00.000Z'`, [POOL])).rows[0];
    assert.equal(span?.first, "10");
    assert.equal(span?.last, "11");

    const bounded = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 11n, toBlock: 11n, eventLast: 11n, maxEvents: 2 }));
    assert.equal(bounded.cursor.lastBlock, 11n);
    assert.equal((await bucket(admin, "5m")).volume0, "7");

    const atCursor = await bindWriterFence(fence, () => commitHistoricalRewind({
      checkpoint: { ...checkpoint, lastBlock: 11n, safeBlock: 11n },
      ancestorNumber: 11n,
      ancestorHash: HASH_11,
    }));
    assert.equal(atCursor.lastBlock, 11n);
    assert.equal((await bucket(admin, "5m")).volume0, "7");
    assert.equal((await bucket(admin, "5m", POOL2)).volume0, (500n * UNIT).toString());

    await assert.rejects(() => bindWriterFence(fence, () => prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
      await tx.$executeRaw`
        INSERT INTO "HistoricalV2MetricBucket" (
          "chainId", "poolAddress", interval, "openTime", "swapCount", volume0, volume1, "syncCount", "reserve0Close", "reserve1Close", "firstBlock", "lastBlock"
        ) VALUES (4663, ${POOL}, '5m', ${new Date("2026-06-01T00:05:00.000Z")}, 9, 99, 99, 0, NULL, NULL, 12, 12)`;
      await tx.$executeRaw`UPDATE "DiscoveryMetricCursor" SET "lastBlock" = 99 WHERE id = ${HISTORICAL_V2_METRIC_CURSOR_ID}`;
      throw new Error("interrupted metrics");
    })), /interrupted metrics/);
    assert.equal((await bucket(admin, "5m")).volume0, "7");
    assert.equal((await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryMetricCursor" WHERE id = $1`, [HISTORICAL_V2_METRIC_CURSOR_ID])).rows[0]?.last, "11");

    await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 13, "safeBlock" = 13 WHERE id = $1`, [checkpoint.id]);
    await admin.query(`
      INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash", "blockTimestamp") VALUES
        ('discovery:4663:uniswap-v2-events', 4663, 12, $1, $2, $3),
        ('discovery:4663:uniswap-v2-events', 4663, 13, $4, $1, $5)
    `, [HASH_12, HASH_11, T12, HASH_13, T2]);
    const tx12 = `0x${"12".repeat(32)}`;
    const tx13 = `0x${"13".repeat(32)}`;
    await prisma.$executeRaw`
      INSERT INTO "HistoricalV2Event" (
        id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
        "amount0In", "amount1In", "amount0Out", "amount1Out"
      ) VALUES
        ('4663:0x1212:1', 4663, 'uniswap-v2', ${POOL}, 'swap', 12, ${HASH_12}, ${tx12}, 1, ${T12}, 1, 0, 0, 1),
        ('4663:0x1313:1', 4663, 'uniswap-v2', ${POOL}, 'swap', 13, ${HASH_13}, ${tx13}, 1, ${T2}, 3, 0, 0, 3)`;
    const third = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 12n, toBlock: 12n, eventLast: 13n }));
    assert.equal(third.cursor.lastBlock, 12n);
    five = await bucket(admin, "5m");
    assert.equal(five.swapCount, 3);
    assert.equal(five.volume0, "8");
    assert.equal(five.volume1, "14");
    const nextCandle = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 13n, toBlock: 13n, eventLast: 13n }));
    assert.equal(nextCandle.cursor.lastBlock, 13n);
    const later = await bucket(admin, "5m", POOL, "2026-06-01T00:05:00.000Z");
    assert.equal(later.swapCount, 1);
    assert.equal(later.volume0, "3");
    assert.equal(later.volume1, "3");
    const hour = await bucket(admin, "1h");
    assert.equal(hour.volume0, "11");
    assert.equal(hour.volume1, "17");
    assert.equal((await bucket(admin, "5m")).volume0, "8");

    await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 14, "safeBlock" = 14 WHERE id = $1`, [checkpoint.id]);
    await admin.query(`
      INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash", "blockTimestamp")
      VALUES ('discovery:4663:uniswap-v2-events', 4663, 14, $1, $2, $3)
    `, [HASH_14, HASH_13, T14]);
    const empty = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 14n, toBlock: 14n, eventLast: 14n }));
    assert.equal(empty.outcome, "empty");
    assert.equal(empty.cursor.lastBlock, 14n);
    assert.equal((await bucket(admin, "5m")).swapCount, 3);

    await admin.query(`INSERT INTO "DiscoveredSwap" (id, timestamp) VALUES ('old-raw', $1)`, [new Date("2026-05-22T17:58:25.000Z")]);
    await bindWriterFence(fence, () => pruneDiscovery(prisma, new Date("2026-12-17T12:00:00.000Z")));
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "DiscoveredSwap"`)).rows[0]?.count), 0);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event" WHERE "poolAddress" = $1`, [POOL])).rows[0]?.count), 5);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event" WHERE "poolAddress" = $1`, [POOL2])).rows[0]?.count), 500);
    assert.equal((await bucket(admin, "5m")).volume0, "8");

    await assert.rejects(() => bindWriterFence(fence, () => prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
      await invalidateHistoricalV2Fork(tx, { chainId: 4663, ancestorNumber: 10n, ancestorHash: HASH_10 });
      await rewindHistoricalV2Metrics(tx, { chainId: 4663, ancestorNumber: 10n });
      throw new Error("interrupted rewind");
    })), /interrupted rewind/);
    assert.equal((await bucket(admin, "5m")).volume0, "8");
    assert.equal((await bucket(admin, "5m", POOL, "2026-06-01T00:05:00.000Z")).volume0, "3");
    assert.equal((await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryMetricCursor" WHERE id = $1`, [HISTORICAL_V2_METRIC_CURSOR_ID])).rows[0]?.last, "14");

    await assert.rejects(
      () => bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 13n, toBlock: 13n, eventLast: 12n })),
      /cannot pass verified event coverage/,
    );

    const rewound = await bindWriterFence(fence, () => commitHistoricalRewind({
      checkpoint: { ...checkpoint, lastBlock: 14n, safeBlock: 14n },
      ancestorNumber: 10n,
      ancestorHash: HASH_10,
    }));
    assert.equal(rewound.lastBlock, 10n);
    five = await bucket(admin, "5m");
    assert.equal(five.swapCount, 1);
    assert.equal(five.volume0, "5");
    assert.equal(five.volume1, "9");
    assert.equal(five.reserve0, "1000");
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2MetricBucket" WHERE interval = '5m' AND "poolAddress" = $1 AND "openTime" = '2026-06-01T00:05:00.000Z'`, [POOL])).rows[0]?.count), 0);
    assert.equal((await bucket(admin, "1h")).volume0, "5");
    assert.equal((await bucket(admin, "5m", POOL2)).volume0, (500n * UNIT).toString());
    assert.equal((await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryMetricCursor" WHERE id = $1`, [HISTORICAL_V2_METRIC_CURSOR_ID])).rows[0]?.last, "10");

    await bindWriterFence(fence, () => commitVerifiedReplayWindow({
      checkpoint: { ...checkpoint, lastBlock: 11n, safeBlock: 11n },
      events: [swap(0, 11n, HASH_11, HASH_10, `0x${"cc".repeat(32)}`, T1, ["0", "4", "2", "0"])],
      canonical: [{ number: 11n, hash: HASH_11, parentHash: HASH_10, timestamp: T1 }],
    }));
    const replayed = await bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 11n, toBlock: 11n, eventLast: 11n }));
    assert.equal(replayed.cursor.lastBlock, 11n);
    assert.equal((await bucket(admin, "5m")).volume0, "7");
    assert.equal((await bucket(admin, "5m")).swapCount, 2);
    await bindWriterFence(fence, () => commitHistoricalRewind({
      checkpoint: { ...checkpoint, lastBlock: 11n, safeBlock: 11n },
      ancestorNumber: 10n,
      ancestorHash: HASH_10,
    }));
    assert.equal((await bucket(admin, "5m")).volume0, "5");

    await admin.query(`
      INSERT INTO "HistoricalV2Event" (
        id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
        "amount0In", "amount1In", "amount0Out", "amount1Out"
      ) VALUES (
        '4663:0xunverified:1', 4663, 'uniswap-v2', $1, 'swap', 11, $2, $3, 1, $4, 1, 0, 0, 1
      )`, [POOL, HASH_11, `0x${"ee".repeat(32)}`, T1]);
    await assert.rejects(
      () => bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 11n, toBlock: 11n, eventLast: 11n })),
      /unverified events/,
    );
    assert.equal((await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryMetricCursor" WHERE id = $1`, [HISTORICAL_V2_METRIC_CURSOR_ID])).rows[0]?.last, "10");
    await admin.query(`
      INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash", "blockTimestamp")
      VALUES ('discovery:4663:uniswap-v2-events', 4663, 12, $1, $2, $3)
      ON CONFLICT DO NOTHING`, [HASH_12, HASH_11, T2]);
    await assert.rejects(
      () => bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 12n, toBlock: 12n, eventLast: 12n })),
      /gap/,
    );

    await admin.query(WRITER_FENCE_CLAIM_SQL, [4663, DISCOVERY_FENCE_ROLE, 1]);
    await assert.rejects(
      () => bindWriterFence(fence, () => commitHistoricalMetricsWindow({ fromBlock: 11n, toBlock: 11n, eventLast: 11n })),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    console.log("PASS durable V2 metrics on dexomo_probe_v2_history: volume 7/13, replay, rollback, empty window, retention, reorg to 5/9, unverified block, stale epoch");
  } finally {
    setDiscoveryDatabaseForTests(null);
    await prisma.$disconnect();
    await admin.end();
  }
}

async function activation(): Promise<void> {
  const saved = {
    flag: process.env.DISCOVERY_HISTORICAL_METRICS,
    from: process.env.DISCOVERY_METRICS_FROM,
    to: process.env.DISCOVERY_METRICS_TO,
    windows: process.env.DISCOVERY_METRICS_MAX_WINDOWS,
  };
  process.env.DISCOVERY_HISTORICAL_METRICS = "1";
  process.env.DISCOVERY_METRICS_FROM = "10";
  process.env.DISCOVERY_METRICS_TO = "11";
  process.env.DISCOVERY_METRICS_MAX_WINDOWS = "1";
  try {
    let database = 0;
    await assert.rejects(
      () => startDiscoveryHistoricalMetrics({
        connect: async () => {
          database += 1;
          throw new Error("database connection attempted");
        },
      }),
      /LIVE_PRODUCTION_ACTIVATION_APPROVED/,
    );
    assert.equal(database, 0);
  } finally {
    if (saved.flag == null) delete process.env.DISCOVERY_HISTORICAL_METRICS;
    else process.env.DISCOVERY_HISTORICAL_METRICS = saved.flag;
    if (saved.from == null) delete process.env.DISCOVERY_METRICS_FROM;
    else process.env.DISCOVERY_METRICS_FROM = saved.from;
    if (saved.to == null) delete process.env.DISCOVERY_METRICS_TO;
    else process.env.DISCOVERY_METRICS_TO = saved.to;
    if (saved.windows == null) delete process.env.DISCOVERY_METRICS_MAX_WINDOWS;
    else process.env.DISCOVERY_METRICS_MAX_WINDOWS = saved.windows;
  }
}

async function main() {
  offline();
  await activation();
  if (process.env.DEXOMO_V2_METRICS_EXECUTE !== "1") {
    console.log("PASS v2 metrics live PostgreSQL section was not started");
    return;
  }
  await live();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
