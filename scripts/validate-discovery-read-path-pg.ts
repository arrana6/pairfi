/**
 * Disposable PostgreSQL 16 proof for the enabled scan path and the read API.
 * Refuses port 5432 and every database except dexomo_canonical_test.
 * The cluster is created under /tmp and removed at the end. No server is started.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { applyAndSave, rewindAndSave } from "../lib/discovery/contract-pg";
import type { ContractBlockObservation } from "../lib/discovery/contract-creation";
import { discoveryFreshnessLabels, readContractCoverage, readDiscoveredContract, readIndexedMarket, readLastSwapBlock } from "../lib/discovery/read-api";
import { WriterLockLost } from "../lib/discovery/writer-lock";
import { WriterFenceStale } from "../lib/discovery/writer-fence";

const port: number = 55435;
const database = "dexomo_canonical_test";
const dir = mkdtempSync(join(tmpdir(), "dexomo-pg16-i5f-"));
const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const C = "0x3333333333333333333333333333333333333333";
const PAIR = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const V3 = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const V4 = H(70);
const V2_ID = `4663:uniswap-v2:${PAIR}`;
const V3_ID = `4663:uniswap-v3:${V3}`;
const V4_ID = `4663:uniswap-v4:${V4}`;

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  return `0x${(32).toString(16).padStart(64, "0")}${value.length.toString(16).padStart(64, "0")}${hex}`;
}

function empty(number: number): ContractBlockObservation {
  return { chainId: 4663, number: BigInt(number), hash: H(number), parentHash: H(number - 1), receipts: [], traces: [] };
}

function deployment(number: number): ContractBlockObservation {
  return {
    chainId: 4663,
    number: BigInt(number),
    hash: H(number),
    parentHash: H(number - 1),
    receipts: [
      { txHash: H(120), txIndex: 0, status: "success", to: null, contractAddress: A },
      { txHash: H(121), txIndex: 1, status: "success", to: "0x5555555555555555555555555555555555555555", contractAddress: null },
      { txHash: H(122), txIndex: 2, status: "reverted", to: null, contractAddress: C },
    ],
    traces: [{ txHash: H(121), kind: "create2", success: true, address: B }],
  };
}

function missingTraces(number: number): ContractBlockObservation {
  return {
    chainId: 4663,
    number: BigInt(number),
    hash: H(number),
    parentHash: H(number - 1),
    receipts: [{ txHash: H(130), txIndex: 0, status: "success", to: "0x5555555555555555555555555555555555555555", contractAddress: null }],
    traces: null,
  };
}

async function guarded(lockHeld: boolean, write: () => Promise<void>) {
  if (!lockHeld) throw new WriterLockLost("Discovery writer lock was lost before commit.");
  await write();
}

async function main() {
  if (port === 5432) throw new Error("refusing port 5432");
  if (database !== "dexomo_canonical_test") throw new Error("refusing a database other than dexomo_canonical_test");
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

  await admin.query(`
    CREATE TABLE discovery_writer_fence (chain_id integer NOT NULL, role text NOT NULL, epoch bigint NOT NULL, owner_pid integer NOT NULL, PRIMARY KEY (chain_id, role));
    INSERT INTO discovery_writer_fence VALUES (4663, 'discovery-4663', 7, 1);
    CREATE TABLE "DiscoveryIndexerState" (id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL, "lastBlock" bigint NOT NULL, "safeBlock" bigint NOT NULL, "startBlock" bigint NOT NULL);
    INSERT INTO "DiscoveryIndexerState" VALUES
      ('4663:uniswap-v2', 4663, 'uniswap-v2', 0, 0, 1),
      ('4663:uniswap-v4', 4663, 'uniswap-v4', 0, 0, 1),
      ('4663:uniswap-v3', 4663, 'uniswap-v3', 0, 0, 1);
    CREATE TABLE "DiscoveredMarket" (id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL, "poolId" text NOT NULL);
    CREATE TABLE "DiscoveredSwap" (id text PRIMARY KEY, "marketId" text NOT NULL, "blockNumber" bigint NOT NULL);
    CREATE TABLE "LiquiditySnapshot" (id text PRIMARY KEY, "marketId" text NOT NULL, "blockNumber" bigint NOT NULL, source text NOT NULL, "liquidityUsd" numeric);
  `);
  const absent = await readContractCoverage(admin);
  assert.equal(absent.coverage, "not_loaded");
  assert.equal(absent.contracts, null);
  const absentContract = await readDiscoveredContract(admin, A);
  assert.equal(absentContract.coverage, "not_loaded");
  assert.equal(absentContract.contract, null);

  await admin.query(readFileSync(new URL("../docs/discovery/discovery-contract-v1.sql", import.meta.url), "utf8"));
  await assert.rejects(() => guarded(false, async () => {
    await admin.query("BEGIN");
    await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 5`);
    await admin.query("COMMIT");
  }), (error: unknown) => error instanceof WriterLockLost);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "0");

  const metadata = new Map([
    [A, { code: "0x60806040", decimals: `0x${(18).toString(16).padStart(64, "0")}`, symbol: abiString("ABC"), name: abiString("Example") }],
    [B, { code: "0x60806040", decimals: "0x", symbol: "0x", name: "0x" }],
  ]);
  await admin.query("BEGIN");
  await applyAndSave(admin, 7n, [empty(1), deployment(2), missingTraces(3), empty(4), empty(5)], metadata);
  await admin.query(`INSERT INTO "DiscoveredMarket" VALUES ($1,4663,'uniswap-v2',$2), ($3,4663,'uniswap-v4',$4), ($5,4663,'uniswap-v3',$6)`, [V2_ID, PAIR, V4_ID, V4, V3_ID, V3]);
  await admin.query(`INSERT INTO "DiscoveredSwap" VALUES ('swap-v2',$1,2), ('swap-v4',$2,2)`, [V2_ID, V4_ID]);
  await admin.query(`INSERT INTO "LiquiditySnapshot" VALUES ('snap-v2',$1,2,'v2-sync:1',NULL)`, [V2_ID]);
  await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 5, "safeBlock" = 5 WHERE "venueId" IN ('uniswap-v2','uniswap-v4')`);
  await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 2, "safeBlock" = 2 WHERE "venueId" = 'uniswap-v3'`);
  await admin.query("COMMIT");

  const coverage = await readContractCoverage(admin);
  assert.equal(coverage.coverage, "incomplete");
  assert.equal(coverage.contracts, 2);
  assert.equal(coverage.exhaustiveBlock, "2");
  assert.equal(coverage.receiptBlock, "5");
  assert.equal(coverage.processedBlock, "5");
  assert.equal(await readLastSwapBlock(admin), "2");
  const stored = await readDiscoveredContract(admin, A);
  assert.equal(stored.coverage, "loaded");
  assert.equal(stored.contract?.classification, "erc20_like");
  assert.equal(stored.contract?.provenance, "top_level_receipt");
  assert.equal(stored.contract?.verificationState, "unverified");
  assert.equal(stored.contract?.tradable, false);
  const traced = await readDiscoveredContract(admin, B);
  assert.equal(traced.contract?.provenance, "trace_create2");
  assert.equal(traced.contract?.classification, "non_token");
  assert.equal((await readDiscoveredContract(admin, C)).contract, null);
  const market = await readIndexedMarket(admin, V2_ID);
  assert.equal(market.coverage, "loaded");
  assert.equal(market.liquidityEvidence, "historical");
  assert.equal(market.liveLiquidityVerified, false);
  assert.equal(market.snapshot?.liquidityUsd ?? null, null);
  assert.equal(market.snapshot?.source, "v2-sync:1");
  const v4 = await readIndexedMarket(admin, V4_ID);
  assert.equal(v4.market?.venueId, "uniswap-v4");
  const v3 = await readIndexedMarket(admin, V3_ID);
  assert.equal(v3.market?.venueId, "uniswap-v3");
  assert.equal(discoveryFreshnessLabels().v3LivePoller, false);
  assert.equal(discoveryFreshnessLabels().tradingEnabled, false);

  await admin.query("BEGIN");
  try {
    await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 999 WHERE id = '4663:uniswap-v2'`);
    throw new Error("required write failed");
  } catch (error) {
    await admin.query("ROLLBACK");
    if (!(error instanceof Error) || error.message !== "required write failed") throw error;
  }
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "5");

  await admin.query(`UPDATE discovery_writer_fence SET epoch = 8 WHERE chain_id = 4663`);
  await admin.query("BEGIN");
  await assert.rejects(() => applyAndSave(admin, 7n, [empty(6)]), (error: unknown) => error instanceof WriterFenceStale);
  await admin.query("ROLLBACK");
  await admin.query(`UPDATE discovery_writer_fence SET epoch = 7 WHERE chain_id = 4663`);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "5");
  assert.equal((await readContractCoverage(admin)).processedBlock, "5");

  const child = spawnSync("pnpm", ["exec", "tsx", "scripts/validate-discovery-read-path-pg-read.ts"], {
    encoding: "utf8",
    env: { ...process.env, DISCOVERY_CONTRACT_TEST_URL: url },
  });
  if (child.status !== 0) throw new Error(child.stderr || child.stdout);
  assert.match(child.stdout, /5 2 incomplete 2 loaded erc20_like/);

  await admin.query("BEGIN");
  const reorg = await rewindAndSave(admin, 7n, { number: 1n, hash: H(1) }, []);
  await admin.query(`UPDATE "DiscoveryIndexerState" SET "lastBlock" = 1, "safeBlock" = 1 WHERE "venueId" IN ('uniswap-v2','uniswap-v4')`);
  await admin.query(`DELETE FROM "DiscoveredSwap" WHERE "blockNumber" > 1`);
  await admin.query("COMMIT");
  assert.equal(reorg.contracts.find((row) => row.normalizedAddress === A)?.canonicalStatus, "reorged");
  assert.equal(reorg.cursor.exhaustiveBlock, 1n);
  assert.equal((await readDiscoveredContract(admin, A)).contract, null);
  assert.equal(await readLastSwapBlock(admin), null);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "1");

  const restarted = spawnSync("pnpm", ["exec", "tsx", "scripts/validate-discovery-read-path-pg-read.ts"], {
    encoding: "utf8",
    env: { ...process.env, DISCOVERY_CONTRACT_TEST_URL: url },
  });
  if (restarted.status !== 0) throw new Error(restarted.stderr || restarted.stdout);
  assert.match(restarted.stdout, /1 null exhaustive 1 loaded none/);

  await admin.end();
  console.log("validate-discovery-read-path-pg: ok (disposable PostgreSQL 16, dexomo_canonical_test)");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  spawnSync("pg_ctl", ["-D", dir, "stop", "-m", "immediate"]);
  rmSync(dir, { recursive: true, force: true });
});
