import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import pg from "pg";
import { readFileSync } from "node:fs";
import { resolveInvestigationStore } from "../lib/intelligence/evidence/database";
import { createMonitoringRule, evaluateStoredRule, startInvestigation } from "../lib/intelligence/evidence/service";
import type { ActivitySnapshot, IndexedSwap, MarketKey } from "../lib/intelligence/evidence/types";

const port = 54329;
const dataDir = resolve(".local/pairfi-evidence-pg");
const adminUrl = `postgresql://pairfi_evidence@127.0.0.1:${port}/postgres`;
const databaseUrl = `postgresql://pairfi_evidence@127.0.0.1:${port}/pairfi_evidence_dev`;

function pgBin(name: string): string {
  return execFileSync("which", [name], { encoding: "utf8" }).trim();
}

/**
 * A second initdb cluster cannot bind 54329 while the isolated evidence server is already
 * listening. Reuse that server only when it is the local pairfi_evidence_dev database.
 * A refused or wrong database does not fall through to another host.
 */
async function existingIsolatedDatabase(): Promise<boolean> {
  const db = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 1_500 });
  try {
    await db.connect();
    const ident = await db.query<{ db: string; port: number }>(
      `SELECT current_database() AS db, inet_server_port() AS port`,
    );
    const row = ident.rows[0];
    return row?.db === "pairfi_evidence_dev" && Number(row.port) === port;
  } catch {
    return false;
  } finally {
    await db.end().catch(() => undefined);
  }
}

function ensureCluster() {
  const initdb = pgBin("initdb");
  const pgCtl = pgBin("pg_ctl");
  if (!existsSync(dataDir)) {
    execFileSync(initdb, ["-D", dataDir, "--username=pairfi_evidence", "--auth=trust", "--no-instructions"], { stdio: "inherit" });
  }
  try {
    execFileSync(pgCtl, ["-D", dataDir, "status"], { stdio: "ignore" });
  } catch {
    execFileSync(pgCtl, ["-D", dataDir, "-o", `-p ${port} -h 127.0.0.1`, "-l", `${dataDir}/server.log`, "start"], { stdio: "inherit" });
  }
}

async function ensureDatabase() {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  const existing = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", ["pairfi_evidence_dev"]);
  if (existing.rowCount === 0) await admin.query("CREATE DATABASE pairfi_evidence_dev");
  await admin.end();
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  const tables = await db.query("SELECT to_regclass('public.\"MarketInvestigation\"') AS name");
  if (!tables.rows[0]?.name) {
    const sql = readFileSync(new URL("../prisma/migrations/20261123130000_market_investigations/migration.sql", import.meta.url), "utf8");
    await db.query(sql);
  }
  await db.end();
}

const market: MarketKey = { chainId: 4663, venueId: "uniswap-v2", poolId: `0x${"a".repeat(40)}` };

async function main() {

if (await existingIsolatedDatabase()) {
  console.log("reusing existing isolated pairfi_evidence_dev on 127.0.0.1:54329; not starting a second cluster");
} else {
  ensureCluster();
}
await ensureDatabase();
process.env.INTELLIGENCE_DATABASE_URL = databaseUrl;
const store = await resolveInvestigationStore(process.env);
assert.equal(store.kind, "sql");
const created = await startInvestigation({
  ownerId: "persistence-owner",
  market,
  nowMs: Date.now(),
  source: { async getBundle() { throw new Error("indexed history unavailable"); } },
  store,
});
assert.equal(created.httpStatus, 200);
assert.equal(created.report?.persistence, "sql");
assert.equal(created.report?.stages.some((stage) => stage.name === "save" && stage.status === "ok"), true);
const loaded = await store.get("persistence-owner", created.report!.id);
assert.equal(loaded?.report.id, created.report?.id);
assert.equal(await store.get("other-owner", created.report!.id), null);

const savedAt = Date.now();
const windowStart = savedAt - 60 * 60_000;
const previousStart = windowStart - 60 * 60_000;
const blockHash = `0x${"b".repeat(64)}`;
const swap = (idx: number, timestampMs: number, amountQuoteRaw: string): IndexedSwap => ({
  proof: { chainId: 4663, venueId: "uniswap-v2", poolId: market.poolId, blockNumber: 900, blockHash, transactionHash: `0x${idx.toString(16).padStart(64, "0")}`, logIndex: idx },
  timestampMs,
  quoteToken: `0x${"c".repeat(40)}`,
  quoteDecimals: 6,
  amountQuoteRaw,
});
const snapshot: ActivitySnapshot = {
  market,
  checkpoint: { chainId: 4663, venueId: "uniswap-v2", lastIndexedBlock: 980, checkpointUpdatedAtMs: savedAt - 10_000, safeHeadBlock: 985, safeHeadObservedAtMs: savedAt - 10_000 },
  current: { startMs: windowStart, endMs: savedAt, coverage: "complete" },
  previous: { startMs: previousStart, endMs: windowStart, coverage: "complete" },
  hasHistoryGap: false,
  swaps: [swap(1, previousStart + 2000, "1000000"), swap(2, windowStart + 2000, "2000000"), swap(3, windowStart + 3000, "3000000")],
};
const completed = await startInvestigation({
  ownerId: "persistence-owner",
  market,
  nowMs: savedAt,
  idempotencyKey: "fixture-complete",
  source: { async getBundle() { return { snapshot, chart: null, liquidity: null, wallets: null, tokenRisk: null, metrics: null, sourceNotes: ["Fixture history used to test SQL. This is not a live market."], proofProgress: null }; } },
  store,
});
assert.equal(completed.httpStatus, 200);
assert.equal(completed.report?.status, "COMPLETED");
assert.equal(completed.report?.persistence, "sql");
assert.equal(completed.report?.stages.some((stage) => stage.name === "save" && stage.status === "ok"), true);
const repeated = await startInvestigation({
  ownerId: "persistence-owner",
  market,
  nowMs: savedAt + 1_000,
  idempotencyKey: "fixture-complete",
  source: { async getBundle() { throw new Error("must not run again"); } },
  store,
});
assert.equal(repeated.report?.id, completed.report?.id);
const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const evidence = await db.query(`SELECT count(*)::text AS count FROM "MarketInvestigationEvidence" WHERE "investigationId" = $1`, [completed.report!.id]);
assert.ok(Number(evidence.rows[0]?.count) > 0);
await db.end();
const rule = await createMonitoringRule({ ownerId: "persistence-owner", market, kind: "indexer-not-healthy", nowMs: savedAt, store });
assert.equal(rule.httpStatus, 200);
const evaluation = await evaluateStoredRule("persistence-owner", rule.rule!.id, completed.report!.id, store);
assert.equal(evaluation?.triggered, false);
assert.equal(await store.getRule("other-owner", rule.rule!.id), null);
console.log("validate:evidence-persistence passed");
console.log("database pairfi_evidence_dev on 127.0.0.1:54329");
console.log("saved one failed fixture and one completed fixture report with evidence rows and a monitoring rule; no live indexed market was analyzed");
}

void main();
