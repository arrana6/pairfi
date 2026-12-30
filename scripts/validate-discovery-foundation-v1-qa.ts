/**
 * Discovery foundation v1 QA draft.
 * Disposable PostgreSQL 16 only. Refuses port 5432 and any database name
 * containing "pairfi". Does not start the writer process against production,
 * open live RPC, or apply production migrations.
 *
 * This file is a draft. Do not treat a missing run as a passing proof.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";

import { PUBLIC_RH_RPC } from "../lib/data/config";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import {
  DiscoveryIngestError,
  INGEST_RECEIVER_ACTIVATION_APPROVED,
  INGEST_STAGING_MIGRATION_APPLIED,
  PgIngestStaging,
  applyDisposableStagingMigration,
  consumeStagedWindowThroughFence,
  normalizeAlchemyRpcWindow,
  receiveAuthenticatedWindow,
  serializeIngestDelivery,
  signIngestDelivery,
  type NormalizedBlockRecord,
} from "../lib/discovery/ingest";
import {
  discoveryVenueRegistry,
  type DiscoveryVenueRegistration,
} from "../lib/discovery/venue-registry";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED } from "../lib/discovery/writer-commit-fence";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED, LIVE_VENUE_IDS } from "../lib/discovery/writer-controls";
import {
  WRITER_FENCING_MIGRATION_APPLIED,
  bindWriterFence,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
  type WriterFence,
} from "../lib/discovery/writer-fence";
import { openWriterDatabase, type SessionLockHandle } from "../lib/discovery/writer-lock";
import { DiscoveryWriterRpcConfigError, requireDiscoveryWriterRpcUrl } from "../lib/discovery/writer-rpc";

const port: number = 55443;
const database = "dexomo_ingest_staging_test";
const dir = mkdtempSync(join(tmpdir(), "dexomo-qa-"));
const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
const OBSERVED = "2026-12-25T00:00:00.000Z";
const SECRET = "fixture-qa-receiver-secret";
const TRADING = "https://trading-rpc.example.invalid/live";
const DEDICATED = "https://robinhood-mainnet.g.alchemy.com/v2/qa-fixture-not-a-secret";
let writerLock: SessionLockHandle | undefined;

function hashFor(n: number): string {
  return `0x${n.toString(16).padStart(64, "0")}`;
}

function records(
  delivery: string,
  numbers: number[],
  receiptsPresent = true,
): NormalizedBlockRecord[] {
  return normalizeAlchemyRpcWindow({
    blocks: numbers.map((number) => ({
      number,
      hash: hashFor(number),
      parentHash: hashFor(number - 1),
      timestamp: 1_700_000_000 + number,
    })),
    logs: [],
    receiptsPresent,
    deliveryId: delivery,
    observedAt: OBSERVED,
  });
}

function headersFor(numbers: number[]) {
  return new Map(
    numbers.map((number) => [
      String(number),
      { number: BigInt(number), hash: hashFor(number), parentHash: hashFor(number - 1) },
    ]),
  );
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function source(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

async function lastIndexerBlock(client: Client): Promise<string> {
  return (await client.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0]
    .lastBlock as string;
}

async function canonicalCount(client: Client): Promise<number> {
  return Number((await client.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count);
}

async function main() {
  // 11. activation flags stay false
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(INGEST_STAGING_MIGRATION_APPLIED, false);
  assert.equal(INGEST_RECEIVER_ACTIVATION_APPROVED, false);

  // 9. V3 startBlock remains null, livePoller false
  assert.equal(([...LIVE_VENUE_IDS] as string[]).includes("uniswap-v3"), false);
  const v3: DiscoveryVenueRegistration | undefined = discoveryVenueRegistry().find((entry) => entry.venueId === "uniswap-v3");
  assert.ok(v3);
  assert.equal(v3.startBlock, null);
  assert.equal(v3.livePoller, false);

  // 10. liquidity labels stay honest
  for (const path of ["lib/discovery/engine.ts", "lib/discovery/v2.ts", "lib/discovery/historical-liquidity-store.ts"]) {
    const text = source(path);
    assert.equal(text.includes("verified liquidity"), false, `${path} must not claim verified liquidity`);
    assert.equal(text.includes("VERIFIED LIQUIDITY"), false, `${path} must not claim VERIFIED LIQUIDITY`);
  }

  // 7. DISCOVERY_RPC_URL isolation
  assert.throws(
    () =>
      requireDiscoveryWriterRpcUrl({
        ROBINHOOD_MAINNET_RPC_URL: TRADING,
        PAIRFI_LIVE_RPC_URL: TRADING,
      }),
    DiscoveryWriterRpcConfigError,
  );
  assert.throws(() => requireDiscoveryWriterRpcUrl({ DISCOVERY_RPC_URL: PUBLIC_RH_RPC }), /public Robinhood RPC/);
  assert.equal(
    requireDiscoveryWriterRpcUrl({
      DISCOVERY_RPC_URL: DEDICATED,
      ROBINHOOD_MAINNET_RPC_URL: TRADING,
      PAIRFI_LIVE_RPC_URL: TRADING,
      PUBLIC_RH_RPC,
    }),
    DEDICATED,
  );

  if (port === 5432) throw new Error("refusing port 5432");
  if (database.toLowerCase().includes("pairfi")) throw new Error("refusing a database name containing pairfi");

  run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
  run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir}`]);
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", database]);

  const client = new Client({ connectionString: url });
  client.on("error", () => undefined);
  await client.connect();
  await applyDisposableStagingMigration(client);
  const staging = new PgIngestStaging(client);

  const window = records("qa-1", [100, 101, 102]);
  for (const record of window) {
    assert.equal((await staging.write(record)).inserted, true);
  }

  // 1. duplicate delivery + identical replay — no double canonical write
  const duplicate = await staging.write(window[0]!);
  assert.equal(duplicate.duplicate, true);
  const replayBody = serializeIngestDelivery("qa-1", window);
  const replayed = await receiveAuthenticatedWindow(staging, {
    secret: SECRET,
    signature: signIngestDelivery(SECRET, replayBody),
    body: replayBody,
    records: window,
  });
  assert.equal(replayed.duplicates, 3);

  // 2. deliveryId conflict — fail closed
  await assert.rejects(
    () => staging.write({ ...records("other", [101])[0]!, deliveryId: window[0]!.deliveryId }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "delivery-conflict",
  );

  // 5. disposable PG crash recovery — lastDurableBlock preserved
  assert.equal(await staging.lastDurableBlock(4663, "alchemy-rpc"), 102n);
  await client.end();
  const restarted = new Client({ connectionString: url });
  restarted.on("error", () => undefined);
  await restarted.connect();
  const recovered = new PgIngestStaging(restarted);
  assert.equal(await recovered.lastDurableBlock(4663, "alchemy-rpc"), 102n);
  assert.equal((await recovered.contiguous(4663, 100n, 102n, "alchemy-rpc")).length, 3);

  await restarted.query(`
    CREATE TABLE "CanonicalBlock" (
      projector text NOT NULL, "chainId" integer NOT NULL, number bigint NOT NULL, hash text NOT NULL,
      "parentHash" text NOT NULL, "blockTimestamp" timestamp(3),
      PRIMARY KEY (projector, "chainId", number)
    );
    CREATE TABLE "DiscoveryIndexerState" (
      id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL,
      "lastBlock" bigint NOT NULL, "safeBlock" bigint NOT NULL, "startBlock" bigint NOT NULL,
      "lastBlockHash" text, "lastParentHash" text,
      "updatedAt" timestamp(3) NOT NULL DEFAULT now(), UNIQUE ("chainId", "venueId")
    );
    CREATE TABLE discovery_writer_fence (
      chain_id integer NOT NULL, role text NOT NULL, epoch bigint NOT NULL, owner_pid integer NOT NULL,
      PRIMARY KEY (chain_id, role)
    );
    INSERT INTO discovery_writer_fence VALUES (4663, 'discovery-4663', 7, 0);
    INSERT INTO "CanonicalBlock" (projector,"chainId",number,hash,"parentHash")
    VALUES ('discovery:4663:uniswap-v2',4663,99,'${hashFor(99)}','${hashFor(98)}');
    INSERT INTO "DiscoveryIndexerState" (id,"chainId","venueId","lastBlock","safeBlock","startBlock")
    VALUES ('4663:uniswap-v2',4663,'uniswap-v2',99,99,1);
  `);

  const writer = await openWriterDatabase(url);
  writerLock = writer.lock;
  await restarted.query(
    "UPDATE discovery_writer_fence SET owner_pid = $1 WHERE chain_id = 4663 AND role = 'discovery-4663'",
    [writerLock.backendPid],
  );
  setDiscoveryDatabaseForTests(writer.prisma);
  requireDiscoveryFence();
  const fence: WriterFence = {
    chainId: 4663,
    role: "discovery-4663",
    epoch: 7n,
    ownerPid: writerLock.backendPid,
  };
  const firstHeaders = headersFor([99, 100, 101, 102]);
  const first = await bindWriterFence(fence, () =>
    writer.prisma.$transaction((tx) =>
      consumeStagedWindowThroughFence({
        staging: recovered,
        chainId: 4663,
        from: 100n,
        to: 102n,
        checkpoint: { lastBlock: 99n, safeBlock: 99n, hash: hashFor(99) },
        verificationHeaders: firstHeaders,
        venueId: "uniswap-v2",
        tx,
        source: "alchemy-rpc",
      }),
    ),
  );
  assert.equal(first.canonicalWrites, 3);
  assert.equal(await canonicalCount(restarted), 4);
  assert.equal(await lastIndexerBlock(restarted), "102");
  for (const record of window) {
    assert.equal((await recovered.write(record)).duplicate, true);
  }
  await assert.rejects(() =>
    bindWriterFence(fence, () =>
      writer.prisma.$transaction((tx) =>
        consumeStagedWindowThroughFence({
          staging: recovered,
          chainId: 4663,
          from: 100n,
          to: 102n,
          checkpoint: { lastBlock: 99n, safeBlock: 99n, hash: hashFor(99) },
          verificationHeaders: firstHeaders,
          venueId: "uniswap-v2",
          tx,
          source: "alchemy-rpc",
        }),
      ),
    ),
  );
  assert.equal(await canonicalCount(restarted), 4);
  assert.equal(await lastIndexerBlock(restarted), "102");

  // 8. incomplete receipt cannot advance checkpoint
  const incomplete = records("qa-incomplete", [103], false)[0]!;
  assert.equal((await recovered.write(incomplete)).inserted, true);
  await assert.rejects(
    () =>
      bindWriterFence(fence, () =>
        writer.prisma.$transaction((tx) =>
          consumeStagedWindowThroughFence({
            staging: recovered,
            chainId: 4663,
            from: 103n,
            to: 103n,
            checkpoint: { lastBlock: 102n, safeBlock: 102n, hash: hashFor(102) },
            verificationHeaders: headersFor([102, 103]),
            venueId: "uniswap-v2",
            tx,
            source: "alchemy-rpc",
          }),
        ),
      ),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "incomplete-receipts",
  );
  assert.equal(await lastIndexerBlock(restarted), "102");
  await restarted.query(`DELETE FROM "DiscoveryIngestStagingBlock" WHERE "chainId" = 4663 AND number = 103`);

  // 3. parent-hash discontinuity — fail closed
  await assert.rejects(
    () => recovered.contiguous(4663, 103n, 103n, "alchemy-rpc"),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "staging-gap",
  );
  const discontinuous = { ...records("qa-parent", [103])[0]!, parentHash: hashFor(1), deliveryId: "qa-parent:0" };
  assert.equal((await recovered.write(discontinuous)).inserted, true);
  await assert.rejects(
    () =>
      bindWriterFence(fence, () =>
        writer.prisma.$transaction((tx) =>
          consumeStagedWindowThroughFence({
            staging: recovered,
            chainId: 4663,
            from: 103n,
            to: 103n,
            checkpoint: { lastBlock: 102n, safeBlock: 102n, hash: hashFor(102) },
            verificationHeaders: new Map([
              ["102", { number: 102n, hash: hashFor(102), parentHash: hashFor(101) }],
              ["103", { number: 103n, hash: hashFor(103), parentHash: hashFor(1) }],
            ]),
            venueId: "uniswap-v2",
            tx,
            source: "alchemy-rpc",
          }),
        ),
      ),
    (error: unknown) =>
      error instanceof DiscoveryIngestError && (error.code === "parent-mismatch" || error.code === "staging-gap"),
  );
  assert.equal(await lastIndexerBlock(restarted), "102");
  await restarted.query(`DELETE FROM "DiscoveryIngestStagingBlock" WHERE "chainId" = 4663 AND number = 103`);

  for (const record of records("qa-compete", [103, 104, 105])) {
    assert.equal((await recovered.write(record)).inserted, true);
  }

  // 6. competing fenced consumers — only one commits
  const competeHeaders = headersFor([102, 103, 104, 105]);
  const competing = await Promise.allSettled([
    bindWriterFence(fence, () =>
      writer.prisma.$transaction((tx) =>
        consumeStagedWindowThroughFence({
          staging: recovered,
          chainId: 4663,
          from: 103n,
          to: 105n,
          checkpoint: { lastBlock: 102n, safeBlock: 102n, hash: hashFor(102) },
          verificationHeaders: competeHeaders,
          venueId: "uniswap-v2",
          tx,
          source: "alchemy-rpc",
        }),
      ),
    ),
    bindWriterFence(fence, () =>
      writer.prisma.$transaction((tx) =>
        consumeStagedWindowThroughFence({
          staging: recovered,
          chainId: 4663,
          from: 103n,
          to: 105n,
          checkpoint: { lastBlock: 102n, safeBlock: 102n, hash: hashFor(102) },
          verificationHeaders: competeHeaders,
          venueId: "uniswap-v2",
          tx,
          source: "alchemy-rpc",
        }),
      ),
    ),
  ]);
  const competingWrites = competing.flatMap((result) => (result.status === "fulfilled" ? [result.value.canonicalWrites] : []));
  assert.equal(competingWrites.filter((count) => count === 3).length, 1);
  assert.equal(competingWrites.reduce((sum, count) => sum + count, 0), 3);
  assert.equal(await canonicalCount(restarted), 7);
  assert.equal(await lastIndexerBlock(restarted), "105");

  for (const record of records("qa-advance", [106, 107, 108])) {
    assert.equal((await recovered.write(record)).inserted, true);
  }
  const advanced = await bindWriterFence(fence, () =>
    writer.prisma.$transaction((tx) =>
      consumeStagedWindowThroughFence({
        staging: recovered,
        chainId: 4663,
        from: 106n,
        to: 108n,
        checkpoint: { lastBlock: 105n, safeBlock: 105n, hash: hashFor(105) },
        verificationHeaders: headersFor([105, 106, 107, 108]),
        venueId: "uniswap-v2",
        tx,
        source: "alchemy-rpc",
      }),
    ),
  );
  assert.equal(advanced.nextCheckpoint.lastBlock, 108n);
  assert.equal(await lastIndexerBlock(restarted), "108");

  // 4. staged reorg refusal — canonical checkpoint unchanged
  const reorg = { ...records("qa-reorg", [109])[0]!, parentHash: hashFor(1), deliveryId: "qa-reorg:0" };
  assert.equal((await recovered.write(reorg)).inserted, true);
  await assert.rejects(
    () =>
      bindWriterFence(fence, () =>
        writer.prisma.$transaction((tx) =>
          consumeStagedWindowThroughFence({
            staging: recovered,
            chainId: 4663,
            from: 109n,
            to: 109n,
            checkpoint: { lastBlock: 108n, safeBlock: 108n, hash: hashFor(108) },
            verificationHeaders: new Map([
              ["108", { number: 108n, hash: hashFor(108), parentHash: hashFor(107) }],
              ["109", { number: 109n, hash: hashFor(109), parentHash: hashFor(1) }],
            ]),
            venueId: "uniswap-v2",
            tx,
            source: "alchemy-rpc",
          }),
        ),
      ),
    (error: unknown) =>
      error instanceof DiscoveryIngestError &&
      (error.code === "canonical-reorg" || error.code === "parent-mismatch" || error.code === "staging-gap"),
  );
  assert.equal(await lastIndexerBlock(restarted), "108");

  await writer.prisma.$disconnect();
  await writer.release();
  writerLock = undefined;
  await restarted.end();
  console.log("PASS discovery foundation v1 QA draft assertions");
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
