/**
 * Phase 2 HIGH-priority proof that applyLiveWindow writes market data.
 * Disposable PostgreSQL 16 only. Refuses port 5432 and every catalog except
 * dexomo_ingest_staging_test. Does not open RPC, Substreams, or production.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";

import { CLASSIFICATION, MARKET_STATUS, METADATA_STATUS, ROBINHOOD_V2_VENUE, USDG_ADDRESS } from "../lib/discovery/constants";
import { commitCanonicalRewind } from "../lib/discovery/canonical-rewind";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { DiscoveryEngine, MemoryDiscoveryStore } from "../lib/discovery/engine";
import { assetId, checkpointId, marketKey, venueRowId } from "../lib/discovery/identity";
import { applyLiveWindow } from "../lib/discovery/live-storage";
import { persistEngine } from "../lib/discovery/persist";
import type {
  DiscoveryAssetRecord,
  DiscoveryCheckpoint,
  DiscoveryMarketRecord,
  DiscoverySwapRecord,
  DiscoveryVenueRecord,
} from "../lib/discovery/types";
import type { HistoricalV2LiquidityDraft } from "../lib/discovery/v2";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import {
  DISCOVERY_FENCE_TABLE_SQL,
  WRITER_FENCING_MIGRATION_APPLIED,
  bindWriterFence,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
  type WriterFence,
} from "../lib/discovery/writer-fence";
import { INGEST_RECEIVER_ACTIVATION_APPROVED, INGEST_STAGING_MIGRATION_APPLIED } from "../lib/discovery/ingest/controls";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED } from "../lib/discovery/writer-commit-fence";
import { openWriterDatabase, type SessionLockHandle } from "../lib/discovery/writer-lock";

const port: number = 55446;
const database = "dexomo_ingest_staging_test";
const dir = mkdtempSync(join(tmpdir(), "dexomo-market-data-live-"));
const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
const CHAIN = 4663;
const VENUE = "uniswap-v2";
const POOL = "0x1111111111111111111111111111111111111111";
const BASE = "0x2222222222222222222222222222222222222222";
const SENDER = "0x3333333333333333333333333333333333333333";
const RECIPIENT = "0x4444444444444444444444444444444444444444";
const MARKET_ID = marketKey(CHAIN, VENUE, POOL);
const CHECKPOINT_ID = checkpointId(CHAIN, VENUE);
let writerLock: SessionLockHandle | undefined;

function hashFor(n: number): string {
  return `0x${n.toString(16).padStart(64, "0")}`;
}
function txFor(n: number): string {
  return `0x${(2000 + n).toString(16).padStart(64, "0")}`;
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function venue(): DiscoveryVenueRecord {
  return {
    id: venueRowId(CHAIN, VENUE),
    venueId: VENUE,
    name: ROBINHOOD_V2_VENUE.name,
    protocol: ROBINHOOD_V2_VENUE.protocol,
    chainId: CHAIN,
    factory: ROBINHOOD_V2_VENUE.factory.toLowerCase(),
    version: ROBINHOOD_V2_VENUE.version,
    enabled: true,
  };
}

function asset(address: string, decimals: number): DiscoveryAssetRecord {
  const normalized = address.toLowerCase();
  return {
    id: assetId(CHAIN, normalized),
    chainId: CHAIN,
    address: normalized,
    normalizedAddress: normalized,
    name: null,
    symbol: null,
    decimals,
    totalSupply: null,
    firstSeenBlock: 1n,
    firstSeenAt: new Date(),
    source: "fixture",
    metadataStatus: METADATA_STATUS.RESOLVED,
    metadataError: null,
  };
}

function market(): DiscoveryMarketRecord {
  return {
    id: MARKET_ID,
    chainId: CHAIN,
    marketKey: MARKET_ID,
    venueRowId: venueRowId(CHAIN, VENUE),
    venueId: VENUE,
    poolId: POOL,
    poolAddress: POOL,
    baseAssetId: assetId(CHAIN, BASE),
    quoteAssetId: assetId(CHAIN, USDG_ADDRESS),
    currency0: BASE,
    currency1: USDG_ADDRESS.toLowerCase(),
    feeTier: 3000,
    hooks: null,
    tickSpacing: null,
    createdBlock: 1n,
    createdAt: new Date(),
    discoveredAt: new Date(),
    status: MARKET_STATUS.ACTIVE,
    classification: CLASSIFICATION.OTHER_SUPPORTED_DEX,
    sqrtPriceX96: null,
    tick: null,
    liquidity: null,
    priceQuote: null,
    priceUsd: null,
    liquidityUsd: null,
    tradeCount: 0,
    buyCount: 0,
    sellCount: 0,
    lastSwapAt: null,
    lastSwapBlock: null,
    createdTxHash: null,
    createdLogIndex: null,
  };
}

function swap(n: number, blockNumber: bigint, timestamp: Date): DiscoverySwapRecord {
  return {
    id: `${txFor(n)}:0`,
    marketId: MARKET_ID,
    txHash: txFor(n),
    logIndex: 0,
    blockNumber,
    timestamp,
    trader: null,
    sender: SENDER,
    amount0: "1000000000000000000",
    amount1: "1000000",
    baseAmount: "1000000000000000000",
    quoteAmount: "1000000",
    priceQuote: "1",
    priceUsd: "1",
    side: "BUY",
    sqrtPriceX96: null,
    liquidity: null,
  };
}

function checkpoint(lastBlock: bigint): DiscoveryCheckpoint {
  return {
    id: CHECKPOINT_ID,
    chainId: CHAIN,
    venueId: VENUE,
    lastBlock,
    safeBlock: lastBlock,
    startBlock: 1n,
  };
}

function mint(blockNumber: bigint, blockHash: string, tx: number): HistoricalV2LiquidityDraft {
  return {
    chainId: CHAIN,
    poolAddress: POOL,
    kind: "mint",
    blockNumber,
    blockHash,
    parentHash: hashFor(Number(blockNumber) - 1),
    txHash: txFor(tx),
    logIndex: 1,
    timestamp: new Date(),
    sender: SENDER,
    recipient: null,
    amount0: "10",
    amount1: "20",
  };
}

function burn(blockNumber: bigint, blockHash: string, tx: number): HistoricalV2LiquidityDraft {
  return {
    chainId: CHAIN,
    poolAddress: POOL,
    kind: "burn",
    blockNumber,
    blockHash,
    parentHash: hashFor(Number(blockNumber) - 1),
    txHash: txFor(tx),
    logIndex: 2,
    timestamp: new Date(),
    sender: SENDER,
    recipient: RECIPIENT,
    amount0: "4",
    amount1: "5",
  };
}

async function counts(admin: Client) {
  const result = await admin.query<{
    buckets: number;
    candles: number;
    swaps: number;
    snapshots: number;
    v2liq: number;
    cursor: string | null;
    checkpoint: string | null;
  }>(`
    SELECT
      (SELECT count(*)::int FROM "DiscoveryMetricBucket") AS buckets,
      (SELECT count(*)::int FROM "DiscoveredCandle") AS candles,
      (SELECT count(*)::int FROM "DiscoveredSwap") AS swaps,
      (SELECT count(*)::int FROM "LiquiditySnapshot") AS snapshots,
      (SELECT count(*)::int FROM "HistoricalV2LiquidityEvent") AS v2liq,
      (SELECT "lastBlock"::text FROM "DiscoveryMetricCursor" WHERE id = $1) AS cursor,
      (SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = $1) AS checkpoint
  `, [CHECKPOINT_ID]);
  return result.rows[0]!;
}

async function applyWindow(
  prisma: Awaited<ReturnType<typeof openWriterDatabase>>["prisma"],
  fence: WriterFence,
  store: MemoryDiscoveryStore,
  next: DiscoveryCheckpoint,
  from: bigint,
  complete: boolean,
) {
  const now = new Date();
  await bindWriterFence(fence, () =>
    prisma.$transaction(async (tx) => {
      await applyLiveWindow(
        tx,
        store,
        next,
        { from, fromTime: new Date(now.getTime() - 60_000), toTime: now, complete },
        "normal",
        now,
      );
    }),
  );
}

async function main() {
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(INGEST_STAGING_MIGRATION_APPLIED, false);
  assert.equal(INGEST_RECEIVER_ACTIVATION_APPROVED, false);
  if (port === 5432) throw new Error("refusing port 5432");
  assert.equal(database, "dexomo_ingest_staging_test");
  if (process.env.NODE_ENV === "production") throw new Error("market-data live proof refuses NODE_ENV=production");

  run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
  run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir} -c timezone=UTC`]);
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", database]);

  const admin = new Client({ connectionString: url });
  admin.on("error", () => undefined);
  await admin.connect();
  const identity = await admin.query(
    `SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version`,
  );
  assert.equal(identity.rows[0].name, database);
  assert.equal(Number(identity.rows[0].port), port);
  assert.notEqual(Number(identity.rows[0].port), 5432);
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
      PRIMARY KEY (projector, "chainId", number)
    );
  `);
  await admin.query(DISCOVERY_FENCE_TABLE_SQL);
  await admin.query(`
    CREATE TABLE IF NOT EXISTS "HistoricalV2LiquidityEvent" (
      id TEXT NOT NULL,
      "chainId" INTEGER NOT NULL,
      "venueId" TEXT NOT NULL,
      "poolAddress" TEXT NOT NULL,
      kind TEXT NOT NULL,
      "blockNumber" BIGINT NOT NULL,
      "blockHash" TEXT NOT NULL,
      "txHash" TEXT NOT NULL,
      "logIndex" INTEGER NOT NULL,
      timestamp TIMESTAMP(3) NOT NULL,
      sender TEXT NOT NULL,
      recipient TEXT,
      amount0 DECIMAL(78, 0) NOT NULL,
      amount1 DECIMAL(78, 0) NOT NULL,
      CONSTRAINT "HistoricalV2LiquidityEvent_pkey" PRIMARY KEY (id),
      CONSTRAINT "HistoricalV2LiquidityEvent_chain_tx_log" UNIQUE ("chainId", "txHash", "logIndex")
    );
    CREATE TABLE IF NOT EXISTS "HistoricalV4LiquidityEvent" (
      id TEXT NOT NULL,
      "chainId" INTEGER NOT NULL,
      "venueId" TEXT NOT NULL,
      "poolId" TEXT NOT NULL,
      "blockNumber" BIGINT NOT NULL,
      "blockHash" TEXT NOT NULL,
      "txHash" TEXT NOT NULL,
      "logIndex" INTEGER NOT NULL,
      timestamp TIMESTAMP(3) NOT NULL,
      sender TEXT NOT NULL,
      "tickLower" INTEGER NOT NULL,
      "tickUpper" INTEGER NOT NULL,
      "liquidityDelta" DECIMAL(78, 0) NOT NULL,
      salt TEXT NOT NULL,
      CONSTRAINT "HistoricalV4LiquidityEvent_pkey" PRIMARY KEY (id)
    );
  `);

  const writer = await openWriterDatabase(url);
  writerLock = writer.lock;
  const prisma = writer.prisma;
  setDiscoveryDatabaseForTests(prisma);
  requireDiscoveryFence();
  const fence = await writer.lock.claimFence();

  const store = new MemoryDiscoveryStore();
  const engine = new DiscoveryEngine(store, async () => ({ name: null, symbol: null, decimals: 18 }));
  store.upsertVenue(venue());
  store.upsertAsset(asset(BASE, 18));
  store.upsertAsset(asset(USDG_ADDRESS, 6));
  store.upsertMarket(market());
  await bindWriterFence(fence, () => persistEngine(engine, { skipSwaps: true, skipSnapshots: true, skipCandles: true }));

  const now = new Date();
  // 1. Complete window with 3 swaps → 1 bucket (trades=3) + 3 candles (5m/1h/1d, txCount=3)
  store.insertSwap(swap(1, 100n, now));
  store.insertSwap(swap(2, 101n, new Date(now.getTime() + 1000)));
  store.insertSwap(swap(3, 102n, new Date(now.getTime() + 2000)));
  store.dirtyMarkets.add(MARKET_ID);
  await applyWindow(prisma, fence, store, checkpoint(102n), 100n, true);

  const buckets = await admin.query<{ trades: number }>(`SELECT trades FROM "DiscoveryMetricBucket" WHERE "marketId" = $1`, [MARKET_ID]);
  assert.equal(buckets.rows.length, 1, "complete window must write 1 DiscoveryMetricBucket");
  assert.equal(buckets.rows[0]!.trades, 3, "bucket trades must equal 3");
  const candles = await admin.query<{ interval: string; txCount: number }>(
    `SELECT interval, "txCount" FROM "DiscoveredCandle" WHERE "marketId" = $1 ORDER BY interval`,
    [MARKET_ID],
  );
  assert.equal(candles.rows.length, 3, "complete window must write 3 DiscoveredCandle rows");
  assert.deepEqual(candles.rows.map((row) => row.interval).sort(), ["1d", "1h", "5m"]);
  for (const row of candles.rows) assert.equal(row.txCount, 3, `${row.interval} txCount must equal 3`);

  // 2. Incomplete window (skippedMalformedLogs > 0, complete=false) → 0 new buckets/candles; snapshots may persist
  const beforeIncomplete = await counts(admin);
  const malformedBefore = engine.stats.skippedMalformedLogs;
  engine.stats.skippedMalformedLogs += 1;
  assert.ok(engine.stats.skippedMalformedLogs > malformedBefore);
  store.insertSwap(swap(4, 110n, new Date()));
  engine.ingestV2Sync(CHAIN, POOL, { reserve0: 1_000_000_000_000_000_000n, reserve1: 500_000_000n }, {
    timestamp: new Date(),
    blockNumber: 110n,
    logIndex: 4,
  });
  const complete = engine.stats.skippedMalformedLogs === 0;
  assert.equal(complete, false);
  await applyWindow(prisma, fence, store, checkpoint(110n), 103n, complete);
  const afterIncomplete = await counts(admin);
  assert.equal(afterIncomplete.buckets, beforeIncomplete.buckets, "incomplete window must not add buckets");
  assert.equal(afterIncomplete.candles, beforeIncomplete.candles, "incomplete window must not add candles");
  assert.ok(afterIncomplete.snapshots > beforeIncomplete.snapshots, "incomplete window may still persist snapshots");

  // 3. Cursor regression (nextBlock <= cursor.lastBlock) → no-op
  const beforeRegression = await counts(admin);
  store.insertSwap(swap(5, 102n, new Date()));
  await applyWindow(prisma, fence, store, checkpoint(102n), 100n, true);
  const afterRegression = await counts(admin);
  assert.deepEqual(afterRegression, beforeRegression, "cursor regression must leave all tables unchanged");

  // 4. V2 Sync writes LiquiditySnapshot; V2 Mint/Burn writes HistoricalV2LiquidityEvent, not LiquiditySnapshot
  const beforeLiquidity = await counts(admin);
  engine.ingestV2Sync(CHAIN, POOL, { reserve0: 2_000_000_000_000_000_000n, reserve1: 250_000_000n }, {
    timestamp: new Date(),
    blockNumber: 120n,
    logIndex: 7,
  });
  store.v2LiquidityEvents.push(mint(120n, hashFor(120), 20), burn(120n, hashFor(120), 21));
  await applyWindow(prisma, fence, store, checkpoint(120n), 111n, true);
  const syncSnaps = await admin.query<{ source: string }>(
    `SELECT source FROM "LiquiditySnapshot" WHERE "marketId" = $1 AND "blockNumber" = 120 ORDER BY source`,
    [MARKET_ID],
  );
  assert.deepEqual(syncSnaps.rows.map((row) => row.source), ["v2-sync:7"]);
  const mintBurnSnaps = await admin.query(
    `SELECT source FROM "LiquiditySnapshot" WHERE source LIKE 'v2-mint%' OR source LIKE 'v2-burn%' OR source LIKE '%mint%' OR source LIKE '%burn%'`,
  );
  assert.equal(mintBurnSnaps.rows.length, 0, "Mint/Burn must not write LiquiditySnapshot");
  const liquidityEvents = await admin.query<{ kind: string; blockNumber: string }>(
    `SELECT kind, "blockNumber"::text AS "blockNumber" FROM "HistoricalV2LiquidityEvent" ORDER BY kind`,
  );
  assert.deepEqual(liquidityEvents.rows.map((row) => row.kind), ["burn", "mint"]);
  assert.equal((await counts(admin)).v2liq, beforeLiquidity.v2liq + 2);

  // 5. commitCanonicalRewind deletes HistoricalV2LiquidityEvent rows above ancestor OR ancestor hash mismatch
  const ancestor = 115n;
  const ancestorHash = hashFor(115);
  await admin.query(
    `INSERT INTO "HistoricalV2LiquidityEvent" (
      id, "chainId", "venueId", "poolAddress", kind, "blockNumber", "blockHash", "txHash", "logIndex", timestamp,
      sender, recipient, amount0, amount1
    ) VALUES
      ('keep-below', 4663, 'uniswap-v2', $1, 'mint', 110, $2, $3, 3, now(), $4, NULL, 1, 1),
      ('keep-ancestor', 4663, 'uniswap-v2', $1, 'mint', 115, $5, $6, 4, now(), $4, NULL, 1, 1),
      ('drop-mismatch', 4663, 'uniswap-v2', $1, 'mint', 115, $7, $8, 5, now(), $4, NULL, 1, 1),
      ('drop-above', 4663, 'uniswap-v2', $1, 'burn', 120, $9, $10, 6, now(), $4, $11, 1, 1)
    `,
    [POOL, hashFor(110), txFor(30), SENDER, ancestorHash, txFor(31), hashFor(999), txFor(32), hashFor(120), txFor(33), RECIPIENT],
  );
  await bindWriterFence(fence, () =>
    commitCanonicalRewind({
      chainId: CHAIN,
      venueId: VENUE,
      ancestor: { number: ancestor, hash: ancestorHash, parentHash: hashFor(114) },
      orphanNotBefore: new Date(0),
    }),
  );
  const remaining = await admin.query<{ id: string }>(`SELECT id FROM "HistoricalV2LiquidityEvent" ORDER BY id`);
  const remainingIds = remaining.rows.map((row) => row.id);
  assert.equal(remainingIds.includes("keep-below"), true);
  assert.equal(remainingIds.includes("keep-ancestor"), true);
  assert.equal(remainingIds.includes("drop-mismatch"), false, "ancestor hash mismatch must be deleted");
  assert.equal(remainingIds.includes("drop-above"), false, "blockNumber > ancestor must be deleted");
  assert.equal(
    remainingIds.some((id) => id.startsWith("4663:") && liquidityEvents.rows.length > 0),
    false,
    "case 4 mint/burn at block 120 must be deleted",
  );

  await admin.end();
  console.log("validate-discovery-market-data-live: 5 HIGH cases passed on disposable PostgreSQL 16");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await writerLock?.release().catch(() => undefined);
    resetDiscoveryFenceForTests();
    setDiscoveryDatabaseForTests(null);
    spawnSync("pg_ctl", ["-D", dir, "-m", "fast", "stop"], { encoding: "utf8" });
    rmSync(dir, { recursive: true, force: true });
  });
