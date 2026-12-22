/**
 * Offline Discovery writer startup tests.
 * No PostgreSQL, no RPC, no writer process.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

import { discoveryDatabaseUrl } from "@/lib/discovery/db";
import { fillRecentSwapsIfEmpty } from "@/lib/discovery/on-demand";
import { commitLiveWindow } from "@/lib/discovery/live-storage";
import { persistCheckpoint } from "@/lib/discovery/persist";
import type { DiscoveryCheckpoint } from "@/lib/discovery/types";
import { decodeV2Swap, decodeV4Swap } from "@/lib/discovery/events";
import { assertLiveProductionActivation, assertWriterChainEnv, WriterConfigError } from "@/lib/discovery/writer-controls";
import { assertLockTestApproved } from "@/lib/discovery/writer-lock-pg16-plan";
import { MemoryWriterLockScope, WriterLockDenied, WriterLockLost } from "@/lib/discovery/writer-lock";
import {
  MemoryFenceTable,
  WRITER_FENCE_MIGRATION_SQL,
  WRITER_FENCING_MIGRATION_APPLIED,
  WriterFenceRequired,
  executeWriterFenceMigration,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
} from "@/lib/discovery/writer-fence";
import { ActivationRefused } from "@/lib/discovery/activation-readiness";
import {
  assertDiscoveryWriterMayStart,
  assertProductionWriterGatesForTests,
  bootDiscoveryWriter,
  confirmDiscoveryMetricCursor,
} from "@/lib/discovery/writer-startup";
import { startDiscoveryBackfill } from "@/indexer/discovery/backfill";
import { startDiscoveryIndexer } from "@/indexer/discovery/index";
import { startDiscoveryShard } from "@/indexer/discovery/shard";

const checkpoint: DiscoveryCheckpoint = {
  id: "4663:uniswap-v4",
  chainId: 4663,
  venueId: "uniswap-v4",
  lastBlock: 1n,
  safeBlock: 1n,
  startBlock: 1n,
};

function source(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

function refusesBeforeRpc(path: string) {
  const text = source(path);
  const start = text.indexOf("export async function startDiscovery");
  const mainAt = text.indexOf("async function main");
  const region = start >= 0 ? text.slice(start, mainAt > start ? mainAt : undefined) : text.slice(mainAt);
  const gate = region.indexOf("bootDiscoveryWriter");
  const client = region.search(/createDiscoveryClient\)\(|createDiscoveryClient\(/);
  assert.ok(gate >= 0, `${path} must boot through the fenced writer`);
  if (client !== -1) assert.ok(gate < client, `${path} constructs the RPC client only after the fenced boot`);
}

async function rejectedStartup(start: (hooks: {
  createClient: () => never;
  connect: () => Promise<never>;
}) => Promise<unknown>) {
  let rpc = 0;
  let database = 0;
  await assert.rejects(
    () => start({
      createClient: () => {
        rpc += 1;
        throw new Error("RPC client constructed");
      },
      connect: async () => {
        database += 1;
        throw new Error("database connection attempted");
      },
    }),
    /separate production activation approval/,
  );
  assert.equal(rpc, 0);
  assert.equal(database, 0);
}

async function main() {
  const chain = process.env.ROBINHOOD_CHAIN_ID;
  const discoveryUrl = process.env.DISCOVERY_DATABASE_URL;
  const databaseUrl = process.env.DATABASE_URL;
  delete process.env.ROBINHOOD_CHAIN_ID;
  delete process.env.DISCOVERY_DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
    assert.equal(assertLockTestApproved({}).ok, false);
    assert.throws(() => assertDiscoveryWriterMayStart(), WriterFenceRequired);
    assert.equal(assertWriterChainEnv({}), 4663);
    assert.throws(() => assertWriterChainEnv({ ROBINHOOD_CHAIN_ID: "46630" }), /4663/);
    assert.throws(() => assertWriterChainEnv({ ROBINHOOD_CHAIN_ID: "1" }), /4663/);

    const discovery = "postgresql://discovery:secret@127.0.0.1:5432/pairfi_discovery";
    assert.equal(discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: discovery }), discovery);
    assert.throws(
      () => discoveryDatabaseUrl({ DISCOVERY_DATABASE_URL: "postgresql://native:secret@127.0.0.1:5432/pairfi_native_46630" }),
      /pairfi_discovery/,
    );
    assert.throws(
      () => discoveryDatabaseUrl({
        VERCEL: "1",
        DISCOVERY_DATABASE_URL: discovery,
      }),
      /Hosted Preview/,
    );
    assert.equal(
      WRITER_FENCE_MIGRATION_SQL,
      readFileSync(new URL("../docs/discovery/discovery-writer-fence-v1.sql", import.meta.url), "utf8"),
    );
    const rollback = readFileSync(new URL("../docs/discovery/discovery-writer-fence-v1-rollback.sql", import.meta.url), "utf8");
    assert.match(rollback, /refusing rollback while advisory lock \(4663, 910001\) is held/);
    assert.match(rollback, /refusing rollback because the fence epoch has advanced/);
    await assert.rejects(
      () => executeWriterFenceMigration(async (sql) => {
        if (sql.includes("current_database")) return { rows: [{ name: "pairfi_discovery" }] };
        throw new Error("migration SQL must not run");
      }, "pairfi_discovery"),
      /pairfi_discovery/,
    );

    const startup = source("lib/discovery/writer-startup.ts");
    const confirmBody = startup.slice(
      startup.indexOf("export async function confirmDiscoveryMetricCursor"),
      startup.indexOf("export async function bootDiscoveryWriter"),
    );
    const flag = confirmBody.indexOf("assertDiscoveryWriterMayStart(applied)");
    const refuse = confirmBody.indexOf("refuseSubstitutedMetricCursorProbe(hooks)");
    const realProbe = confirmBody.indexOf("await defaultMetricCursorPreflight()");
    const refuseBody = startup.slice(
      startup.indexOf("function refuseSubstitutedMetricCursorProbe"),
      startup.indexOf("export async function confirmDiscoveryMetricCursor"),
    );
    assert.ok(flag >= 0 && flag < refuse && refuse < realProbe);
    assert.ok(refuseBody.indexOf("rejectCallerMetricCursor(hooks)") < refuseBody.indexOf("rejectCallerMetricCursorPreflight(hooks)"));
    const bootAt = startup.indexOf("export async function bootDiscoveryWriter");
    const boot = startup.slice(bootAt);
    assert.equal(boot.includes("assertProductionWriterGatesForTests"), false);
    const activation = boot.indexOf("assertLiveProductionActivation()");
    const confirm = boot.indexOf("await confirmDiscoveryMetricCursor(hooks)");
    assert.ok(activation >= 0 && activation < confirm);
    assert.equal(boot.includes("assertLiveProductionActivation(true"), false);
    const required = boot.indexOf("requireDiscoveryFence()");
    const connect = boot.indexOf("connect({ databaseUrl");
    const claim = boot.indexOf("claimFence()");
    assert.ok(confirm >= 0 && confirm < required && required < connect && connect < claim);
    assert.equal(boot.includes("preflight"), false);
    assert.equal(boot.includes("metricCursor"), false);
    let cursorProbes = 0;
    const substitutedProbe = async () => {
      cursorProbes += 1;
    };
    await assert.rejects(
      () => confirmDiscoveryMetricCursor({ metricCursor: true, preflight: substitutedProbe }, true),
      (error: unknown) => error instanceof ActivationRefused,
    );
    await assert.rejects(
      () => confirmDiscoveryMetricCursor({ preflight: substitutedProbe }, true),
      /cannot replace the read-only/,
    );
    await assert.rejects(
      () => bootDiscoveryWriter(async () => {
        throw new Error("writer ran");
      }, { preflight: substitutedProbe, metricCursor: true } as never),
      /separate production activation approval/,
    );
    assert.equal(cursorProbes, 0);

    for (const path of [
      "indexer/discovery/index.ts",
      "indexer/discovery/backfill.ts",
      "indexer/discovery/shard.ts",
      "indexer/discovery/replay.ts",
      "indexer/discovery/historical-metrics.ts",
      "scripts/reconcile-recent-discovery.ts",
    ]) refusesBeforeRpc(path);

    const onDemand = source("lib/discovery/on-demand.ts");
    const onDemandGate = onDemand.indexOf("if (!WRITER_FENCING_MIGRATION_APPLIED) return 0;");
    const onDemandClient = onDemand.indexOf("openOnDemandDiscoveryClient()", onDemandGate);
    assert.ok(onDemandGate >= 0 && onDemandClient > onDemandGate);
    assert.match(onDemand, /assertDiscoveryWriterRpcChain/);
    assert.match(onDemand, /tryDiscoveryOwnership/);
    const live = source("lib/discovery/live-storage.ts");
    assert.ok(live.indexOf("guardWriterFence") < live.indexOf("discoveryIndexerState.upsert"));
    const persist = source("lib/discovery/persist.ts");
    assert.match(persist, /guardWriterFence/);
    assert.doesNotMatch(source("lib/discovery/events.ts"), /writer-fence|writer-lock|writer-startup/);

    const venues = process.env.DISCOVERY_VENUES;
    const windows = process.env.DISCOVERY_MAX_WINDOWS;
    const recovery = process.env.DISCOVERY_RECOVERY;
    const endBlock = process.env.DISCOVERY_END_BLOCK;
    delete process.env.DISCOVERY_VENUES;
    delete process.env.DISCOVERY_MAX_WINDOWS;
    delete process.env.DISCOVERY_RECOVERY;
    delete process.env.DISCOVERY_END_BLOCK;
    try {
      let rpc = 0;
      let database = 0;
      await assert.rejects(
        () => startDiscoveryIndexer({
          createClient: () => {
            rpc += 1;
            throw new Error("RPC client constructed");
          },
          connect: async () => {
            database += 1;
            throw new Error("database connection attempted");
          },
        }),
        WriterConfigError,
      );
      assert.equal(rpc, 0);
      assert.equal(database, 0);
      process.env.DISCOVERY_VENUES = "uniswap-v2";
      process.env.DISCOVERY_MAX_WINDOWS = "1";
      await assert.rejects(
        () => startDiscoveryIndexer({
          createClient: () => {
            rpc += 1;
            throw new Error("RPC client constructed");
          },
          connect: async () => {
            database += 1;
            throw new Error("database connection attempted");
          },
        }),
        /DISCOVERY_END_BLOCK/,
      );
      assert.equal(rpc, 0);
      assert.equal(database, 0);
      process.env.DISCOVERY_END_BLOCK = "1064";
      await assert.rejects(
        () => startDiscoveryIndexer({
          createClient: () => {
            rpc += 1;
            throw new Error("RPC client constructed");
          },
          connect: async () => {
            database += 1;
            throw new Error("database connection attempted");
          },
        }),
        /separate production activation approval/,
      );
      assert.equal(rpc, 0);
      assert.equal(database, 0);
      process.env.DISCOVERY_RECOVERY = "1";
      process.env.DISCOVERY_END_BLOCK = "122046292";
      assert.doesNotThrow(() => assertDiscoveryWriterMayStart(true));
      await assert.rejects(
        () => startDiscoveryIndexer({
          createClient: () => {
            rpc += 1;
            throw new Error("RPC client constructed");
          },
          connect: async () => {
            database += 1;
            throw new Error("database connection attempted");
          },
        }),
        /LIVE_PRODUCTION_ACTIVATION_APPROVED/,
      );
      assert.equal(rpc, 0);
      assert.equal(database, 0);
      assert.throws(() => assertProductionWriterGatesForTests(true, false), /LIVE_PRODUCTION_ACTIVATION_APPROVED/);
      assert.throws(() => assertProductionWriterGatesForTests(false, true), /WRITER_FENCING_MIGRATION_APPLIED/);
      assert.throws(() => assertProductionWriterGatesForTests(false, false), /WRITER_FENCING_MIGRATION_APPLIED/);
      assert.doesNotThrow(() => assertProductionWriterGatesForTests(true, true));
      assert.throws(() => assertLiveProductionActivation(), /separate production activation approval/);
      assert.throws(() => assertDiscoveryWriterMayStart(), WriterFenceRequired);
      const env = process.env as Record<string, string | undefined>;
      const nodeEnv = env.NODE_ENV;
      env.NODE_ENV = "production";
      try {
        assert.throws(() => assertProductionWriterGatesForTests(true, true), /refused in production/);
      } finally {
        if (nodeEnv === undefined) delete env.NODE_ENV;
        else env.NODE_ENV = nodeEnv;
      }
    } finally {
      if (venues === undefined) delete process.env.DISCOVERY_VENUES;
      else process.env.DISCOVERY_VENUES = venues;
      if (windows === undefined) delete process.env.DISCOVERY_MAX_WINDOWS;
      else process.env.DISCOVERY_MAX_WINDOWS = windows;
      if (recovery === undefined) delete process.env.DISCOVERY_RECOVERY;
      else process.env.DISCOVERY_RECOVERY = recovery;
      if (endBlock === undefined) delete process.env.DISCOVERY_END_BLOCK;
      else process.env.DISCOVERY_END_BLOCK = endBlock;
    }
    await rejectedStartup(startDiscoveryBackfill);
    await rejectedStartup(startDiscoveryShard);
    assert.equal(await fillRecentSwapsIfEmpty(4663, "uniswap-v2", `0x${"ab".repeat(20)}`), 0);
    await assert.rejects(() => fillRecentSwapsIfEmpty(46630, "uniswap-v2", `0x${"11".repeat(20)}`), /46630/);

    requireDiscoveryFence();
    try {
      await assert.rejects(() => persistCheckpoint(checkpoint), WriterFenceRequired);
      const opened = { value: false };
      await assert.rejects(
        () => commitLiveWindow(
          { swaps: new Map(), dirtyMarkets: new Set() } as never,
          checkpoint,
          { from: 1n, fromTime: new Date(0), toTime: new Date(1), complete: true },
          "normal",
          { $transaction: async () => { opened.value = true; } } as never,
        ),
        WriterFenceRequired,
      );
      assert.equal(opened.value, false);
    } finally {
      resetDiscoveryFenceForTests();
    }

    const locks = new MemoryWriterLockScope();
    const first = locks.tryAcquire("live");
    assert.throws(() => locks.tryAcquire("backfill"), WriterLockDenied);
    const table = new MemoryFenceTable();
    const epoch = await table.claim("live");
    const inflight = await table.begin("live", epoch);
    assert.notEqual(inflight, "stale");
    if (inflight === "stale") return;
    first.disconnect();
    assert.throws(() => first.assertHeld(), WriterLockLost);
    await inflight.commit();
    const replacement = await table.claim("backfill");
    assert.equal(await table.begin("live", epoch), "stale");
    const next = await table.begin("backfill", replacement);
    assert.notEqual(next, "stale");

    assert.equal(typeof decodeV2Swap, "function");
    assert.equal(typeof decodeV4Swap, "function");
    const events = source("lib/discovery/events.ts");
    assert.equal(createHash("sha256").update(events).digest("hex").length, 64);

    console.log("PASS discovery writer fails closed before RPC and database access");
  } finally {
    if (chain === undefined) delete process.env.ROBINHOOD_CHAIN_ID;
    else process.env.ROBINHOOD_CHAIN_ID = chain;
    if (discoveryUrl === undefined) delete process.env.DISCOVERY_DATABASE_URL;
    else process.env.DISCOVERY_DATABASE_URL = discoveryUrl;
    if (databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = databaseUrl;
    resetDiscoveryFenceForTests();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
