/**
 * Durable V2 history. The default run does not open a database.
 * The live section runs only when DEXOMO_V2_HISTORY_EXECUTE=1 and
 * DEXOMO_PROBE_DATABASE_URL names loopback dexomo_probe_v2_history on a port
 * other than 5432. Apply docs/discovery/discovery-v2-history-v1.sql there.
 * Do not point this at pairfi_discovery.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { checkpointId } from "../lib/discovery/identity";
import { canonicalHeadersForEvents } from "../lib/discovery/historical-store";
import { readHistoricalV2Events } from "../lib/discovery/historical-store";
import { persistHistoricalV2Events } from "../lib/discovery/historical-store";
import type { HistoricalV2EventDraft } from "../lib/discovery/historical-store";
import { commitHistoricalRewind, commitVerifiedReplayWindow } from "../lib/discovery/persist";
import { pruneDiscovery } from "../lib/discovery/storage";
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
const HASH_10 = `0x${"0a".repeat(32)}`;
const HASH_11 = `0x${"0b".repeat(32)}`;
const HASH_12 = `0x${"0c".repeat(32)}`;
const PARENT = `0x${"09".repeat(32)}`;
const OLD = new Date("2026-05-22T17:58:25.000Z");

function swap(logIndex: number, block: bigint, hash: string, parent: string, tx: string): HistoricalV2EventDraft {
  return {
    chainId: 4663,
    poolAddress: POOL,
    kind: "swap",
    blockNumber: block,
    blockHash: hash,
    parentHash: parent,
    txHash: tx,
    logIndex,
    timestamp: OLD,
    sender: `0x${"11".repeat(20)}`,
    recipient: `0x${"22".repeat(20)}`,
    amount0In: "5",
    amount1In: "0",
    amount0Out: "0",
    amount1Out: "9",
    reserve0: null,
    reserve1: null,
  };
}

function sync(block: bigint, hash: string, parent: string): HistoricalV2EventDraft {
  return {
    chainId: 4663,
    poolAddress: POOL,
    kind: "sync",
    blockNumber: block,
    blockHash: hash,
    parentHash: parent,
    txHash: `0x${"bb".repeat(32)}`,
    logIndex: 2,
    timestamp: OLD,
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
  const sql = readFileSync(new URL("../docs/discovery/discovery-v2-history-v1.sql", import.meta.url), "utf8");
  assert.match(sql, /NOT APPLIED/);
  assert.match(sql, /pairfi_discovery/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "HistoricalV2Event"/);
  assert.doesNotMatch(sql, /DROP TABLE/i);
  assert.doesNotMatch(sql, /ALTER TABLE "DiscoveredSwap"/);
  const prune = readFileSync(new URL("../lib/discovery/storage.ts", import.meta.url), "utf8");
  assert.equal(prune.includes("HistoricalV2Event"), false);
  const mismatch = canonicalHeadersForEvents(
    [{ number: 10n, hash: HASH_11, parentHash: PARENT, timestamp: OLD }],
    [swap(1, 10n, HASH_10, PARENT, `0x${"aa".repeat(32)}`)],
  );
  assert.equal(mismatch.ok, false);
  console.log("PASS v2 history schema stays additive and raw retention does not name the historical table");
}

function probeUrl(): string {
  const value = process.env.DEXOMO_PROBE_DATABASE_URL?.trim() ?? "";
  const url = new URL(value);
  const database = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  if (url.hostname !== "127.0.0.1" || url.port === "5432" || database !== "dexomo_probe_v2_history") {
    throw new Error("Refusing the v2 history probe URL. Use loopback dexomo_probe_v2_history on a port other than 5432.");
  }
  if (/pairfi/i.test(value)) throw new Error("Refusing a pairfi database.");
  return value;
}

async function live(): Promise<void> {
  const connectionString = probeUrl();
  const admin = new Client({ connectionString });
  await admin.connect();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  setDiscoveryDatabaseForTests(prisma);
  try {
    await admin.query(readFileSync(new URL("../docs/discovery/discovery-v2-history-v1.sql", import.meta.url), "utf8"));
    await admin.query(DISCOVERY_FENCE_TABLE_SQL);
    await admin.query(`
      DROP TABLE IF EXISTS "DiscoveredSwap";
      DROP TABLE IF EXISTS "DiscoveredCandle";
      DROP TABLE IF EXISTS "DiscoveryMetricBucket";
      DROP TABLE IF EXISTS "LiquiditySnapshot";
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
        "blockTimestamp" timestamptz,
        PRIMARY KEY (projector, "chainId", number)
      );
      CREATE TABLE "DiscoveredSwap" (id text PRIMARY KEY, timestamp timestamptz NOT NULL);
      CREATE TABLE "DiscoveredCandle" ("marketId" text, "interval" text, "openTime" timestamptz);
      CREATE TABLE "DiscoveryMetricBucket" ("marketId" text, "openTime" timestamptz);
      CREATE TABLE "LiquiditySnapshot" (id text PRIMARY KEY);
    `);
    const claimed = await admin.query<{ epoch: string }>(WRITER_FENCE_CLAIM_SQL, [4663, DISCOVERY_FENCE_ROLE, 1]);
    const epoch = BigInt(String(claimed.rows[0]?.epoch));
    const fence = writerFenceFromClaim(4663, 1, epoch);
    const checkpoint = {
      id: checkpointId(4663, "uniswap-v2-events"),
      chainId: 4663,
      venueId: "uniswap-v2-events",
      lastBlock: 11n,
      safeBlock: 11n,
      startBlock: 10n,
    };
    const events = [
      swap(1, 10n, HASH_10, PARENT, `0x${"aa".repeat(32)}`),
      sync(10n, HASH_10, PARENT),
      swap(0, 11n, HASH_11, HASH_10, `0x${"cc".repeat(32)}`),
    ];
    const canonical = [
      { number: 10n, hash: HASH_10, parentHash: PARENT, timestamp: OLD },
      { number: 11n, hash: HASH_11, parentHash: HASH_10, timestamp: OLD },
    ];
    await bindWriterFence(fence, () => commitVerifiedReplayWindow({ checkpoint, events, canonical }));
    const stored = await readHistoricalV2Events(prisma, { chainId: 4663, poolAddress: POOL, fromBlock: 10n, toBlock: 11n });
    assert.equal(stored.length, 3);
    assert.equal(stored[0]?.kind, "swap");
    assert.equal(stored[0]?.amount0In, "5");
    assert.equal(stored[0]?.amount1Out, "9");
    assert.equal(stored[1]?.kind, "sync");
    assert.equal(stored[1]?.reserve0, "1000");
    assert.equal(stored[1]?.reserve1, "2500");
    assert.equal(stored[2]?.blockNumber, 11n);
    assert.equal((await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = $1`, [checkpoint.id])).rows[0]?.last, "11");
    assert.equal((await admin.query(`SELECT to_regclass('public."DiscoveryMetricCursor"') AS rel`)).rows[0]?.rel, null);

    await bindWriterFence(fence, () => commitVerifiedReplayWindow({ checkpoint, events, canonical }));
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event"`)).rows[0]?.count), 3);

    const orphan = swap(4, 12n, HASH_12, HASH_11, `0x${"dd".repeat(32)}`);
    await assert.rejects(() => bindWriterFence(fence, () => prisma.$transaction(async (tx) => {
      await guardWriterFence(tx, fence);
      await persistHistoricalV2Events(tx, [orphan]);
      await tx.discoveryIndexerState.update({ where: { id: checkpoint.id }, data: { lastBlock: 12n } });
      throw new Error("interrupted window");
    })), /interrupted window/);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event"`)).rows[0]?.count), 3);
    assert.equal((await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = $1`, [checkpoint.id])).rows[0]?.last, "11");

    await bindWriterFence(fence, () => commitVerifiedReplayWindow({
      checkpoint: { ...checkpoint, lastBlock: 12n, safeBlock: 12n },
      events: [orphan],
      canonical: [{ number: 12n, hash: HASH_12, parentHash: HASH_11, timestamp: OLD }],
    }));
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event" WHERE "blockNumber" = 12`)).rows[0]?.count), 1);

    await admin.query(`INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash") VALUES ('discovery:4663:uniswap-v2', 4663, 13, $1, $2)`, [HASH_12, HASH_11]);
    const conflict = swap(1, 13n, HASH_11, HASH_12, `0x${"ee".repeat(32)}`);
    await assert.rejects(() => bindWriterFence(fence, () => commitVerifiedReplayWindow({
      checkpoint: { ...checkpoint, lastBlock: 13n, safeBlock: 13n },
      events: [conflict],
      canonical: [{ number: 13n, hash: HASH_11, parentHash: HASH_12, timestamp: OLD }],
    })), /Live V2 canonical hash/);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event" WHERE "blockNumber" = 13`)).rows[0]?.count), 0);
    assert.equal((await admin.query(`SELECT "lastBlock"::text AS last FROM "DiscoveryIndexerState" WHERE id = $1`, [checkpoint.id])).rows[0]?.last, "12");

    await admin.query(`INSERT INTO "DiscoveredSwap" (id, timestamp) VALUES ('old-raw', $1)`, [OLD]);
    await admin.query(`INSERT INTO "LiquiditySnapshot" (id) VALUES ('snap')`);
    await bindWriterFence(fence, () => pruneDiscovery(prisma, new Date("2026-12-17T12:00:00.000Z")));
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "DiscoveredSwap"`)).rows[0]?.count), 0);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "LiquiditySnapshot"`)).rows[0]?.count), 0);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event"`)).rows[0]?.count), 4);

    const rewound = await bindWriterFence(fence, () => commitHistoricalRewind({
      checkpoint: { ...checkpoint, lastBlock: 12n, safeBlock: 12n },
      ancestorNumber: 10n,
      ancestorHash: HASH_10,
    }));
    assert.equal(rewound.lastBlock, 10n);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event" WHERE "blockNumber" > 10`)).rows[0]?.count), 0);
    assert.equal(Number((await admin.query(`SELECT COUNT(*)::int AS count FROM "HistoricalV2Event" WHERE "blockNumber" = 10`)).rows[0]?.count), 2);
    const rebuilt = swap(0, 11n, `0x${"1b".repeat(32)}`, HASH_10, `0x${"ff".repeat(32)}`);
    await bindWriterFence(fence, () => commitVerifiedReplayWindow({
      checkpoint: { ...checkpoint, lastBlock: 11n, safeBlock: 11n },
      events: [rebuilt],
      canonical: [{ number: 11n, hash: rebuilt.blockHash, parentHash: HASH_10, timestamp: OLD }],
    }));
    const after = await readHistoricalV2Events(prisma, { chainId: 4663, poolAddress: POOL, fromBlock: 11n, toBlock: 11n });
    assert.equal(after.length, 1);
    assert.equal(after[0]?.blockHash, rebuilt.blockHash);
    assert.equal(after[0]?.amount1Out, "9");

    await admin.query("BEGIN");
    await admin.query(`SELECT epoch FROM discovery_writer_fence WHERE chain_id = 4663 AND role = $1 FOR UPDATE`, [DISCOVERY_FENCE_ROLE]);
    await assert.rejects(() => prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('lock_timeout', '400ms', true)`;
      await guardWriterFence(tx, fence);
      await persistHistoricalV2Events(tx, [swap(8, 11n, rebuilt.blockHash, HASH_10, `0x${"a1".repeat(32)}`)]);
    }), /lock timeout|canceling statement/i);
    await admin.query("ROLLBACK");

    await admin.query(WRITER_FENCE_CLAIM_SQL, [4663, DISCOVERY_FENCE_ROLE, 1]);
    await assert.rejects(
      () => bindWriterFence(fence, () => commitVerifiedReplayWindow({
        checkpoint: { ...checkpoint, lastBlock: 11n, safeBlock: 11n },
        events: [],
        canonical: [],
      })),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    console.log("PASS durable V2 history on dexomo_probe_v2_history: swap and sync commit, duplicate replay, rollback, live-hash refusal, retention, reorg, competing lock, stale epoch");
  } finally {
    setDiscoveryDatabaseForTests(null);
    await prisma.$disconnect();
    await admin.end();
  }
}

async function main() {
  offline();
  if (process.env.DEXOMO_V2_HISTORY_EXECUTE !== "1") {
    console.log("PASS v2 history live PostgreSQL section was not started");
    return;
  }
  await live();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
