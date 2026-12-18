/**
 * Disposable PostgreSQL 16 proof. Refuses port 5432 and every catalog except dexomo_canonical_test.
 * The cluster is created under /tmp and removed at the end.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { CanonicalJournal, canonicalJournal } from "@/lib/discovery/canonical-journal";
import { CanonicalAdvanceRefused, assessIndexerWindow } from "@/lib/discovery/canonical-advance";
import { commitCanonicalRewind } from "@/lib/discovery/canonical-rewind";
import { rebuildOverlappingAggregates, replaceRebuiltAggregates } from "@/lib/discovery/canonical-rebuild";
import {
  CanonicalRecoveryRefused,
  LEGACY_CANONICAL_RESYNC_AUTHORIZATION,
  commitVerifiedCanonicalResync,
  inspectLegacyCheckpoint,
  planLegacyCheckpointRecovery,
} from "@/lib/discovery/canonical-recovery";
import { loadCanonicalBlocks, persistCanonicalBlocks, pruneExpiredCanonicalBlocks } from "@/lib/discovery/canonical-store";
import { setDiscoveryDatabaseForTests } from "@/lib/discovery/db";
import { persistV2LiquiditySnapshots } from "@/lib/discovery/liquidity-evidence";
import { pruneDiscovery } from "@/lib/discovery/storage";
import { openWriterDatabase, type SessionLockHandle } from "@/lib/discovery/writer-lock";
import {
  WriterFenceRequired,
  WriterFenceStale,
  bindWriterFence,
  guardBoundWriterFence,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
  type WriterFence,
} from "@/lib/discovery/writer-fence";
import type { CanonicalHeader } from "@/lib/indexer/canonical";

const port: number = 55433;
const database = "dexomo_canonical_test";
const dir = mkdtempSync(join(tmpdir(), "dexomo-pg16-i4-"));
const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
const fence: WriterFence = { chainId: 4663, role: "discovery-4663", epoch: 7n, ownerPid: 1 };
let writerLock: SessionLockHandle | undefined;

function hash(n: number, salt = 1): string {
  return `0x${(salt * 1_000_000 + n).toString(16).padStart(64, "0")}`;
}
function header(n: number, salt = 1, parentSalt = salt): CanonicalHeader & { timestamp: Date } {
  return {
    number: BigInt(n),
    hash: hash(n, salt),
    parentHash: hash(n - 1, parentSalt),
    timestamp: new Date(1_700_000_000_000),
  };
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

async function main() {
  if (port === 5432) throw new Error("refusing port 5432");
  run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
  run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir}`]);
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", database]);
  const admin = new Client({ connectionString: url });
  admin.on("error", () => undefined);
  await admin.connect();
  const identity = await admin.query("SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version");
  assert.equal(identity.rows[0].name, database);
  assert.equal(Number(identity.rows[0].port), port);
  assert.ok(Number(identity.rows[0].version) >= 160000 && Number(identity.rows[0].version) < 170000);
  await admin.query(readFileSync(new URL("../docs/discovery/discovery-canonical-block-v1.sql", import.meta.url), "utf8"));
  await admin.query(`
    CREATE TABLE "MarketVenue" (id text PRIMARY KEY, "venueId" text NOT NULL, name text NOT NULL, protocol text NOT NULL,
      "chainId" integer NOT NULL, factory text NOT NULL, version text NOT NULL, enabled boolean NOT NULL DEFAULT true,
      "createdAt" timestamp(3) NOT NULL DEFAULT now(), "updatedAt" timestamp(3) NOT NULL DEFAULT now());
    CREATE TABLE "DiscoveredAsset" (id text PRIMARY KEY, "chainId" integer NOT NULL, address text NOT NULL,
      "normalizedAddress" text NOT NULL, name text, symbol text, decimals integer, "totalSupply" numeric,
      "firstSeenBlock" bigint NOT NULL, "firstSeenAt" timestamp(3) NOT NULL, source text NOT NULL,
      "metadataStatus" text NOT NULL, "metadataError" text, "createdAt" timestamp(3) NOT NULL DEFAULT now(), "updatedAt" timestamp(3) NOT NULL DEFAULT now());
    CREATE TABLE "DiscoveredMarket" (id text PRIMARY KEY, "chainId" integer NOT NULL, "marketKey" text NOT NULL UNIQUE,
      "venueRowId" text NOT NULL, "venueId" text NOT NULL, "poolId" text NOT NULL, "poolAddress" text,
      "baseAssetId" text NOT NULL, "quoteAssetId" text NOT NULL, currency0 text NOT NULL, currency1 text NOT NULL,
      "feeTier" integer, hooks text, "tickSpacing" integer, "createdBlock" bigint NOT NULL, "createdAt" timestamp(3) NOT NULL,
      "discoveredAt" timestamp(3) NOT NULL, status text NOT NULL, classification text NOT NULL, "sqrtPriceX96" text, tick integer,
      liquidity text, "priceQuote" numeric, "priceUsd" numeric, "liquidityUsd" numeric, "tradeCount" integer NOT NULL DEFAULT 0,
      "buyCount" integer NOT NULL DEFAULT 0, "sellCount" integer NOT NULL DEFAULT 0, "lastSwapAt" timestamp(3), "lastSwapBlock" bigint,
      "createdTxHash" text, "createdLogIndex" integer, "metricsSince" timestamp(3), "updatedAt" timestamp(3) NOT NULL DEFAULT now());
    CREATE TABLE "DiscoveredSwap" (id text PRIMARY KEY, "marketId" text NOT NULL REFERENCES "DiscoveredMarket"(id),
      "txHash" text NOT NULL, "logIndex" integer NOT NULL, "blockNumber" bigint NOT NULL, timestamp timestamp(3) NOT NULL,
      trader text, sender text, amount0 numeric NOT NULL, amount1 numeric NOT NULL, "baseAmount" numeric NOT NULL,
      "quoteAmount" numeric NOT NULL, "priceQuote" numeric NOT NULL, "priceUsd" numeric, side text NOT NULL,
      "sqrtPriceX96" text, liquidity text);
    CREATE TABLE "LiquiditySnapshot" (id text PRIMARY KEY, "marketId" text NOT NULL REFERENCES "DiscoveredMarket"(id),
      "blockNumber" bigint NOT NULL, timestamp timestamp(3) NOT NULL, liquidity text, "reserveBase" numeric,
      "reserveQuote" numeric, "token0Amount" numeric, "token1Amount" numeric, "liquidityUsd" numeric,
      "sqrtPriceX96" text, source text NOT NULL);
    CREATE UNIQUE INDEX "LiquiditySnapshot_marketId_blockNumber_source_key" ON "LiquiditySnapshot"("marketId", "blockNumber", source);
    CREATE TABLE "DiscoveredCandle" ("marketId" text NOT NULL, interval text NOT NULL, "openTime" timestamp(3) NOT NULL,
      open numeric NOT NULL, high numeric NOT NULL, low numeric NOT NULL, close numeric NOT NULL,
      "openUsd" numeric, "highUsd" numeric, "lowUsd" numeric, "closeUsd" numeric,
      "volumeBase" numeric NOT NULL DEFAULT 0, "volumeQuote" numeric NOT NULL DEFAULT 0, "volumeUsd" numeric,
      "txCount" integer NOT NULL DEFAULT 0, "buyCount" integer NOT NULL DEFAULT 0, "sellCount" integer NOT NULL DEFAULT 0,
      PRIMARY KEY ("marketId", interval, "openTime"));
    CREATE TABLE "DiscoveryMetricBucket" ("marketId" text NOT NULL, "openTime" timestamp(3) NOT NULL,
      "quoteAmount" numeric NOT NULL, trades integer NOT NULL, buys integer NOT NULL, sells integer NOT NULL,
      PRIMARY KEY ("marketId", "openTime"));
    CREATE TABLE "DiscoveryMetricCursor" (id text PRIMARY KEY, "lastBlock" bigint NOT NULL, since timestamp(3), through timestamp(3) NOT NULL);
    CREATE TABLE "DiscoveryIndexerState" (id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL,
      "lastBlock" bigint NOT NULL, "safeBlock" bigint NOT NULL, "startBlock" bigint NOT NULL, "updatedAt" timestamp(3) NOT NULL DEFAULT now(),
      UNIQUE ("chainId", "venueId"));
    CREATE TABLE discovery_writer_fence (chain_id integer NOT NULL, role text NOT NULL, epoch bigint NOT NULL, owner_pid integer NOT NULL,
      PRIMARY KEY (chain_id, role));
    INSERT INTO discovery_writer_fence VALUES (4663, 'discovery-4663', 7, 0);
  `);
  const writer = await openWriterDatabase(url);
  writerLock = writer.lock;
  await admin.query("UPDATE discovery_writer_fence SET owner_pid = $1 WHERE chain_id = 4663 AND role = 'discovery-4663'", [
    writerLock.backendPid,
  ]);
  const marketId = "4663:uniswap-v2:0x1111111111111111111111111111111111111111";
  await admin.query(`INSERT INTO "DiscoveredMarket" (id,"chainId","marketKey","venueRowId","venueId","poolId","baseAssetId","quoteAssetId",
    currency0,currency1,"createdBlock","createdAt","discoveredAt",status,classification,"tradeCount","buyCount","sellCount","updatedAt")
    VALUES ($1,4663,$1,'4663:uniswap-v2','uniswap-v2',$2,'4663:base','4663:quote','0xbase','0xquote',1,now(),now(),'ACTIVE','OTHER_SUPPORTED_DEX',2,1,1,now())`,
    [marketId, "0x1111111111111111111111111111111111111111"]);

  const client = writer.prisma;
  setDiscoveryDatabaseForTests(client);
  requireDiscoveryFence();

  await bindWriterFence(fence, () => client.$transaction(async (tx) => {
    await persistCanonicalBlocks(tx, { chainId: 4663, venueId: "uniswap-v2", blocks: [header(12)] });
    await tx.discoveryIndexerState.create({
      data: { id: "4663:uniswap-v2", chainId: 4663, venueId: "uniswap-v2", lastBlock: 12n, safeBlock: 4n, startBlock: 1n },
    });
  }));
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 12`)).rows[0].count), 1);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState"`)).rows[0].lastBlock, "12");
  await assert.rejects(() => bindWriterFence(fence, () => client.$transaction(async (tx) => {
    await persistCanonicalBlocks(tx, { chainId: 4663, venueId: "uniswap-v2", blocks: [header(13)] });
    await tx.discoveryIndexerState.update({ where: { id: "4663:uniswap-v2" }, data: { lastBlock: 13n } });
    throw new Error("snapshot failed");
  })), /snapshot failed/);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 13`)).rows[0].count), 0);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState"`)).rows[0].lastBlock, "12");

  canonicalJournal.reset();
  const restarted = new CanonicalJournal();
  restarted.record("discovery:4663:uniswap-v2", await loadCanonicalBlocks(client, 4663, "uniswap-v2"));
  assert.equal(restarted.tip("discovery:4663:uniswap-v2")?.hash, hash(12));
  const child = spawnSync("pnpm", ["exec", "tsx", "scripts/validate-discovery-canonical-pg-read.ts"], {
    encoding: "utf8",
    env: { ...process.env, DISCOVERY_CANONICAL_TEST_URL: url },
  });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout.trim(), `12 ${hash(12)}`);

  const snap = (source: string, reserve: string) => ({
    marketId, blockNumber: 20n, timestamp: new Date(0), liquidity: null, reserveBase: reserve, reserveQuote: reserve,
    token0Amount: reserve, token1Amount: reserve, liquidityUsd: null, sqrtPriceX96: null, source,
  });
  await bindWriterFence(fence, () => client.$transaction(async (tx) => {
    await guardBoundWriterFence(tx);
    await persistV2LiquiditySnapshots(tx, [snap("v2-sync:1", "10"), snap("v2-sync:4", "40")]);
    await persistV2LiquiditySnapshots(tx, [snap("v2-sync:1", "10"), snap("v2-sync:4", "40")]);
  }));
  const snaps = await admin.query(`SELECT source FROM "LiquiditySnapshot" WHERE "blockNumber" = 20 ORDER BY source`);
  assert.deepEqual(snaps.rows.map((row) => row.source), ["v2-sync:1", "v2-sync:4"]);
  await assert.rejects(() => bindWriterFence(fence, () => client.$transaction(async (tx) => {
    await guardBoundWriterFence(tx);
    await persistV2LiquiditySnapshots(tx, [snap("v2-sync:9", "90")]);
    await tx.discoveryIndexerState.update({ where: { id: "4663:uniswap-v2" }, data: { lastBlock: 20n } });
    throw new Error("snapshot failed");
  })), /snapshot failed/);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "LiquiditySnapshot" WHERE source = 'v2-sync:9'`)).rows[0].count), 0);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState"`)).rows[0].lastBlock, "12");

  await assert.rejects(
    () => commitCanonicalRewind({
      chainId: 4663,
      venueId: "uniswap-v2",
      ancestor: header(7),
      orphanNotBefore: new Date(0),
    }),
    (err: unknown) => err instanceof WriterFenceRequired,
  );
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState"`)).rows[0].lastBlock, "12");

  const boundary = new Date(1_700_000_000_000);
  await admin.query(`DELETE FROM "CanonicalBlock"`);
  for (let n = 1; n <= 10; n += 1) {
    await admin.query(`INSERT INTO "CanonicalBlock" (projector,"chainId",number,hash,"parentHash","blockTimestamp")
      VALUES ('discovery:4663:uniswap-v2',4663,$1,$2,$3,$4)`, [n, hash(n), hash(n - 1), boundary]);
  }
  await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 10, "safeBlock" = 10 WHERE id = '4663:uniswap-v2'`);
  await admin.query(`INSERT INTO "DiscoveredSwap" (id,"marketId","txHash","logIndex","blockNumber",timestamp,amount0,amount1,"baseAmount","quoteAmount","priceQuote",side)
    VALUES ('swap-10',$1,'0xabc',1,10,$2,1,1,1,1,1,'SELL')`, [marketId, boundary]);
  await admin.query(`INSERT INTO "LiquiditySnapshot" (id,"marketId","blockNumber",timestamp,"token0Amount","token1Amount","reserveBase","reserveQuote",source)
    VALUES ('keep',$1,7,$2,1,1,1,1,'v2-sync:1'), ('drop-a',$1,10,$2,2,2,2,2,'v2-sync:1'), ('drop-b',$1,10,$2,3,3,3,3,'v2-sync:4')`, [marketId, boundary]);
  const earlier = new Date(boundary.getTime() - 2 * 60 * 60 * 1000);
  const overlapping = new Date(boundary.getTime() - 60 * 1000);
  await client.discoveredCandle.createMany({ data: [
    { marketId, interval: "5m", openTime: earlier, open: 1, high: 1, low: 1, close: 1 },
    { marketId, interval: "5m", openTime: overlapping, open: 1, high: 1, low: 1, close: 1 },
  ] });
  await client.discoveryMetricBucket.createMany({ data: [
    { marketId, openTime: earlier, quoteAmount: 1, trades: 1, buys: 1, sells: 0 },
    { marketId, openTime: overlapping, quoteAmount: 1, trades: 1, buys: 0, sells: 1 },
  ] });
  canonicalJournal.reset();
  await assert.rejects(
    () => bindWriterFence({ ...fence, epoch: 1n }, () => assessIndexerWindow({
      chainId: 4663, venueId: "uniswap-v2", from: 11n, to: 12n, checkpointBlock: 10n, durable: true,
      readHeader: async (number) => {
        const salt = number <= 7n ? 1 : 2;
        const parentSalt = number === 8n ? 1 : salt;
        return { number, hash: hash(Number(number), salt), parentHash: hash(Number(number) - 1, parentSalt), timestamp: 1_700_000_000n };
      },
    })),
    (err: unknown) => err instanceof WriterFenceStale,
  );
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState"`)).rows[0].lastBlock, "10");
  canonicalJournal.reset();
  await bindWriterFence(fence, () => assessIndexerWindow({
    chainId: 4663, venueId: "uniswap-v2", from: 11n, to: 12n, checkpointBlock: 10n, durable: true,
    readHeader: async (number) => {
      const salt = number <= 7n ? 1 : 2;
      const parentSalt = number === 8n ? 1 : salt;
      return { number, hash: hash(Number(number), salt), parentHash: hash(Number(number) - 1, parentSalt), timestamp: 1_700_000_000n };
    },
  }));
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState"`)).rows[0].lastBlock, "7");
  assert.deepEqual((await admin.query(`SELECT id FROM "LiquiditySnapshot" ORDER BY id`)).rows.map((row) => row.id), ["keep"]);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number > 7`)).rows[0].count), 0);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 7`)).rows[0].count), 1);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "DiscoveredSwap"`)).rows[0].count), 0);
  const candles = await client.discoveredCandle.findMany({ orderBy: { openTime: "asc" } });
  assert.equal(candles.length, 1);
  assert.equal(candles[0]!.openTime.toISOString(), earlier.toISOString());
  const buckets = await client.discoveryMetricBucket.findMany();
  assert.equal(buckets.length, 1);
  assert.equal(buckets[0]!.openTime.toISOString(), earlier.toISOString());

  await admin.query(`DELETE FROM "CanonicalBlock"`);
  for (let n = 1; n <= 80; n += 1) {
    await admin.query(`INSERT INTO "CanonicalBlock" (projector,"chainId",number,hash,"parentHash") VALUES ('discovery:4663:uniswap-v2',4663,$1,$2,$3)`, [n, hash(n), hash(n - 1)]);
  }
  await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 80, "safeBlock" = 80`);
  const beforeDeep = Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count);
  canonicalJournal.reset();
  await assert.rejects(
    () => bindWriterFence(fence, () => assessIndexerWindow({
      chainId: 4663, venueId: "uniswap-v2", from: 81n, to: 81n, checkpointBlock: 80n, durable: true,
      readHeader: async (number) => ({ number, hash: hash(Number(number), 9), parentHash: hash(Number(number) - 1, 9), timestamp: 1_700_000_000n }),
    })),
    (err: unknown) => err instanceof CanonicalAdvanceRefused && err.reason === "unbounded",
  );
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), beforeDeep);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState"`)).rows[0].lastBlock, "80");

  const heldLock = writerLock;
  if (!heldLock) throw new Error("canonical writer lock was not acquired");
  await heldLock.unlockKeepSession();

  const holder = new Client({ connectionString: url });
  const waiter = new Client({ connectionString: url });
  holder.on("error", () => undefined);
  waiter.on("error", () => undefined);
  await holder.connect();
  await waiter.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT pg_advisory_xact_lock(4663, 910001)");
  let waiterDone = false;
  const waiting = waiter.query("BEGIN").then(() => waiter.query("SELECT pg_advisory_xact_lock(4663, 910001)")).then(() => { waiterDone = true; });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(waiterDone, false);
  await holder.query("COMMIT");
  await waiting;
  await waiter.query("COMMIT");
  await holder.end();
  await waiter.end();
  await heldLock.relockSession();

  const sideLock = new Client({ connectionString: url });
  const rawWriter = new Client({ connectionString: url });
  sideLock.on("error", () => undefined);
  rawWriter.on("error", () => undefined);
  await sideLock.connect();
  await rawWriter.connect();
  await sideLock.query("SELECT pg_advisory_lock(4663, 910002)");
  await rawWriter.query("BEGIN");
  await rawWriter.query("SELECT epoch FROM discovery_writer_fence WHERE chain_id = 4663 AND role = 'discovery-4663' FOR UPDATE");
  await rawWriter.query(`INSERT INTO "CanonicalBlock" (projector,"chainId",number,hash,"parentHash") VALUES ('discovery:4663:uniswap-v2',4663,500,$1,$2)`, [hash(500), hash(499)]);
  await sideLock.end();
  await rawWriter.query("COMMIT");
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 500`)).rows[0].count), 1);
  await rawWriter.end();
  await admin.query("UPDATE discovery_writer_fence SET epoch = 8");
  await assert.rejects(
    () => bindWriterFence(fence, () => client.$transaction(async (tx) => {
      const { guardWriterFence } = await import("@/lib/discovery/writer-fence");
      await guardWriterFence(tx, fence);
      await tx.$executeRaw`INSERT INTO "CanonicalBlock" (projector,"chainId",number,hash,"parentHash") VALUES ('discovery:4663:uniswap-v2',4663,501,${hash(501)},${hash(500)})`;
    })),
    (err: unknown) => err instanceof WriterFenceStale,
  );
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 501`)).rows[0].count), 0);
  await admin.query("UPDATE discovery_writer_fence SET epoch = 7");
  await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 100, "safeBlock" = 100`);
  await admin.query(`INSERT INTO "CanonicalBlock" (projector,"chainId",number,hash,"parentHash") VALUES
    ('discovery:4663:uniswap-v2',4663,10,$1,$2),
    ('discovery:4663:uniswap-v2',4663,90,$3,$4)
    ON CONFLICT DO NOTHING`, [hash(10), hash(9), hash(90), hash(89)]);
  await bindWriterFence(fence, () => pruneDiscovery(client as never));
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 35`)).rows[0].count), 1);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 36`)).rows[0].count), 1);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 90`)).rows[0].count), 1);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 10`)).rows[0].count), 1);

  await admin.query(`DELETE FROM "CanonicalBlock"`);
  await admin.query(`DELETE FROM "DiscoveredSwap"`);
  await admin.query(`DELETE FROM "DiscoveredCandle"`);
  await admin.query(`DELETE FROM "DiscoveryMetricBucket"`);
  await admin.query(`DELETE FROM "DiscoveryMetricCursor"`);
  await admin.query(`DELETE FROM "LiquiditySnapshot"`);
  await admin.query(`DELETE FROM "DiscoveryIndexerState" WHERE id <> '4663:uniswap-v2'`);
  await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 100, "safeBlock" = 100 WHERE id = '4663:uniswap-v2'`);
  canonicalJournal.reset();
  await assert.rejects(
    () => assessIndexerWindow({
      chainId: 4663, venueId: "uniswap-v2", from: 101n, to: 101n, checkpointBlock: 100n, durable: true,
      readHeader: async () => { throw new Error("must not read a header for a checkpoint without a hash"); },
    }),
    (err: unknown) => err instanceof CanonicalAdvanceRefused && err.reason === "unverified",
  );
  const gap = inspectLegacyCheckpoint({
    chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, stored: await loadCanonicalBlocks(client, 4663, "uniswap-v2"),
  });
  const gapPlan = planLegacyCheckpointRecovery(gap);
  assert.equal(gapPlan.writes, false);
  assert.equal(gapPlan.authorization, "required");
  assert.equal(gap.missingNumbers.length, 65);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "100");
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 0);
  const proposed = (salt = 1) => {
    const rows = [];
    for (let n = 36; n <= 100; n += 1) rows.push({ ...header(n, salt), timestamp: boundary });
    return rows;
  };
  await assert.rejects(
    () => commitVerifiedCanonicalResync({
      authorization: LEGACY_CANONICAL_RESYNC_AUTHORIZATION, chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, proposed: proposed(),
    }),
    (err: unknown) => err instanceof WriterFenceRequired,
  );
  await assert.rejects(
    () => bindWriterFence(fence, () => commitVerifiedCanonicalResync({
      authorization: "not-authorized", chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, proposed: proposed(),
    })),
    (err: unknown) => err instanceof CanonicalRecoveryRefused && err.reason === "unauthorized",
  );
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 0);
  const synced = await bindWriterFence(fence, () => commitVerifiedCanonicalResync({
    authorization: LEGACY_CANONICAL_RESYNC_AUTHORIZATION, chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, proposed: proposed(),
  }));
  assert.equal(synced.written, 65);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "100");
  await admin.query(`UPDATE discovery_writer_fence SET epoch = 8`);
  await assert.rejects(
    () => bindWriterFence(fence, () => commitVerifiedCanonicalResync({
      authorization: LEGACY_CANONICAL_RESYNC_AUTHORIZATION, chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, proposed: proposed(2),
    })),
    (err: unknown) => err instanceof WriterFenceStale,
  );
  await admin.query(`UPDATE discovery_writer_fence SET epoch = 7`);
  await assert.rejects(
    () => bindWriterFence(fence, () => commitVerifiedCanonicalResync({
      authorization: LEGACY_CANONICAL_RESYNC_AUTHORIZATION, chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, proposed: proposed(2),
    })),
    (err: unknown) => err instanceof CanonicalRecoveryRefused && err.reason === "hash-mismatch",
  );
  assert.equal((await admin.query(`SELECT hash FROM "CanonicalBlock" WHERE number = 100`)).rows[0].hash, hash(100));
  await admin.query(`DELETE FROM "CanonicalBlock" WHERE number < 50`);
  await assert.rejects(
    () => bindWriterFence(fence, () => commitVerifiedCanonicalResync({
      authorization: LEGACY_CANONICAL_RESYNC_AUTHORIZATION, chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n,
      proposed: proposed().filter((row) => row.number >= 50n),
    })),
    (err: unknown) => err instanceof CanonicalRecoveryRefused && err.reason === "insufficient-history",
  );
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 36`)).rows[0].count), 0);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "100");
  await bindWriterFence(fence, () => commitVerifiedCanonicalResync({
    authorization: LEGACY_CANONICAL_RESYNC_AUTHORIZATION, chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, proposed: proposed(),
  }));
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 36`)).rows[0].count), 1);
  await admin.query(`INSERT INTO "CanonicalBlock" (projector,"chainId",number,hash,"parentHash") VALUES ('discovery:4663:uniswap-v2',4663,35,$1,$2)`, [hash(35), hash(34)]);
  await admin.query(`INSERT INTO "DiscoveryIndexerState" (id,"chainId","venueId","lastBlock","safeBlock","startBlock") VALUES ('4663:uniswap-v4',4663,'uniswap-v4',50,50,1)`);
  await admin.query(`INSERT INTO "CanonicalBlock" (projector,"chainId",number,hash,"parentHash") VALUES ('discovery:4663:uniswap-v4',4663,20,$1,$2)`, [hash(20), hash(19)]);
  await bindWriterFence(fence, () => pruneDiscovery(client as never));
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE projector = 'discovery:4663:uniswap-v2' AND number = 35`)).rows[0].count), 1);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE projector = 'discovery:4663:uniswap-v2' AND number = 36`)).rows[0].count), 1);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE projector = 'discovery:4663:uniswap-v4' AND number = 20`)).rows[0].count), 1);
  await admin.query(`INSERT INTO "CanonicalBlock" (projector,"chainId",number,hash,"parentHash") VALUES ('discovery:4663:uniswap-v2',4663,34,$1,$2)`, [hash(34), hash(33)]);
  await assert.rejects(() => client.$transaction(async (tx) => {
    await pruneExpiredCanonicalBlocks(tx);
    throw new Error("prune failed");
  }), /prune failed/);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 34 AND projector = 'discovery:4663:uniswap-v2'`)).rows[0].count), 1);
  await admin.query(`UPDATE discovery_writer_fence SET epoch = 8`);
  await assert.rejects(
    () => bindWriterFence(fence, () => pruneDiscovery(client as never)),
    (err: unknown) => err instanceof WriterFenceStale,
  );
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 34 AND projector = 'discovery:4663:uniswap-v2'`)).rows[0].count), 1);
  await admin.query(`UPDATE discovery_writer_fence SET epoch = 7`);
  await bindWriterFence(fence, () => pruneDiscovery(client as never));
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 34 AND projector = 'discovery:4663:uniswap-v2'`)).rows[0].count), 1);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 36 AND projector = 'discovery:4663:uniswap-v2'`)).rows[0].count), 1);
  canonicalJournal.reset();
  const resumed = await bindWriterFence(fence, () => assessIndexerWindow({
    chainId: 4663, venueId: "uniswap-v2", from: 101n, to: 101n, checkpointBlock: 100n, durable: true,
    readHeader: async (number) => ({ number, hash: hash(Number(number)), parentHash: hash(Number(number) - 1), timestamp: 1_700_000_000n }),
  }));
  assert.equal(resumed.rewound, false);
  assert.equal(resumed.record[0]?.hash, hash(101));
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "100");
  canonicalJournal.reset();
  await assert.rejects(
    () => bindWriterFence(fence, () => assessIndexerWindow({
      chainId: 4663, venueId: "uniswap-v2", from: 101n, to: 101n, checkpointBlock: 100n, durable: true,
      readHeader: async (number) => ({ number, hash: hash(Number(number), 9), parentHash: hash(Number(number) - 1, 9), timestamp: 1_700_000_000n }),
    })),
    (err: unknown) => err instanceof CanonicalAdvanceRefused && err.reason === "unbounded",
  );
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "CanonicalBlock" WHERE number = 36 AND projector = 'discovery:4663:uniswap-v2'`)).rows[0].count), 1);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "100");
  const metricOpen = new Date(Math.floor(boundary.getTime() / 300_000) * 300_000);
  await client.discoveryMetricCursor.create({
    data: { id: "4663:uniswap-v2", lastBlock: 100n, since: metricOpen, through: boundary },
  });
  await client.discoveredSwap.createMany({ data: [
    { id: "kept", marketId, txHash: "0xkept", logIndex: 1, blockNumber: 36n, timestamp: metricOpen, amount0: 1, amount1: 5, baseAmount: 1, quoteAmount: 5, priceQuote: 2, side: "BUY" },
    { id: "orphan", marketId, txHash: "0xorphan", logIndex: 2, blockNumber: 100n, timestamp: new Date(boundary.getTime() + 60_000), amount0: 1, amount1: 9, baseAmount: 1, quoteAmount: 9, priceQuote: 3, side: "SELL" },
  ] });
  await client.discoveryMetricBucket.create({
    data: { marketId, openTime: metricOpen, quoteAmount: 99, trades: 99, buys: 0, sells: 99 },
  });
  canonicalJournal.reset();
  await bindWriterFence(fence, () => assessIndexerWindow({
    chainId: 4663, venueId: "uniswap-v2", from: 101n, to: 102n, checkpointBlock: 100n, durable: true,
    readHeader: async (number) => {
      const salt = number <= 36n ? 1 : 2;
      const parentSalt = number === 37n ? 1 : salt;
      return { number, hash: hash(Number(number), salt), parentHash: hash(Number(number) - 1, parentSalt), timestamp: 1_700_000_000n };
    },
  }));
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "36");
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "DiscoveredSwap" WHERE id = 'orphan'`)).rows[0].count), 0);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "DiscoveredSwap" WHERE id = 'kept'`)).rows[0].count), 1);
  const rebuiltBucket = (await admin.query(`SELECT trades::int, buys::int, "quoteAmount"::text FROM "DiscoveryMetricBucket" WHERE "marketId" = $1`, [marketId])).rows[0];
  assert.equal(rebuiltBucket.trades, 1);
  assert.equal(rebuiltBucket.buys, 1);
  assert.equal(Number(rebuiltBucket.quoteAmount), 5);
  const rebuiltCandle = (await admin.query(`SELECT "txCount"::int FROM "DiscoveredCandle" WHERE "marketId" = $1 AND interval = '5m'`, [marketId])).rows[0];
  assert.equal(rebuiltCandle.txCount, 1);
  const replay = rebuildOverlappingAggregates({
    orphanNotBefore: boundary,
    ancestorBlock: 36n,
    coverageSince: metricOpen,
    marketIds: [marketId],
    swaps: [{ marketId, blockNumber: 36n, logIndex: 1, timestamp: metricOpen, side: "BUY", quoteAmount: "5", baseAmount: "1", priceQuote: "2", priceUsd: null }],
  });
  await bindWriterFence(fence, () => client.$transaction(async (tx) => replaceRebuiltAggregates(tx, replay)));
  await bindWriterFence(fence, () => client.$transaction(async (tx) => replaceRebuiltAggregates(tx, replay)));
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "DiscoveryMetricBucket" WHERE "marketId" = $1`, [marketId])).rows[0].count), 1);
  assert.equal(Number((await admin.query(`SELECT trades FROM "DiscoveryMetricBucket" WHERE "marketId" = $1`, [marketId])).rows[0].trades), 1);
  const uncovered = "4663:uniswap-v2:0x2222222222222222222222222222222222222222";
  const incomplete = rebuildOverlappingAggregates({
    orphanNotBefore: boundary, ancestorBlock: 36n, coverageSince: null, marketIds: [uncovered],
    swaps: [{ marketId: uncovered, blockNumber: 36n, logIndex: 1, timestamp: metricOpen, side: "BUY", quoteAmount: "5", baseAmount: "1", priceQuote: "2", priceUsd: null }],
  });
  assert.equal(incomplete.metrics.length, 0);
  await bindWriterFence(fence, () => client.$transaction(async (tx) => replaceRebuiltAggregates(tx, incomplete)));
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "DiscoveryMetricBucket" WHERE "marketId" = $1`, [uncovered])).rows[0].count), 0);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "36");
  await assert.rejects(() => client.$transaction(async (tx) => {
    await tx.discoveryIndexerState.update({ where: { id: "4663:uniswap-v2" }, data: { lastBlock: 999n } });
    rebuildOverlappingAggregates({
      orphanNotBefore: boundary, ancestorBlock: 36n, coverageSince: metricOpen, marketIds: [marketId],
      swaps: [{ marketId, blockNumber: 36n, logIndex: 1, timestamp: metricOpen, side: "BUY", quoteAmount: "not-a-number", baseAmount: "1", priceQuote: "2", priceUsd: null }],
    });
  }), /non-canonical amount/);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "36");

  await client.$disconnect();
  await admin.end();
  console.log("validate-discovery-canonical-pg: ok (disposable PostgreSQL 16, dexomo_canonical_test)");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
}).finally(async () => {
  await writerLock?.release().catch(() => undefined);
  resetDiscoveryFenceForTests();
  setDiscoveryDatabaseForTests(null);
  spawnSync("pg_ctl", ["-D", dir, "stop", "-m", "immediate"]);
  rmSync(dir, { recursive: true, force: true });
});
