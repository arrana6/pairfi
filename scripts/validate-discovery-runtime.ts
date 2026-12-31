/**
 * Synthetic Discovery runtime. Injected provider, disposable PostgreSQL 16.
 * Does not start the production indexer and does not open a live RPC client.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import type { Address, Hex } from "viem";
import { classifyIndexingFreshness, freshnessFromCheckpoints } from "../lib/discovery/chain-freshness";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { CONTRACT_SCAN_BUDGET_MS, CONTRACT_SCAN_MAX_BLOCKS } from "../lib/discovery/contract-runtime";
import { caChainLookupEnabled } from "../lib/discovery/ca-chain-lookup";
import { DiscoveryEngine, MemoryDiscoveryStore } from "../lib/discovery/engine";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { executeIndexerWindow, commitIndexerWindow, rewindIndexerWindow } from "../lib/discovery/indexer-window";
import { METADATA_STATUS } from "../lib/discovery/constants";
import { discoveryFreshnessLabels, readContractCoverage, readDiscoveredContract, readIndexedMarket, readLastSwapBlock } from "../lib/discovery/read-api";
import { assertDiscoveryWriterMayStart } from "../lib/discovery/writer-startup";
import { bindWriterFence, writerFenceFromClaim, WRITER_FENCING_MIGRATION_APPLIED, WriterFenceStale } from "../lib/discovery/writer-fence";
import { WriterLockLost } from "../lib/discovery/writer-lock";
import { DISCOVERY_CACHE_CONTROL, DISCOVERY_RESPONSE_LIMIT, boundedDiscoveryLimit, discoveryAuth, planDiscoveryRead } from "./discovery-api/http";

const port: number = 55436;
const database = "dexomo_canonical_test";
const dir = mkdtempSync(join(tmpdir(), "dexomo-pg16-i5g-"));
const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const C = "0x3333333333333333333333333333333333333333";
const PAIR = addr(0xa1);
const TOKEN0 = addr(0x10);
const TOKEN1 = addr(0x20);
const SENDER = addr(0x99);
const ZERO = addr(0);
const when = new Date("2026-06-01T00:00:00.000Z");

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  return `0x${(32).toString(16).padStart(64, "0")}${value.length.toString(16).padStart(64, "0")}${hex}`;
}

function headers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    number: BigInt(index + 1),
    hash: H(index + 1),
    parentHash: H(index),
  }));
}

function engine() {
  const store = new MemoryDiscoveryStore();
  const discovered = new DiscoveryEngine(store, async () => ({
    name: "Token",
    symbol: "TKN",
    decimals: 18,
    totalSupply: null,
    status: METADATA_STATUS.RESOLVED,
    error: null,
  }));
  return { discovered, store };
}

async function main() {
  if (port === 5432) throw new Error("refusing port 5432");
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(caChainLookupEnabled({}), false);
  assert.throws(() => assertDiscoveryWriterMayStart(), /WRITER_FENCING_MIGRATION_APPLIED is false/);
  const indexer = readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
  assert.equal(indexer.includes("executeIndexerWindow"), true);
  assert.equal(indexer.includes("skipContractScanWhileDisabled"), true);
  assert.equal(indexer.includes("eth_getBlockReceipts"), false);
  assert.equal(indexer.includes("trace_block"), false);
  const server = readFileSync(new URL("./discovery-api/server.ts", import.meta.url), "utf8");
  const handler = readFileSync(new URL("./discovery-api/handler.ts", import.meta.url), "utf8");
  assert.equal(server.includes("createDiscoveryHandler"), true);
  assert.equal(server.includes("server.listen"), true);
  assert.equal(server.includes("?sp.get('interval')!:'5m'"), false);
  assert.equal(handler.includes("query.status"), true);
  assert.equal(handler.includes("query.contract"), true);
  assert.equal(handler.includes("query.marketEvidence"), true);
  assert.equal(handler.includes("parseCandlesQuery"), true);

  let disabledCalls = 0;
  const disabled = await executeIndexerWindow({
    chainId: 4663,
    venueId: "uniswap-v2",
    from: 1n,
    to: 1n,
    startBlock: 1n,
    headers: headers(1),
    logCount: 0,
    scanEnabled: false,
    provider: {
      async receipts() { disabledCalls += 1; throw new Error("receipts"); },
      async traces() { disabledCalls += 1; throw new Error("traces"); },
    },
  });
  assert.equal(disabled.scan.status, "skipped");
  assert.deepEqual(disabled.scan.calls, []);
  assert.equal(disabledCalls, 0);
  assert.equal(disabled.checkpoint.lastBlock, 1n);

  const budget = await executeIndexerWindow({
    chainId: 4663,
    venueId: "uniswap-v2",
    from: 1n,
    to: BigInt(CONTRACT_SCAN_MAX_BLOCKS + 1),
    startBlock: 1n,
    headers: headers(CONTRACT_SCAN_MAX_BLOCKS + 1),
    logCount: 0,
    scanEnabled: true,
    provider: {
      async receipts() { return []; },
      async traces() { return []; },
    },
  });
  assert.equal(budget.scan.status, "incomplete");
  assert.equal(budget.scan.reason, "block-budget");
  assert.equal(budget.scan.blocks.length, CONTRACT_SCAN_MAX_BLOCKS);
  assert.equal(budget.scan.calls.filter((call) => call.startsWith("receipts:")).length, CONTRACT_SCAN_MAX_BLOCKS);

  const { discovered, store } = engine();
  await discovered.ingestV2PairCreated(4663, { token0: TOKEN0, token1: TOKEN1, pair: PAIR }, { timestamp: when, txHash: H(200), logIndex: 0, blockNumber: 2n });
  discovered.ingestV2Swap(4663, PAIR, { sender: SENDER, to: SENDER, amount0In: 1n, amount1In: 0n, amount0Out: 0n, amount1Out: 1n }, { timestamp: when, txHash: H(201), logIndex: 1, blockNumber: 2n });
  discovered.ingestV2Sync(4663, PAIR, { reserve0: 10n, reserve1: 10n }, { timestamp: when, logIndex: 2, blockNumber: 2n });
  await discovered.ingestV4Initialize(4663, { poolId: H(70), currency0: TOKEN0, currency1: TOKEN1, fee: 3000, tickSpacing: 60, hooks: ZERO, sqrtPriceX96: 1n << 96n, tick: 0 }, { timestamp: when, txHash: H(230), logIndex: 0, blockNumber: 2n });
  discovered.ingestV4Swap(4663, { poolId: H(70), sender: SENDER, amount0: 1n, amount1: -1n, sqrtPriceX96: 1n << 96n, liquidity: 1n, tick: 0, fee: 3000 }, { timestamp: when, txHash: H(231), logIndex: 1, blockNumber: 2n });
  assert.equal([...store.markets.values()].some((row) => row.venueId === "uniswap-v2"), true);
  assert.equal([...store.markets.values()].some((row) => row.venueId === "uniswap-v4"), true);

  let clock = 0;
  const receiptAttempts = new Map<string, number>();
  const windowHeaders = headers(6);
  const provider = {
    async receipts(number: bigint) {
      const key = number.toString();
      const seen = receiptAttempts.get(key) ?? 0;
      receiptAttempts.set(key, seen + 1);
      if (number === 4n && seen === 0) throw new Error("receipt down");
      if (number === 5n) throw new Error("receipt down");
      if (number === 2n) {
        return [
          { txHash: H(120), txIndex: 0, status: "success" as const, to: null, contractAddress: A },
          { txHash: H(121), txIndex: 1, status: "success" as const, to: SENDER, contractAddress: null },
          { txHash: H(122), txIndex: 2, status: "reverted" as const, to: null, contractAddress: C },
        ];
      }
      return [];
    },
    async traces(number: bigint) {
      if (number === 3n) {
        clock += CONTRACT_SCAN_BUDGET_MS + 50;
        throw new Error("trace timeout");
      }
      if (number === 2n) return [{ txHash: H(121), kind: "create2" as const, success: true, address: B }];
      return [];
    },
    async metadata(address: string) {
      if (address === A) return { code: "0x60806040", decimals: `0x${(18).toString(16).padStart(64, "0")}`, symbol: abiString("ABC"), name: abiString("Example") };
      return { code: "0x60806040", decimals: "0x", symbol: "0x", name: "0x" };
    },
  };
  const v2 = await executeIndexerWindow({
    chainId: 4663, venueId: "uniswap-v2", from: 1n, to: 6n, startBlock: 1n,
    headers: windowHeaders, logCount: 3, scanEnabled: true, provider, now: () => clock,
  });
  const v4 = await executeIndexerWindow({
    chainId: 4663, venueId: "uniswap-v4", from: 1n, to: 6n, startBlock: 1n,
    headers: windowHeaders, logCount: 2, scanEnabled: false, provider,
  });
  assert.equal(v4.scan.calls.length, 0);
  assert.equal(v2.scan.status, "incomplete");
  assert.equal(v2.scan.reason, "receipts-unavailable");
  assert.equal(v2.scan.scannedThrough, 4n);
  assert.equal(v2.scan.calls.filter((call) => call.startsWith("receipts:4:")).length, 2);
  assert.equal(v2.scan.calls.filter((call) => call.startsWith("traces:3:")).length, 2);
  assert.equal(v2.scan.calls.some((call) => call.startsWith("receipts:6:")), false);
  assert.equal(v2.checkpoint.lastBlock, 6n);
  assert.equal(v4.checkpoint.lastBlock, 6n);

  const token = "b".repeat(32);
  assert.equal(discoveryAuth(`Bearer ${token}`, token), true);
  assert.equal(discoveryAuth("Bearer nope", token), false);
  assert.equal(DISCOVERY_CACHE_CONTROL, "no-store");
  assert.equal(boundedDiscoveryLimit(1000), DISCOVERY_RESPONSE_LIMIT);
  assert.equal(planDiscoveryRead("/markets/46630/uniswap-v2/0x11").op, "wrong_chain");
  assert.equal(planDiscoveryRead(`/contracts/${A}`).op, "contract");
  assert.equal(planDiscoveryRead(`/markets/4663/uniswap-v2/${PAIR}/evidence`).op, "market-evidence");
  const unpublished = freshnessFromCheckpoints([{ venueId: "uniswap-v2", lastBlock: 6n, safeBlock: 6n, updatedAt: when }]);
  assert.equal(unpublished.classification, "unverified");
  assert.equal(unpublished.observedHead, null);
  const missingHead = classifyIndexingFreshness({
    checkpoints: [{ venueId: "uniswap-v2", lastBlock: 6n, safeBlock: 6n, updatedAt: when }],
    headPublicationEnabled: true,
    observedHead: null,
    safeHead: null,
  });
  assert.equal(missingHead.reason, "head-missing");
  const staleHead = classifyIndexingFreshness({
    checkpoints: [{ venueId: "uniswap-v2", lastBlock: 6n, safeBlock: 6n, updatedAt: when }],
    headPublicationEnabled: true,
    observedHead: 9n,
    safeHead: 8n,
    observedAt: "2020-01-01T00:00:00.000Z",
    nowMs: Date.parse("2026-06-01T00:00:00.000Z"),
  });
  assert.equal(staleHead.reason, "head-stale");
  assert.equal(discoveryFreshnessLabels().head, "unverified");
  assert.equal(discoveryFreshnessLabels().v3LivePoller, false);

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
      ('4663:uniswap-v4', 4663, 'uniswap-v4', 0, 0, 1);
    CREATE TABLE "DiscoveredMarket" (id text PRIMARY KEY, "chainId" integer NOT NULL, "venueId" text NOT NULL, "poolId" text NOT NULL);
    CREATE TABLE "DiscoveredSwap" (id text PRIMARY KEY, "marketId" text NOT NULL, "blockNumber" bigint NOT NULL);
    CREATE TABLE "LiquiditySnapshot" (id text PRIMARY KEY, "marketId" text NOT NULL, "blockNumber" bigint NOT NULL, source text NOT NULL, "liquidityUsd" numeric);
  `);
  const absent = await readContractCoverage(admin);
  assert.equal(absent.coverage, "not_loaded");
  assert.equal(absent.contracts, null);
  await admin.query(readFileSync(new URL("../docs/discovery/discovery-canonical-block-v1.sql", import.meta.url), "utf8"));
  await admin.query(readFileSync(new URL("../docs/discovery/discovery-contract-v1.sql", import.meta.url), "utf8"));

  const markets = [...store.markets.values()].map((row) => ({ id: row.id, venueId: row.venueId, poolId: row.poolId }));
  const swaps = [...store.swaps.values()].map((row) => ({ id: row.id, marketId: row.marketId, blockNumber: row.blockNumber }));
  const snapshots = store.snapshots.map((row, index) => ({
    id: row.id ?? `snap-${index}`,
    marketId: row.marketId,
    blockNumber: row.blockNumber,
    source: row.source,
    liquidityUsd: row.liquidityUsd,
  }));
  const commitInput = {
    epoch: 7n,
    checkpoints: [v2.checkpoint, v4.checkpoint],
    headers: windowHeaders,
    scan: v2.scan,
    markets,
    swaps,
    snapshots,
  };
  await assert.rejects(() => commitIndexerWindow(admin, { ...commitInput, lockHeld: false }), (error: unknown) => error instanceof WriterLockLost);
  assert.equal(await readLastSwapBlock(admin), null);
  await assert.rejects(() => commitIndexerWindow(admin, { ...commitInput, lockHeld: true }), (error: unknown) => error instanceof WriterLockLost);
  assert.equal(await readLastSwapBlock(admin), null);
  const locked = await admin.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(4663, 910001) AS locked");
  assert.equal(locked.rows[0]?.locked, true);

  await bindWriterFence(writerFenceFromClaim(4663, 7, 7n), async () => {
    await commitIndexerWindow(admin, { ...commitInput, lockHeld: true });
  });
  await commitIndexerWindow(admin, { ...commitInput, lockHeld: true });
  const coverage = await readContractCoverage(admin);
  assert.equal(coverage.coverage, "incomplete");
  assert.equal(coverage.contracts, 2);
  assert.equal(coverage.exhaustiveBlock, "2");
  assert.equal(coverage.receiptBlock, "4");
  assert.equal(coverage.processedBlock, "4");
  assert.equal(await readLastSwapBlock(admin), "2");
  const contract = await readDiscoveredContract(admin, A);
  assert.equal(contract.contract?.classification, "erc20_like");
  assert.equal(contract.contract?.provenance, "top_level_receipt");
  assert.equal(contract.contract?.tradable, false);
  assert.equal((await readDiscoveredContract(admin, B)).contract?.provenance, "trace_create2");
  assert.equal((await readDiscoveredContract(admin, C)).contract, null);
  const bare = await readIndexedMarket(admin, `4663:uniswap-v2:${A}`);
  assert.equal(bare.market, null);
  const v2Market = markets.find((row) => row.venueId === "uniswap-v2");
  const storedMarket = await readIndexedMarket(admin, v2Market!.id);
  assert.equal(storedMarket.liquidityEvidence, "historical");
  assert.equal(storedMarket.liveLiquidityVerified, false);
  assert.equal(storedMarket.snapshot?.liquidityUsd ?? null, null);
  const canonicalTip = await admin.query(`SELECT "number"::text, hash FROM "CanonicalBlock" WHERE "projector" = 'discovery:4663:uniswap-v2' ORDER BY "number" DESC LIMIT 1`);
  assert.equal(canonicalTip.rows[0].number, "6");
  assert.equal(canonicalTip.rows[0].hash, H(6));
  const cursor = await admin.query(`SELECT "tipHash" FROM "ContractDiscoveryCursor" WHERE "chainId" = 4663`);
  assert.equal(cursor.rows[0].tipHash, H(4));

  await assert.rejects(
    () => commitIndexerWindow(admin, { ...commitInput, lockHeld: true, failBeforeCommit: true }),
    /required write failed/,
  );
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "6");
  assert.equal((await readContractCoverage(admin)).processedBlock, "4");

  await admin.query(`UPDATE discovery_writer_fence SET epoch = 8 WHERE chain_id = 4663`);
  await assert.rejects(() => commitIndexerWindow(admin, { ...commitInput, lockHeld: true }), (error: unknown) => error instanceof WriterFenceStale);
  await admin.query(`UPDATE discovery_writer_fence SET epoch = 7 WHERE chain_id = 4663`);
  assert.equal((await readContractCoverage(admin)).contracts, 2);

  const child = spawnSync("pnpm", ["exec", "tsx", "scripts/validate-discovery-runtime-pg-read.ts"], {
    encoding: "utf8",
    env: { ...process.env, DISCOVERY_CONTRACT_TEST_URL: url },
  });
  if (child.status !== 0) throw new Error(child.stderr || child.stdout);
  assert.match(child.stdout, /6 2 incomplete 2 4 6 erc20_like/);

  await rewindIndexerWindow(admin, { lockHeld: true, epoch: 7n, ancestor: { number: 1n, hash: H(1) } });
  assert.equal((await readDiscoveredContract(admin, A)).contract, null);
  assert.equal((await admin.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`)).rows[0].lastBlock, "1");
  assert.equal((await admin.query(`SELECT max("number")::text AS tip FROM "CanonicalBlock" WHERE "chainId" = 4663`)).rows[0].tip, "1");
  assert.equal((await readContractCoverage(admin)).processedBlock, "1");
  assert.equal((await readContractCoverage(admin)).exhaustiveBlock, "1");
  const restarted = spawnSync("pnpm", ["exec", "tsx", "scripts/validate-discovery-runtime-pg-read.ts"], {
    encoding: "utf8",
    env: { ...process.env, DISCOVERY_CONTRACT_TEST_URL: url },
  });
  if (restarted.status !== 0) throw new Error(restarted.stderr || restarted.stdout);
  assert.match(restarted.stdout, /1 null exhaustive 1 1 1 none/);

  await admin.end();
  console.log("validate-discovery-runtime: ok (injected window, disposable PostgreSQL 16)");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  spawnSync("pg_ctl", ["-D", dir, "stop", "-m", "immediate"]);
  rmSync(dir, { recursive: true, force: true });
});
