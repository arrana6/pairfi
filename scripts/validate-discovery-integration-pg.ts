/**
 * Disposable PostgreSQL 16 proof for the contract catalog.
 * Refuses port 5432 and every database except dexomo_canonical_test.
 * The cluster is created under /tmp and removed at the end.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { applyAndSave, loadContractState, rewindAndSave } from "../lib/discovery/contract-pg";
import { WriterFenceStale } from "../lib/discovery/writer-fence";
import type { ContractBlockObservation } from "../lib/discovery/contract-creation";

const port: number = 55434;
const database = "dexomo_canonical_test";
const dir = mkdtempSync(join(tmpdir(), "dexomo-pg16-i5e-"));
const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const C = "0x3333333333333333333333333333333333333333";

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function block(number: number, traces: ContractBlockObservation["traces"], address: string | null, status: "success" | "reverted" = "success"): ContractBlockObservation {
  return {
    chainId: 4663,
    number: BigInt(number),
    hash: H(number),
    parentHash: H(number - 1),
    receipts: [{
      txHash: H(100 + number),
      txIndex: 0,
      status,
      to: address && status === "success" ? null : "0x5555555555555555555555555555555555555555",
      contractAddress: status === "success" ? address : address,
    }],
    traces,
  };
}

async function reset(admin: Client) {
  await admin.query(`DELETE FROM "DiscoveredContract"`);
  await admin.query(`DELETE FROM "ContractDiscoveryHeader"`);
  await admin.query(`DELETE FROM "ContractDiscoveryCursor"`);
}

async function main() {
  if (port === 5432) throw new Error("refusing port 5432");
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
  await admin.query(readFileSync(new URL("../docs/discovery/discovery-contract-v1.sql", import.meta.url), "utf8"));
  await admin.query(`
    CREATE TABLE discovery_writer_fence (chain_id integer NOT NULL, role text NOT NULL, epoch bigint NOT NULL, owner_pid integer NOT NULL, PRIMARY KEY (chain_id, role));
    INSERT INTO discovery_writer_fence VALUES (4663, 'discovery-4663', 7, 1);
    CREATE TABLE "DiscoveryIndexerState" (id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL, "lastBlock" bigint NOT NULL, "safeBlock" bigint NOT NULL, "startBlock" bigint NOT NULL);
    INSERT INTO "DiscoveryIndexerState" VALUES ('4663:uniswap-v2', 4663, 'uniswap-v2', 9, 9, 1);
  `);

  await assert.rejects(
    () => admin.query(`INSERT INTO "DiscoveredContract"
      ("chainId","normalizedAddress","creationTxHash","creationBlock","creationBlockHash","creationTxIndex","detectionSource","classification","metadataStatus","verificationState","canonicalStatus")
      VALUES (4663,$1,$2,1,$3,0,'top_level_receipt','unknown','not_read','unverified','canonical'),
      (4663,$1,$2,1,$3,0,'top_level_receipt','unknown','not_read','unverified','canonical')`, [A, H(100), H(1)]),
    (error: { code?: string }) => error.code === "23505",
  );

  await admin.query("BEGIN");
  await applyAndSave(admin, 7n, [{
    chainId: 4663,
    number: 1n,
    hash: H(1),
    parentHash: H(0),
    receipts: [
      { txHash: H(101), txIndex: 0, status: "success", to: null, contractAddress: A },
      { txHash: H(101), txIndex: 0, status: "success", to: null, contractAddress: B },
    ],
    traces: [{ txHash: H(101), kind: "create2", success: true, address: C }],
  }]);
  await admin.query("COMMIT");
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "DiscoveredContract" WHERE "creationTxHash" = $1`, [H(101)])).rows[0].count), 3);
  await admin.query("BEGIN");
  await applyAndSave(admin, 7n, [{
    chainId: 4663, number: 1n, hash: H(1), parentHash: H(0),
    receipts: [{ txHash: H(101), txIndex: 0, status: "success", to: null, contractAddress: A }],
    traces: [],
  }]);
  await admin.query("COMMIT");
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "DiscoveredContract"`)).rows[0].count), 3);

  await reset(admin);
  await admin.query("BEGIN");
  await applyAndSave(admin, 7n, [block(1, [], A, "reverted")]);
  await admin.query("COMMIT");
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "DiscoveredContract"`)).rows[0].count), 0);

  await reset(admin);
  await admin.query("BEGIN");
  const receiptOnly = await applyAndSave(admin, 7n, [block(1, null, A)]);
  await admin.query("COMMIT");
  assert.equal(receiptOnly.cursor.completeness, "top_level_only");
  assert.equal(receiptOnly.cursor.exhaustiveBlock, null);

  await reset(admin);
  await admin.query("BEGIN");
  const traced = await applyAndSave(admin, 7n, [block(1, [], A)]);
  await admin.query("COMMIT");
  assert.equal(traced.cursor.completeness, "exhaustive");
  assert.equal(traced.cursor.exhaustiveBlock, 1n);

  await admin.query("BEGIN");
  const gap = await applyAndSave(admin, 7n, [block(2, null, B)]);
  await admin.query("COMMIT");
  assert.equal(gap.cursor.exhaustiveBlock, 1n);
  assert.equal(gap.cursor.completeness, "incomplete");
  assert.equal(gap.cursor.lastReceiptBlock, 2n);

  await reset(admin);
  const before = await loadContractState(admin);
  await admin.query("BEGIN");
  try {
    await applyAndSave(admin, 7n, [block(1, [], A)]);
    throw new Error("catalog write failed");
  } catch (error) {
    await admin.query("ROLLBACK");
    if (!(error instanceof Error) || error.message !== "catalog write failed") throw error;
  }
  const after = await loadContractState(admin);
  assert.equal(after.cursor.tipBlock, before.cursor.tipBlock);
  assert.equal(after.contracts.length, 0);

  await admin.query(`UPDATE discovery_writer_fence SET epoch = 8 WHERE chain_id = 4663`);
  await admin.query("BEGIN");
  await assert.rejects(() => applyAndSave(admin, 7n, [block(1, [], A)]), (error: unknown) => error instanceof WriterFenceStale);
  await admin.query("ROLLBACK");
  await admin.query(`UPDATE discovery_writer_fence SET epoch = 7 WHERE chain_id = 4663`);
  assert.equal(Number((await admin.query(`SELECT count(*) FROM "DiscoveredContract"`)).rows[0].count), 0);

  await admin.query("BEGIN");
  await applyAndSave(admin, 7n, [block(1, [], A), block(2, [], B), block(3, [], C)]);
  await admin.query("COMMIT");
  await admin.query("BEGIN");
  const reorg = await rewindAndSave(admin, 7n, { number: 2n, hash: H(2) }, [block(3, [], A.replace("1", "4"))]);
  await admin.query("COMMIT");
  assert.equal(reorg.contracts.find((row) => row.normalizedAddress === C)?.canonicalStatus, "reorged");
  assert.equal(reorg.cursor.tipHash, H(3));

  await reset(admin);
  const deep = Array.from({ length: 66 }, (_, index) => block(index + 1, [], null));
  await admin.query("BEGIN");
  await applyAndSave(admin, 7n, deep);
  await admin.query("COMMIT");
  await admin.query("BEGIN");
  await assert.rejects(() => rewindAndSave(admin, 7n, { number: 1n, hash: H(1) }, []), /shallow canonical bound/);
  await admin.query("ROLLBACK");
  assert.equal((await loadContractState(admin)).cursor.tipBlock, 66n);

  const child = spawnSync("pnpm", ["exec", "tsx", "scripts/validate-discovery-integration-pg-read.ts"], {
    encoding: "utf8",
    env: { ...process.env, DISCOVERY_CONTRACT_TEST_URL: url },
  });
  if (child.status !== 0) throw new Error(child.stderr || child.stdout);
  assert.match(child.stdout, new RegExp(`${H(66)} exhaustive`));
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE "venueId" = 'uniswap-v2'`)).rows[0].lastBlock, "9");
  assert.equal((await loadContractState(admin)).cursor.tipBlock, 66n);

  await admin.end();
  console.log("validate-discovery-integration-pg: ok (disposable PostgreSQL 16, dexomo_canonical_test)");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  spawnSync("pg_ctl", ["-D", dir, "stop", "-m", "immediate"]);
  rmSync(dir, { recursive: true, force: true });
});
