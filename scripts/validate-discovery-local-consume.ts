/**
 * Disposable PostgreSQL 16 proof for the local flag-gated staged consume driver.
 * Refuses port 5432 and any database other than dexomo_ingest_staging_test.
 * Does not start the writer, open RPC, or touch production databases.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { encodeAbiParameters, toEventSelector, type Address, type Hex } from "viem";

import { ROBINHOOD_V2_VENUE } from "../lib/discovery/constants";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { V2_PAIR_CREATED_EVENT } from "../lib/discovery/events";
import {
  INGEST_RECEIVER_ACTIVATION_APPROVED,
  INGEST_STAGING_MIGRATION_APPLIED,
  PgIngestStaging,
  applyDisposableStagingMigration,
  normalizeAlchemyRpcWindow,
  type NormalizedBlockRecord,
} from "../lib/discovery/ingest";
import { consumeLocalStagedWindow } from "../lib/discovery/ingest/local-consume";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { openWriterDatabase, type SessionLockHandle } from "../lib/discovery/writer-lock";
import {
  WRITER_FENCING_MIGRATION_APPLIED,
  bindWriterFence,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
  type WriterFence,
} from "../lib/discovery/writer-fence";

const port: number = 55442;
const database = "dexomo_ingest_staging_test";
const dir = mkdtempSync(join(tmpdir(), "dexomo-local-consume-"));
const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
const OBSERVED = "2026-12-30T00:00:00.000Z";
let writerLock: SessionLockHandle | undefined;
const FACTORY = ROBINHOOD_V2_VENUE.factory;
const TOKEN0 = "0x00000000000000000000000000000000000000a1" as Address;
const TOKEN1 = "0x00000000000000000000000000000000000000a2" as Address;
const PAIR = "0x00000000000000000000000000000000000000b1" as Address;

function hashFor(n: number): string {
  return `0x${n.toString(16).padStart(64, "0")}`;
}
function txFor(n: number): string {
  return `0x${(1000 + n).toString(16).padStart(64, "0")}`;
}
function topicAddress(value: Address): Hex {
  return `0x${value.toLowerCase().slice(2).padStart(64, "0")}` as Hex;
}

const pairCreated = {
  address: FACTORY,
  topics: [toEventSelector(V2_PAIR_CREATED_EVENT), topicAddress(TOKEN0), topicAddress(TOKEN1)],
  data: encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [PAIR, 1n]),
};

function records(delivery: string, numbers = [100, 101, 102]): NormalizedBlockRecord[] {
  return normalizeAlchemyRpcWindow({
    blocks: numbers.map((number) => ({
      number,
      hash: hashFor(number),
      parentHash: hashFor(number - 1),
      timestamp: 1_700_000_000 + number,
    })),
    logs: numbers.includes(100)
      ? [
          {
            ...pairCreated,
            logIndex: 0,
            transactionHash: txFor(100),
            blockNumber: 100,
            blockHash: hashFor(100),
          },
        ]
      : [],
    receiptsPresent: true,
    deliveryId: delivery,
    observedAt: OBSERVED,
  });
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function headersFor(numbers: number[]) {
  return new Map(
    numbers.map((n) => [String(n), { number: BigInt(n), hash: hashFor(n), parentHash: hashFor(n - 1) }]),
  );
}

async function main() {
  assert.equal(INGEST_STAGING_MIGRATION_APPLIED, false);
  assert.equal(INGEST_RECEIVER_ACTIVATION_APPROVED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  if (port === 5432) throw new Error("refusing port 5432");

  run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
  run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir}`]);
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", database]);

  const client = new Client({ connectionString: url });
  client.on("error", () => undefined);
  await client.connect();
  await applyDisposableStagingMigration(client);
  const staging = new PgIngestStaging(client);

  await client.query(`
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
  await client.query(
    "UPDATE discovery_writer_fence SET owner_pid = $1 WHERE chain_id = 4663 AND role = 'discovery-4663'",
    [writerLock.backendPid],
  );
  setDiscoveryDatabaseForTests(writer.prisma);
  requireDiscoveryFence();
  const fence: WriterFence = { chainId: 4663, role: "discovery-4663", epoch: 7n, ownerPid: writerLock.backendPid };

  // ---- Test 1: happy path ----
  for (const record of records("local-happy", [100, 101, 102])) {
    assert.equal((await staging.write(record)).inserted, true);
  }
  const happyResult = await bindWriterFence(fence, () =>
    consumeLocalStagedWindow({
      prisma: writer.prisma,
      staging,
      chainId: 4663,
      venueId: "uniswap-v2",
      from: 100n,
      to: 102n,
      checkpoint: { lastBlock: 99n, safeBlock: 99n, hash: hashFor(99) },
      verificationHeaders: headersFor([99, 100, 101, 102]),
      source: "alchemy-rpc",
    }),
  );
  assert.equal(happyResult.status, "consumed");
  assert.equal(happyResult.canonicalWrites, 3);
  assert.equal(happyResult.nextCheckpoint.lastBlock, 102n);
  assert.equal((await staging.readCheckpoint(4663, "staging"))?.lastBlock, 102n);
  assert.equal(Number((await client.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 4);
  assert.equal(
    (await client.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock,
    "102",
  );

  // ---- Test 2: empty staging -> incomplete + gap recorded ----
  const emptyResult = await bindWriterFence(fence, () =>
    consumeLocalStagedWindow({
      prisma: writer.prisma,
      staging,
      chainId: 4663,
      venueId: "uniswap-v2",
      from: 200n,
      to: 202n,
      checkpoint: { lastBlock: 102n, safeBlock: 102n, hash: hashFor(102) },
      verificationHeaders: headersFor([102, 200, 201, 202]),
      source: "alchemy-rpc",
    }),
  );
  assert.equal(emptyResult.status, "incomplete");
  assert.equal(emptyResult.canonicalWrites, 0);
  assert.equal(emptyResult.nextCheckpoint.lastBlock, 102n);
  assert.equal(emptyResult.gapReason, "staging-gap");
  assert.equal((await staging.readGap(4663, 200n, 202n))?.reason, "staging-gap");
  assert.equal(Number((await client.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 4);

  // ---- Test 3: reorg refusal ----
  const badParent = {
    ...records("local-reorg", [103])[0]!,
    parentHash: hashFor(1),
    deliveryId: "local-reorg:0",
  };
  await staging.write(badParent);
  const reorgHeaders = new Map(headersFor([102, 103]));
  reorgHeaders.set("103", { number: 103n, hash: hashFor(103), parentHash: hashFor(1) });
  const reorgResult = await bindWriterFence(fence, () =>
    consumeLocalStagedWindow({
      prisma: writer.prisma,
      staging,
      chainId: 4663,
      venueId: "uniswap-v2",
      from: 103n,
      to: 103n,
      checkpoint: { lastBlock: 102n, safeBlock: 102n, hash: hashFor(102) },
      verificationHeaders: reorgHeaders,
      source: "alchemy-rpc",
    }),
  );
  assert.equal(reorgResult.status, "reorg-refused");
  assert.equal(reorgResult.canonicalWrites, 0);
  assert.equal(reorgResult.nextCheckpoint.lastBlock, 102n);
  assert.ok(reorgResult.gapReason);
  assert.ok(["canonical-reorg", "unbounded-reorg", "parent-mismatch"].includes(reorgResult.gapReason!));
  assert.equal(Number((await client.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 4);
  assert.equal(
    (await client.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock,
    "102",
  );

  await writer.prisma.$disconnect();
  await writer.release();
  await client.end();
  console.log("PASS local-consume driver: happy path, empty staging, reorg refusal, checkpoint preservation");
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
