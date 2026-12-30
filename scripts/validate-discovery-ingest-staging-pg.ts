/**
 * Disposable PostgreSQL 16 durable staging proof.
 * Refuses port 5432 and every catalog except dexomo_ingest_staging_test.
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
  DiscoveryIngestError,
  INGEST_RECEIVER_ACTIVATION_APPROVED,
  INGEST_STAGING_MIGRATION_APPLIED,
  PgIngestStaging,
  applyDisposableStagingMigration,
  consumeDurableStagedWindow,
  consumeStagedWindowThroughFence,
  normalizeAlchemyRpcWindow,
  receiveAuthenticatedWindow,
  receiverCanonicalWriteGuard,
  serializeIngestDelivery,
  signIngestDelivery,
  type NormalizedBlockRecord,
} from "../lib/discovery/ingest";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WriterLockDenied, openWriterDatabase, type SessionLockHandle } from "../lib/discovery/writer-lock";
import {
  WriterFenceStale,
  WriterSessionLost,
  bindWriterFence,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
  WRITER_FENCING_MIGRATION_APPLIED,
  type WriterFence,
} from "../lib/discovery/writer-fence";

const port: number = 55441;
const database = "dexomo_ingest_staging_test";
const dir = mkdtempSync(join(tmpdir(), "dexomo-ingest-staging-"));
const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
const OBSERVED = "2026-12-25T00:00:00.000Z";
const SECRET = "fixture-ingest-receiver-secret";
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
  const window = records("pg-1");
  for (const record of window) {
    const written = await staging.write(record);
    assert.equal(written.inserted, true);
  }
  const duplicate = await staging.write(window[0]!);
  assert.equal(duplicate.duplicate, true);
  await staging.saveCheckpoint(4663, "historical", 102n, hashFor(102));
  await staging.write(records("near-head", [200])[0]!);
  await staging.saveCheckpoint(4663, "near-head", 200n, hashFor(200));
  await staging.recordGap(4663, 150n, 160n, "fixture gap");
  assert.equal((await staging.readCheckpoint(4663, "historical"))?.lastBlock, 102n);
  assert.equal((await staging.readCheckpoint(4663, "near-head"))?.lastBlock, 200n);
  await assert.rejects(
    () => staging.saveCheckpoint(4663, "historical", 100n, hashFor(100)),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "checkpoint-rewind",
  );

  const headers = new Map(
    [99, 100, 101, 102].map((number) => [
      String(number),
      { number: BigInt(number), hash: hashFor(number), parentHash: hashFor(number - 1) },
    ]),
  );
  const consumed = await consumeDurableStagedWindow({
    staging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: { lastBlock: 99n, safeBlock: 99n, hash: hashFor(99) },
    verificationHeaders: headers,
    source: "alchemy-rpc",
  });
  assert.equal(consumed.nextCheckpoint.lastBlock, 102n);

  await client.end();
  const restarted = new Client({ connectionString: url });
  restarted.on("error", () => undefined);
  await restarted.connect();
  const recovered = new PgIngestStaging(restarted);
  assert.equal(await recovered.lastDurableBlock(4663, "alchemy-rpc"), 200n);
  assert.equal((await recovered.contiguous(4663, 100n, 102n)).length, 3);
  assert.equal((await recovered.readCheckpoint(4663, "historical"))?.lastBlock, 102n);
  assert.equal((await recovered.readCheckpoint(4663, "near-head"))?.hash, hashFor(200));
  assert.equal((await recovered.readGap(4663, 150n, 160n))?.reason, "fixture gap");

  const recvRecords = records("recv-1");
  const body = serializeIngestDelivery("recv-1", recvRecords);
  const accepted = await receiveAuthenticatedWindow(recovered, {
    secret: SECRET,
    signature: signIngestDelivery(SECRET, body),
    body,
    records: recvRecords,
  });
  assert.equal(accepted.duplicates, 3);
  await assert.rejects(
    () =>
      receiveAuthenticatedWindow(recovered, {
        secret: SECRET,
        signature: signIngestDelivery(SECRET, body),
        body,
        records: records("recv-mismatch"),
      }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "receiver-auth",
  );
  await assert.rejects(
    () =>
      receiveAuthenticatedWindow(recovered, {
        secret: SECRET,
        signature: "00",
        body,
        records: records("recv-bad"),
      }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "receiver-auth",
  );
  const replay = { ...window[0]!, deliveryId: "replay-100" };
  assert.equal((await recovered.write(replay)).duplicate, true);
  await assert.rejects(
    () => recovered.write({ ...records("other", [101])[0]!, deliveryId: "replay-100" }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "delivery-conflict",
  );
  assert.throws(() => receiverCanonicalWriteGuard(), /sole canonical mutator/);
  assert.throws(() => recovered.refuseCanonical("CanonicalBlock"), /sole canonical mutator/);

  const other = new Client({ connectionString: url });
  other.on("error", () => undefined);
  await other.connect();
  const concurrent = new PgIngestStaging(other);
  const raced = await Promise.all([
    recovered.write(records("race", [105])[0]!),
    concurrent.write(records("race", [105])[0]!),
  ]);
  assert.equal(raced.filter((result) => result.inserted).length, 1);
  assert.equal(raced.filter((result) => result.duplicate).length, 1);
  const deliveryRace = await Promise.allSettled([
    recovered.write({ ...records("conc-a", [106])[0]!, deliveryId: "shared-delivery" }),
    concurrent.write({ ...records("conc-b", [107])[0]!, deliveryId: "shared-delivery" }),
  ]);
  assert.equal(deliveryRace.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(
    deliveryRace.filter(
      (result) =>
        result.status === "rejected" &&
        result.reason instanceof DiscoveryIngestError &&
        result.reason.code === "delivery-conflict",
    ).length,
    1,
  );
  await recovered.write(records("ckpt-a", [108])[0]!);
  await recovered.write({
    ...records("ckpt-b", [108])[0]!,
    source: "drpc-rpc",
    hash: hashFor(908),
    parentHash: hashFor(107),
    deliveryId: "ckpt-b:0",
  });
  const hashRace = await Promise.allSettled([
    recovered.saveCheckpoint(4663, "staging", 108n, hashFor(108)),
    concurrent.saveCheckpoint(4663, "staging", 108n, hashFor(908)),
  ]);
  assert.equal(hashRace.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(
    hashRace.filter(
      (result) =>
        result.status === "rejected" &&
        result.reason instanceof DiscoveryIngestError &&
        (result.reason.code === "checkpoint-hash-mismatch" || result.reason.code === "checkpoint-rewind"),
    ).length,
    1,
  );
  const firstStaging = await recovered.readCheckpoint(4663, "staging");
  const alchemyWon = hashRace[0]?.status === "fulfilled";
  const winnerHash = alchemyWon ? hashFor(108) : hashFor(908);
  const loserHash = alchemyWon ? hashFor(908) : hashFor(108);
  assert.equal(firstStaging?.hash, winnerHash);
  await assert.rejects(
    () => recovered.saveCheckpoint(4663, "staging", 108n, loserHash),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "checkpoint-hash-mismatch",
  );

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
  await assert.rejects(
    () =>
      writer.prisma.$transaction((tx) =>
        consumeStagedWindowThroughFence({
          staging: recovered,
          chainId: 4663,
          from: 100n,
          to: 102n,
          checkpoint: { lastBlock: 99n, safeBlock: 99n, hash: hashFor(99) },
          verificationHeaders: headers,
          venueId: "uniswap-v2",
          tx,
          source: "alchemy-rpc",
        }),
      ),
    /fence|WriterFenceRequired|required/i,
  );
  assert.equal(Number((await restarted.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 1);
  const fenced = await bindWriterFence(fence, () =>
    writer.prisma.$transaction((tx) =>
      consumeStagedWindowThroughFence({
        staging: recovered,
        chainId: 4663,
        from: 100n,
        to: 102n,
        checkpoint: { lastBlock: 99n, safeBlock: 99n, hash: hashFor(99) },
        verificationHeaders: headers,
        venueId: "uniswap-v2",
        tx,
        source: "alchemy-rpc",
      }),
    ),
  );
  assert.equal(fenced.canonicalWrites, 3);
  assert.equal(fenced.nextCheckpoint.lastBlock, 102n);
  await assert.rejects(
    () => recovered.saveCheckpoint(4663, "staging", fenced.nextCheckpoint.lastBlock, fenced.nextCheckpoint.hash),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "checkpoint-rewind",
  );
  assert.equal(Number((await restarted.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 4);
  assert.equal(
    (await restarted.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0]
      .lastBlock,
    "102",
  );
  assert.equal((await recovered.readCheckpoint(4663, "staging"))?.lastBlock, 108n);
  await assert.rejects(
    () => openWriterDatabase(url),
    (error: unknown) => error instanceof WriterLockDenied,
  );
  for (const record of records("compete", [103, 104])) {
    assert.equal((await recovered.write(record)).inserted, true);
  }
  assert.equal((await recovered.contiguous(4663, 103n, 105n, "alchemy-rpc")).length, 3);
  const competeHeaders = new Map(
    [102, 103, 104, 105].map((number) => [
      String(number),
      { number: BigInt(number), hash: hashFor(number), parentHash: hashFor(number - 1) },
    ]),
  );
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
  assert.equal(Number((await restarted.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 7);
  assert.equal(
    (await restarted.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0]
      .lastBlock,
    "105",
  );
  for (const number of [106, 107, 108]) {
    const written = await recovered.write({ ...records(`disconnect-${number}`, [number])[0]!, deliveryId: `disconnect-${number}` });
    assert.equal(written.inserted || written.duplicate, true);
  }
  assert.equal((await recovered.contiguous(4663, 106n, 108n, "alchemy-rpc")).length, 3);
  const disconnectHeaders = new Map(
    [105, 106, 107, 108].map((number) => [
      String(number),
      { number: BigInt(number), hash: hashFor(number), parentHash: hashFor(number - 1) },
    ]),
  );
  await assert.rejects(
    () =>
      bindWriterFence(fence, () =>
        writer.prisma.$transaction(async (tx) => {
          await consumeStagedWindowThroughFence({
            staging: recovered,
            chainId: 4663,
            from: 106n,
            to: 108n,
            checkpoint: { lastBlock: 105n, safeBlock: 105n, hash: hashFor(105) },
            verificationHeaders: disconnectHeaders,
            venueId: "uniswap-v2",
            tx,
            source: "alchemy-rpc",
          });
          await restarted.query("SELECT pg_terminate_backend($1::integer)", [writer.lock.backendPid]);
        }),
      ),
    (error: unknown) =>
      error instanceof WriterSessionLost ||
      error instanceof WriterFenceStale ||
      (error instanceof Error && /terminat|disconnect|ECONN|Connection|closed|session/i.test(error.message)),
  );
  assert.equal(Number((await restarted.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 7);
  assert.equal(
    (await restarted.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0]
      .lastBlock,
    "105",
  );
  assert.equal((await recovered.readCheckpoint(4663, "staging"))?.lastBlock, 108n);
  await writer.prisma.$disconnect().catch(() => undefined);
  writerLock = undefined;
  const recoveredWriter = await openWriterDatabase(url);
  writerLock = recoveredWriter.lock;
  await restarted.query(
    "UPDATE discovery_writer_fence SET owner_pid = $1, epoch = 7 WHERE chain_id = 4663 AND role = 'discovery-4663'",
    [recoveredWriter.lock.backendPid],
  );
  setDiscoveryDatabaseForTests(recoveredWriter.prisma);
  const recoveredFence: WriterFence = {
    chainId: 4663,
    role: "discovery-4663",
    epoch: 7n,
    ownerPid: recoveredWriter.lock.backendPid,
  };
  const resumed = await bindWriterFence(recoveredFence, () =>
    recoveredWriter.prisma.$transaction((tx) =>
      consumeStagedWindowThroughFence({
        staging: recovered,
        chainId: 4663,
        from: 106n,
        to: 108n,
        checkpoint: { lastBlock: 105n, safeBlock: 105n, hash: hashFor(105) },
        verificationHeaders: disconnectHeaders,
        venueId: "uniswap-v2",
        tx,
        source: "alchemy-rpc",
      }),
    ),
  );
  assert.equal(resumed.canonicalWrites, 3);
  assert.equal(resumed.nextCheckpoint.lastBlock, 108n);
  assert.equal(Number((await restarted.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 10);
  assert.equal(
    (await restarted.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0]
      .lastBlock,
    "108",
  );
  await restarted.query("UPDATE discovery_writer_fence SET epoch = 8");
  await assert.rejects(
    () =>
      bindWriterFence(recoveredFence, () =>
        recoveredWriter.prisma.$transaction((tx) =>
          consumeStagedWindowThroughFence({
            staging: recovered,
            chainId: 4663,
            from: 106n,
            to: 108n,
            checkpoint: { lastBlock: 105n, safeBlock: 105n, hash: hashFor(105) },
            verificationHeaders: disconnectHeaders,
            venueId: "uniswap-v2",
            tx,
            source: "alchemy-rpc",
          }),
        ),
      ),
    (error: unknown) => error instanceof WriterFenceStale,
  );
  assert.equal(Number((await restarted.query(`SELECT count(*) FROM "CanonicalBlock"`)).rows[0].count), 10);
  assert.equal((await recovered.readCheckpoint(4663, "staging"))?.lastBlock, 108n);
  assert.equal(
    (await restarted.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0]
      .lastBlock,
    "108",
  );
  await restarted.query("UPDATE discovery_writer_fence SET epoch = 7");
  const badParent = {
    ...records("reorg", [109])[0]!,
    parentHash: hashFor(1),
    deliveryId: "reorg:0",
  };
  await recovered.write(badParent);
  const reorgHeaders = new Map(disconnectHeaders);
  reorgHeaders.set("109", { number: 109n, hash: hashFor(109), parentHash: hashFor(1) });
  await assert.rejects(
    () =>
      bindWriterFence(recoveredFence, () =>
        recoveredWriter.prisma.$transaction((tx) =>
          consumeStagedWindowThroughFence({
            staging: recovered,
            chainId: 4663,
            from: 109n,
            to: 109n,
            checkpoint: { lastBlock: 108n, safeBlock: 108n, hash: hashFor(108) },
            verificationHeaders: reorgHeaders,
            venueId: "uniswap-v2",
            tx,
            source: "alchemy-rpc",
          }),
        ),
      ),
    (error: unknown) => error instanceof DiscoveryIngestError && (error.code === "canonical-reorg" || error.code === "parent-mismatch"),
  );
  assert.equal(
    (await restarted.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0]
      .lastBlock,
    "108",
  );
  await recoveredWriter.prisma.$disconnect();
  await recoveredWriter.release();
  await restarted.end();
  await other.end();
  console.log("PASS disposable PostgreSQL 16 ingest staging, bound receiver auth, crash recovery, concurrent dedupe, competing writers, lock-session disconnect, and fenced writer consume");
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
