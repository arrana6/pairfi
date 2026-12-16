/**
 * Contract commits without V2 activity, then receipt catch-up from the
 * contract cursor. Disposable PostgreSQL 16. No live RPC and no indexer start.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import type { Hex } from "viem";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { contractCatchUpFrom, storedContractReceiptBlock } from "../lib/discovery/contract-runtime";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { commitIndexerWindow, executeIndexerWindow, rewindIndexerWindow, selectContractCommit } from "../lib/discovery/indexer-window";
import { readContractCoverage, readDiscoveredContract } from "../lib/discovery/read-api";
import { caChainLookupEnabled } from "../lib/discovery/ca-chain-lookup";
import { WRITER_FENCING_MIGRATION_APPLIED, WriterFenceStale } from "../lib/discovery/writer-fence";
import { assertDiscoveryWriterMayStart } from "../lib/discovery/writer-startup";

const port: number = 55437;
const database = "dexomo_canonical_test";
const dir = mkdtempSync(join(tmpdir(), "dexomo-pg16-i5h-"));
const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const A = "0x1111111111111111111111111111111111111111";
const D = "0x4444444444444444444444444444444444444444";
const SENDER = "0x5555555555555555555555555555555555555555";

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function headers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    number: BigInt(index + 1),
    hash: H(index + 1),
    parentHash: H(index),
  }));
}

function creation(address: string) {
  return [{ txHash: H(120), txIndex: 0, status: "success" as const, to: null, contractAddress: address }];
}

async function main() {
  if (port === 5432) throw new Error("refusing port 5432");
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(caChainLookupEnabled({}), false);
  assert.throws(() => assertDiscoveryWriterMayStart(), /WRITER_FENCING_MIGRATION_APPLIED is false/);
  assert.equal(await storedContractReceiptBlock(), null);
  assert.equal(await storedContractReceiptBlock(true, async () => 4n), 4n);
  assert.equal(contractCatchUpFrom({ lastReceiptBlock: 4n, venueFrom: 7n }), 5n);
  assert.equal(contractCatchUpFrom({ lastReceiptBlock: null, venueFrom: 7n }), 7n);
  const indexer = readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
  assert.equal(indexer.includes("selectContractCommit"), true);
  assert.equal(indexer.includes("contractCatchUpFrom"), true);
  assert.equal(indexer.includes("eth_getBlockReceipts"), false);

  run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
  run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir}`]);
  run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", database]);
  const admin = new Client({ connectionString: url });
  admin.on("error", () => undefined);
  await admin.connect();
  const identity = await admin.query(`SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version`);
  assert.equal(identity.rows[0].name, database);
  assert.equal(Number(identity.rows[0].port), port);
  assert.ok(Number(identity.rows[0].version) >= 160000 && Number(identity.rows[0].version) < 170000);
  const locked = await admin.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(4663, 910001) AS locked");
  assert.equal(locked.rows[0]?.locked, true);
  await admin.query(`
    CREATE TABLE discovery_writer_fence (chain_id integer NOT NULL, role text NOT NULL, epoch bigint NOT NULL, owner_pid integer NOT NULL, PRIMARY KEY (chain_id, role));
    INSERT INTO discovery_writer_fence VALUES (4663, 'discovery-4663', 7, 1);
    CREATE TABLE "DiscoveryIndexerState" (id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL, "lastBlock" bigint NOT NULL, "safeBlock" bigint NOT NULL, "startBlock" bigint NOT NULL);
    INSERT INTO "DiscoveryIndexerState" VALUES
      ('4663:uniswap-v2', 4663, 'uniswap-v2', 0, 0, 1),
      ('4663:uniswap-v4', 4663, 'uniswap-v4', 0, 0, 1);
    CREATE TABLE "DiscoveredMarket" (id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL, "poolId" text NOT NULL);
    CREATE TABLE "DiscoveredSwap" (id text PRIMARY KEY, "marketId" text NOT NULL, "blockNumber" bigint NOT NULL);
    CREATE TABLE "LiquiditySnapshot" (id text PRIMARY KEY, "marketId" text NOT NULL, "blockNumber" bigint NOT NULL, source text NOT NULL, "liquidityUsd" numeric);
  `);
  await admin.query(readFileSync(new URL("../docs/discovery/discovery-canonical-block-v1.sql", import.meta.url), "utf8"));
  await admin.query(readFileSync(new URL("../docs/discovery/discovery-contract-v1.sql", import.meta.url), "utf8"));

  const only = await executeIndexerWindow({
    chainId: 4663, venueId: "uniswap-v2", from: 1n, to: 1n, startBlock: 1n, headers: headers(1), logCount: 0, scanEnabled: true,
    provider: { async receipts() { return creation(A); }, async traces() { return []; } },
  });
  const onlyWrite = selectContractCommit({ venueId: "contract-only", owner: "contract-only", scan: only.scan });
  assert.ok(onlyWrite);
  assert.equal(only.logCount, 0);
  await commitIndexerWindow(admin, { lockHeld: true, epoch: 7n, checkpoints: [], headers: [], scan: only.scan });
  await commitIndexerWindow(admin, { lockHeld: true, epoch: 7n, checkpoints: [], headers: [], scan: only.scan });
  assert.equal((await readContractCoverage(admin)).contracts, 1);
  assert.equal((await readDiscoveredContract(admin, A)).contract?.provenance, "top_level_receipt");
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "0");

  const v4 = await executeIndexerWindow({
    chainId: 4663, venueId: "uniswap-v4", from: 1n, to: 1n, startBlock: 1n, headers: headers(1), logCount: 2, scanEnabled: false,
    provider: { async receipts() { throw new Error("receipts"); }, async traces() { throw new Error("traces"); } },
  });
  assert.equal(selectContractCommit({ venueId: "uniswap-v4", owner: "uniswap-v2", scan: v4.scan }), null);
  await commitIndexerWindow(admin, { lockHeld: true, epoch: 7n, checkpoints: [v4.checkpoint], headers: headers(1), scan: v4.scan });
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v4'`)).rows[0].lastBlock, "1");
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "0");

  for (const block of [2, 3, 4]) {
    const empty = await executeIndexerWindow({
      chainId: 4663, venueId: "uniswap-v2", from: BigInt(block), to: BigInt(block), startBlock: 1n,
      headers: headers(block), logCount: 0, scanEnabled: true, contractResumeFrom: BigInt(block),
      provider: { async receipts() { return []; }, async traces() { return []; } },
    });
    const write = selectContractCommit({ venueId: "uniswap-v2", owner: "uniswap-v2", scan: empty.scan });
    assert.ok(write);
    assert.equal(empty.logCount, 0);
    await commitIndexerWindow(admin, { lockHeld: true, epoch: 7n, checkpoints: [empty.checkpoint], headers: headers(block), scan: empty.scan });
  }
  assert.equal((await admin.query(`SELECT count(*)::int AS count FROM "DiscoveredSwap"`)).rows[0].count, 0);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "4");
  assert.equal((await readContractCoverage(admin)).processedBlock, "4");

  await assert.rejects(async () => { throw new Error("v2 logs unavailable"); }, /v2 logs unavailable/);
  const failedVenue = await executeIndexerWindow({
    chainId: 4663, venueId: "uniswap-v2", from: 5n, to: 5n, startBlock: 1n, headers: headers(5), logCount: 0,
    scanEnabled: true, contractResumeFrom: 5n,
    provider: {
      async receipts(number) { return number === 5n ? creation(D) : []; },
      async traces() { return []; },
    },
  });
  const failedWrite = selectContractCommit({ venueId: "contract-only", owner: "contract-only", scan: failedVenue.scan });
  assert.equal(failedWrite?.contractBlocks.length, 1);
  await commitIndexerWindow(admin, { lockHeld: true, epoch: 7n, checkpoints: [], headers: [], scan: failedVenue.scan });
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "4");
  assert.equal((await readDiscoveredContract(admin, D)).contract?.classification, "unknown");
  assert.equal((await readContractCoverage(admin)).processedBlock, "5");

  await admin.query(`UPDATE discovery_writer_fence SET epoch = 8 WHERE chain_id = 4663`);
  await assert.rejects(
    () => commitIndexerWindow(admin, { lockHeld: true, epoch: 7n, checkpoints: [], headers: [], scan: failedVenue.scan }),
    (error: unknown) => error instanceof WriterFenceStale,
  );
  await admin.query(`UPDATE discovery_writer_fence SET epoch = 7 WHERE chain_id = 4663`);
  assert.equal((await readContractCoverage(admin)).contracts, 2);

  await rewindIndexerWindow(admin, { lockHeld: true, epoch: 7n, ancestor: { number: 3n, hash: H(3) } });
  assert.equal((await readDiscoveredContract(admin, A)).contract?.address, A);
  assert.equal((await readDiscoveredContract(admin, D)).contract, null);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "3");
  assert.equal((await readContractCoverage(admin)).processedBlock, "3");

  await admin.query(`
    DELETE FROM "DiscoveredContract";
    DELETE FROM "ContractDiscoveryHeader";
    DELETE FROM "ContractDiscoveryCursor";
    DELETE FROM "CanonicalBlock";
    DELETE FROM "DiscoveredSwap";
    UPDATE "DiscoveryIndexerState" SET "lastBlock" = 0, "safeBlock" = 0;
  `);

  let recover = false;
  const gap = await executeIndexerWindow({
    chainId: 4663, venueId: "uniswap-v2", from: 1n, to: 6n, startBlock: 1n, headers: headers(6), logCount: 1, scanEnabled: true,
    provider: {
      async receipts(number) {
        if (!recover && number === 5n) throw new Error("receipts unavailable");
        if (number === 2n) return creation(A);
        return [];
      },
      async traces(number) {
        if (number === 3n) return null;
        return [];
      },
    },
  });
  assert.equal(gap.scan.scannedThrough, 4n);
  assert.equal(gap.scan.reason, "receipts-unavailable");
  assert.equal(gap.checkpoint.lastBlock, 6n);
  const v4Gap = await executeIndexerWindow({
    chainId: 4663, venueId: "uniswap-v4", from: 1n, to: 6n, startBlock: 1n, headers: headers(6), logCount: 1, scanEnabled: false,
  });
  await commitIndexerWindow(admin, {
    lockHeld: true, epoch: 7n, checkpoints: [gap.checkpoint, v4Gap.checkpoint], headers: headers(6), scan: gap.scan,
  });
  const stalled = await readContractCoverage(admin);
  assert.equal(stalled.receiptBlock, "4");
  assert.equal(stalled.exhaustiveBlock, "2");
  assert.equal(stalled.processedBlock, "4");
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "6");
  assert.notEqual(stalled.processedBlock, "6");

  const child = spawnSync("pnpm", ["exec", "tsx", "scripts/validate-discovery-runtime-pg-read.ts"], {
    encoding: "utf8",
    env: { ...process.env, DISCOVERY_CONTRACT_TEST_URL: url },
  });
  if (child.status !== 0) throw new Error(child.stderr || child.stdout);
  assert.match(child.stdout, /6 null incomplete 2 4 6 unknown/);

  const storedReceipt = await storedContractReceiptBlock(true, async () => BigInt((await readContractCoverage(admin)).receiptBlock ?? "0"));
  const resume = contractCatchUpFrom({ lastReceiptBlock: storedReceipt, venueFrom: 7n });
  assert.equal(resume, 5n);
  recover = true;
  const caught = await executeIndexerWindow({
    chainId: 4663, venueId: "uniswap-v2", from: 7n, to: 7n, startBlock: 1n, headers: headers(7), logCount: 0,
    scanEnabled: true, contractResumeFrom: resume,
    provider: {
      async receipts(number) {
        assert.ok(number >= 5n);
        return [];
      },
      async traces() { return []; },
    },
  });
  assert.equal(caught.scan.blocks[0]?.number, 5n);
  assert.equal(caught.scan.blocks.at(-1)?.number, 7n);
  assert.equal(caught.scan.calls[0], "receipts:5:1");
  assert.equal(caught.scan.calls.some((call) => call.startsWith("receipts:7:")), true);
  await commitIndexerWindow(admin, { lockHeld: true, epoch: 7n, checkpoints: [], headers: [], scan: caught.scan });
  const recovered = await readContractCoverage(admin);
  assert.equal(recovered.processedBlock, "7");
  assert.equal(recovered.receiptBlock, "7");
  assert.equal(recovered.exhaustiveBlock, "2");
  assert.equal(recovered.contracts, 1);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "6");

  await rewindIndexerWindow(admin, { lockHeld: true, epoch: 7n, ancestor: { number: 4n, hash: H(4) } });
  const afterReorg = await readContractCoverage(admin);
  assert.equal(afterReorg.processedBlock, "4");
  assert.equal(afterReorg.exhaustiveBlock, "2");
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "4");
  const again = contractCatchUpFrom({ lastReceiptBlock: BigInt(afterReorg.receiptBlock ?? "0"), venueFrom: 8n });
  assert.equal(again, 5n);

  await admin.end();
  console.log("validate-discovery-activation: ok (contract-only commit, receipt catch-up)");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  spawnSync("pg_ctl", ["-D", dir, "stop", "-m", "immediate"]);
  rmSync(dir, { recursive: true, force: true });
});
