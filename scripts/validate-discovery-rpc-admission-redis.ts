/**
 * Real local Redis admission checks against the production Lua scripts.
 * Requires DISCOVERY_ADMIT_TEST_REDIS_URL on loopback.
 * Does not load hosted REDIS_URL, open live RPC, PostgreSQL, or a wallet.
 * These are real Redis integration tests, not simulated-store fixtures.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  DISCOVERY_RPC_ADMIT_CALL_COST,
  DISCOVERY_RPC_ADMIT_NAMESPACE,
  admitDiscoveryRpcLookup,
  admissionKeys,
  discoveryRpcAdmissionScripts,
  readRpcAdmissionBudget,
  redisAdmissionStore,
  releaseDiscoveryRpcLookup,
  resetDiscoveryRpcAdmissionForTests,
} from "../lib/discovery/ca-rpc-admission";
import { resetContractLookupGuardForTests } from "../lib/discovery/ca-lookup-guard";
import { identifySearchQuery } from "../lib/discovery/ca-search-integration";
import { searchDiscoveryApi } from "../lib/discovery/queries-local";
import { mergeDiscoverySearch } from "../lib/home/search";
import type { ReadOnlyChainProvider } from "../lib/discovery/ca-chain-lookup";
import type { SearchPayload } from "../lib/data/types";

const CHAIN = 4663;
const TOKEN = "0x1111111111111111111111111111111111111111";
const WHEN = "2026-12-18T00:00:00.000Z";

function loopbackUrl(raw: string | undefined): string {
  const url = raw?.trim() ?? "";
  if (!/^redis:\/\/127\.0\.0\.1:\d+$/.test(url) && !/^redis:\/\/localhost:\d+$/.test(url)) {
    throw new Error("real Redis validator requires DISCOVERY_ADMIT_TEST_REDIS_URL on loopback");
  }
  return url;
}

function addr(n: number): string {
  return `0x${n.toString(16).padStart(40, "0")}`;
}

function tokenReader(): ReadOnlyChainProvider & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    async chainId() {
      log.push("chainId");
      return CHAIN;
    },
    async blockNumber() {
      log.push("blockNumber");
      return 100;
    },
    async getCode() {
      log.push("getCode");
      return "0x60806040";
    },
    async call() {
      log.push("call");
      return `0x${"0".repeat(64)}`;
    },
  };
}

function payload(): SearchPayload {
  return {
    markets: [],
    assets: [],
    tokens: [],
    narratives: [],
    creators: [],
    meta: { mode: "demo", sources: [], generatedAt: WHEN, warnings: [], chainId: CHAIN },
  };
}

async function connect(url: string) {
  const Redis = (await import("ioredis")).default;
  const client = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
    connectTimeout: 400,
  });
  client.on("error", () => undefined);
  await client.connect();
  return client;
}

function runWorker(args: string[], env: Record<string, string | undefined>) {
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/validate-discovery-rpc-admission-redis-worker.ts", ...args], {
    cwd: process.cwd(),
    env: { ...process.env, ...env, REDIS_URL: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });
  return {
    child,
    async result() {
      const [code] = await once(child, "exit");
      if (code !== 0) throw new Error(stderr || `worker exited ${code}`);
      return JSON.parse(stdout.trim().split("\n").at(-1) ?? "null") as unknown;
    },
  };
}

async function flushDisposable(client: { flushdb(): Promise<unknown> }) {
  await client.flushdb();
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out waiting for Redis admission state");
}

async function main() {
  const hosted = process.env.REDIS_URL?.trim();
  if (hosted && !/^redis:\/\/127\.0\.0\.1:\d+$/.test(hosted) && !/^redis:\/\/localhost:\d+$/.test(hosted)) {
    throw new Error("refusing to run while a non-loopback REDIS_URL is present");
  }
  delete process.env.REDIS_URL;
  const url = loopbackUrl(process.env.DISCOVERY_ADMIT_TEST_REDIS_URL);
  let clientA = await connect(url);
  let clientB = await connect(url);
  let storeA = redisAdmissionStore(clientA);
  let storeB = redisAdmissionStore(clientB);
  const keys = admissionKeys();
  const scripts = discoveryRpcAdmissionScripts();
  assert.equal(scripts.admit.includes("redis.call('TIME')"), true);
  assert.equal(scripts.release.includes("owner"), true);

  const version = String(await clientA.info("server"));
  const redisVersion = /redis_version:([^\r\n]+)/.exec(version)?.[1] ?? "unknown";

  const baseEnv = {
    DISCOVERY_CA_CHAIN_LOOKUP: "1",
    DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "2",
    DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "12",
    DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "2",
    DISCOVERY_RPC_ADMIT_WINDOW_MS: "2000",
    DISCOVERY_RPC_ADMIT_LEASE_MS: "2000",
    DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS: "400",
  };

  try {
    await flushDisposable(clientA);
    const simultaneous = await Promise.all([
      admitDiscoveryRpcLookup({ store: storeA, env: baseEnv }),
      admitDiscoveryRpcLookup({ store: storeB, env: baseEnv }),
      admitDiscoveryRpcLookup({ store: storeA, env: baseEnv }),
    ]);
    const admitted = simultaneous.filter((row) => row.ok);
    const denied = simultaneous.filter((row) => !row.ok);
    assert.equal(admitted.length, 2);
    assert.equal(denied.length, 1);
    assert.equal(Number(await clientA.zcard(keys.lookups)), 2);
    assert.equal(DISCOVERY_RPC_ADMIT_CALL_COST, 6);
    const reserved = await clientA.hvals(keys.calls);
    assert.equal(reserved.reduce((sum, value) => sum + Number(value), 0), 12);
    for (const row of admitted) {
      if (row.ok) await releaseDiscoveryRpcLookup({ store: storeA, env: baseEnv, lease: row.lease });
    }

    await flushDisposable(clientA);
    const budgetEnv = { ...baseEnv, DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "8" };
    const first = await admitDiscoveryRpcLookup({ store: storeA, env: budgetEnv });
    const second = await admitDiscoveryRpcLookup({ store: storeB, env: budgetEnv });
    const exhausted = await admitDiscoveryRpcLookup({ store: storeA, env: budgetEnv });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(exhausted.ok, false);
    assert.equal(exhausted.ok === false && exhausted.reason, "lookups");

    await flushDisposable(clientA);
    const callEnv = { ...baseEnv, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" };
    const callFirst = await admitDiscoveryRpcLookup({ store: storeA, env: callEnv });
    const callDenied = await admitDiscoveryRpcLookup({ store: storeB, env: callEnv });
    assert.equal(callFirst.ok, true);
    assert.equal(callDenied.ok, false);
    assert.equal(callDenied.ok === false && callDenied.reason, "calls");

    await flushDisposable(clientA);
    const leaseEnv = { ...baseEnv, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60", DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "1" };
    const held = await admitDiscoveryRpcLookup({ store: storeA, env: leaseEnv });
    assert.equal(held.ok, true);
    if (!held.ok) throw new Error("expected lease");
    const concurrent = await admitDiscoveryRpcLookup({ store: storeB, env: leaseEnv });
    assert.equal(concurrent.ok, false);
    assert.equal(concurrent.ok === false && concurrent.reason, "concurrent");
    const stolen = await releaseDiscoveryRpcLookup({
      store: storeB,
      env: leaseEnv,
      lease: { ...held.lease, owner: "other-owner" },
    });
    assert.equal(stolen.ok, false);
    assert.equal(stolen.ok === false && stolen.reason, "owner");
    const stillHeld = await admitDiscoveryRpcLookup({ store: storeB, env: leaseEnv });
    assert.equal(stillHeld.ok, false);
    const owned = await releaseDiscoveryRpcLookup({ store: storeA, env: leaseEnv, lease: held.lease });
    assert.equal(owned.ok, true);

    await flushDisposable(clientA);
    const crash = runWorker(["admit"], {
      DISCOVERY_ADMIT_TEST_REDIS_URL: url,
      ...leaseEnv,
      DISCOVERY_ADMIT_TEST_HOLD_MS: "5000",
    });
    try {
      await waitFor(async () => Number(await clientA.hlen(keys.leases)) === 1, 8_000);
    } catch (error) {
      crash.child.kill("SIGKILL");
      throw error;
    }
    const duringCrashHold = await admitDiscoveryRpcLookup({ store: storeB, env: leaseEnv });
    assert.equal(duringCrashHold.ok, false);
    crash.child.kill("SIGKILL");
    await once(crash.child, "exit");
    const beforeExpiry = await admitDiscoveryRpcLookup({ store: storeB, env: leaseEnv });
    assert.equal(beforeExpiry.ok, false);
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const afterCrashExpiry = await admitDiscoveryRpcLookup({ store: storeB, env: leaseEnv });
    assert.equal(afterCrashExpiry.ok, true);
    if (afterCrashExpiry.ok) {
      const delayed = await releaseDiscoveryRpcLookup({ store: storeA, env: leaseEnv, lease: held.lease });
      assert.equal(delayed.ok, false);
      await releaseDiscoveryRpcLookup({ store: storeB, env: leaseEnv, lease: afterCrashExpiry.lease });
    }

    await flushDisposable(clientA);
    const restartWorker = await runWorker(["admit"], {
      DISCOVERY_ADMIT_TEST_REDIS_URL: url,
      ...baseEnv,
      DISCOVERY_ADMIT_TEST_RELEASE: "1",
      DISCOVERY_ADMIT_TEST_HOLD_MS: "10",
    }).result();
    assert.equal((restartWorker as { ok?: boolean }).ok, true);
    const afterProcessRestart = await admitDiscoveryRpcLookup({ store: storeB, env: baseEnv });
    assert.equal(afterProcessRestart.ok, true);

    await flushDisposable(clientA);
    const overlap = await Promise.all([
      runWorker(["admit"], { DISCOVERY_ADMIT_TEST_REDIS_URL: url, ...baseEnv, DISCOVERY_ADMIT_TEST_HOLD_MS: "20", DISCOVERY_ADMIT_TEST_RELEASE: "1" }).result(),
      runWorker(["admit"], { DISCOVERY_ADMIT_TEST_REDIS_URL: url, ...baseEnv, DISCOVERY_ADMIT_TEST_HOLD_MS: "20", DISCOVERY_ADMIT_TEST_RELEASE: "1" }).result(),
      runWorker(["admit"], { DISCOVERY_ADMIT_TEST_REDIS_URL: url, ...baseEnv }).result(),
    ]);
    assert.equal(overlap.filter((row) => (row as { ok?: boolean }).ok).length, 2);

    const refused = await admitDiscoveryRpcLookup({
      store: redisAdmissionStore({
        async eval() {
          throw new Error("connect ECONNREFUSED");
        },
      }),
      env: baseEnv,
    });
    assert.equal(refused.ok, false);
    assert.equal(refused.ok === false && refused.reason, "unavailable");
    const closedPort = await connect("redis://127.0.0.1:16381").then(
      (client) => {
        client.disconnect();
        return "connected";
      },
      () => "refused",
    );
    assert.equal(closedPort, "refused");
    resetDiscoveryRpcAdmissionForTests();
    const closedAdmit = await admitDiscoveryRpcLookup({
      env: { ...baseEnv, REDIS_URL: "redis://127.0.0.1:16381" },
    });
    assert.equal(closedAdmit.ok, false);
    assert.equal(closedAdmit.ok === false && (closedAdmit.reason === "unavailable" || closedAdmit.reason === "timeout"), true);
    resetDiscoveryRpcAdmissionForTests();

    await flushDisposable(clientA);
    await clientB.call("CLIENT", "PAUSE", 800);
    const timed = await admitDiscoveryRpcLookup({ store: storeA, env: { ...baseEnv, DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS: "200" } });
    assert.equal(timed.ok, false);
    assert.equal(timed.ok === false && timed.reason, "timeout");
    await new Promise((resolve) => setTimeout(resolve, 900));
    const lookupsAfterTimeout = Number(await clientA.zcard(keys.lookups));
    assert.equal(lookupsAfterTimeout <= 1, true);

    const malformed = await admitDiscoveryRpcLookup({
      store: redisAdmissionStore({
        async eval() {
          return "bad";
        },
      }),
      env: baseEnv,
    });
    assert.equal(malformed.ok, false);
    assert.equal(malformed.ok === false && malformed.reason, "malformed_response");

    await flushDisposable(clientA);
    const ttlAdmit = await admitDiscoveryRpcLookup({ store: storeA, env: baseEnv });
    assert.equal(ttlAdmit.ok, true);
    const lookupTtl = Number(await clientA.pttl(keys.lookups));
    const callTtl = Number(await clientA.pttl(keys.calls));
    const leaseTtl = Number(await clientA.pttl(keys.leases));
    assert.equal(lookupTtl > 0, true);
    assert.equal(callTtl > 0, true);
    assert.equal(leaseTtl > 0, true);
    assert.equal(await clientA.get(keys.budget), "2:12:6:2:2000:2000");

    await clientA.set("pairfi:rl:search:probe:1", "keep");
    await clientA.set("pairfi:cache-probe", "keep");
    const isolated = await admitDiscoveryRpcLookup({ store: storeB, env: baseEnv });
    assert.equal(isolated.ok, true);
    assert.equal(await clientA.get("pairfi:rl:search:probe:1"), "keep");
    assert.equal(await clientA.get("pairfi:cache-probe"), "keep");
    const namespaced = await clientA.keys(`${DISCOVERY_RPC_ADMIT_NAMESPACE}:*`);
    assert.equal(namespaced.every((key) => key.startsWith(`${DISCOVERY_RPC_ADMIT_NAMESPACE}:`)), true);
    assert.equal(namespaced.some((key) => key.includes("redis://") || key.includes("http")), false);

    resetContractLookupGuardForTests();
    await flushDisposable(clientA);
    const denyReader = tokenReader();
    const deniedLookup = await identifySearchQuery({
      q: TOKEN,
      chainId: CHAIN,
      env: { ...baseEnv, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" },
      reader: denyReader,
      admissionStore: storeA,
      now: () => WHEN,
    });
    assert.equal(deniedLookup?.contractExists, true);
    assert.equal(denyReader.log.length > 0, true);
    const secondReader = tokenReader();
    const deniedSecond = await identifySearchQuery({
      q: addr(2),
      chainId: CHAIN,
      env: { ...baseEnv, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" },
      reader: secondReader,
      admissionStore: storeB,
      now: () => WHEN,
    });
    assert.equal(deniedSecond?.limit, "admission");
    assert.equal(secondReader.log.length, 0);

    const missing = await admitDiscoveryRpcLookup({ env: { ...baseEnv }, store: null });
    assert.equal(missing.ok, false);
    const memoryFallback = await identifySearchQuery({
      q: addr(3),
      chainId: CHAIN,
      env: { ...baseEnv, REDIS_URL: "" },
      reader: tokenReader(),
      admissionStore: null,
      now: () => WHEN,
    });
    assert.equal(memoryFallback?.limit, "admission");

    await flushDisposable(clientA);
    const skewA = await admitDiscoveryRpcLookup({ store: storeA, env: baseEnv, nowMs: () => Date.now() - 3_600_000 });
    const skewB = await admitDiscoveryRpcLookup({ store: storeB, env: baseEnv, nowMs: () => Date.now() + 3_600_000 });
    const skewC = await admitDiscoveryRpcLookup({ store: storeA, env: baseEnv, nowMs: () => Date.now() });
    assert.equal(skewA.ok, true);
    assert.equal(skewB.ok, true);
    assert.equal(skewC.ok, false);

    await flushDisposable(clientA);
    const rollingEnv = { ...baseEnv, DISCOVERY_RPC_ADMIT_WINDOW_MS: "800", DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" };
    const rollingFirst = await admitDiscoveryRpcLookup({ store: storeA, env: rollingEnv });
    assert.equal(rollingFirst.ok, true);
    if (rollingFirst.ok) await releaseDiscoveryRpcLookup({ store: storeA, env: rollingEnv, lease: rollingFirst.lease });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const rollingMid = await admitDiscoveryRpcLookup({ store: storeB, env: rollingEnv });
    assert.equal(rollingMid.ok, false);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const rollingLater = await admitDiscoveryRpcLookup({ store: storeB, env: rollingEnv });
    assert.equal(rollingLater.ok, true);

    await flushDisposable(clientA);
    const cfgA = await admitDiscoveryRpcLookup({ store: storeA, env: baseEnv });
    assert.equal(cfgA.ok, true);
    const cfgB = await admitDiscoveryRpcLookup({
      store: storeB,
      env: { ...baseEnv, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "9", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "54" },
    });
    assert.equal(cfgB.ok, false);
    assert.equal(cfgB.ok === false && cfgB.reason, "config_mismatch");

    const container = process.env.DISCOVERY_ADMIT_TEST_REDIS_CONTAINER?.trim();
    if (container) {
      await flushDisposable(clientA);
      const beforeRestart = await admitDiscoveryRpcLookup({ store: storeA, env: baseEnv });
      assert.equal(beforeRestart.ok, true);
      const { execFile } = await import("node:child_process");
      const { promisify } = await import("node:util");
      await promisify(execFile)("docker", ["restart", container]);
      clientA.disconnect();
      clientB.disconnect();
      await new Promise((resolve) => setTimeout(resolve, 1200));
      clientA = await connect(url);
      clientB = await connect(url);
      storeA = redisAdmissionStore(clientA);
      storeB = redisAdmissionStore(clientB);
      const afterLoss = await admitDiscoveryRpcLookup({ store: storeA, env: baseEnv });
      const persistence = JSON.stringify(await clientA.config("GET", "appendonly"));
      const save = JSON.stringify(await clientA.config("GET", "save"));
      console.log(`redis-restart-state-loss admitted=${afterLoss.ok} appendonly=${persistence} save=${save}`);
      assert.equal(afterLoss.ok, true);
    }

    await flushDisposable(clientA);
    const beforeEvict = await admitDiscoveryRpcLookup({ store: storeA, env: baseEnv });
    assert.equal(beforeEvict.ok, true);
    await clientA.config("SET", "maxmemory", "2mb");
    await clientA.config("SET", "maxmemory-policy", "allkeys-lru");
    for (let i = 0; i < 8000; i += 1) {
      try {
        await clientA.set(`evict-probe:${i}`, "x".repeat(512));
      } catch {
        break;
      }
    }
    const admissionKeysAfterEvict = await clientA.exists(keys.lookups, keys.budget);
    console.log(`redis-eviction-probe remainingAdmissionKeys=${admissionKeysAfterEvict}`);
    await clientA.config("SET", "maxmemory-policy", "noeviction");
    await clientA.config("SET", "maxmemory", "64mb");

    await flushDisposable(clientA);
    resetContractLookupGuardForTests();
    const indexed = await searchDiscoveryApi(TOKEN, CHAIN, {
      env: baseEnv,
      reader: tokenReader(),
      admissionStore: null,
      index: { assets: [], markets: [] },
      now: () => WHEN,
    });
    assert.equal(indexed.identity?.limit, "admission");
    const merged = await mergeDiscoverySearch(payload(), TOKEN, {
      discovery: {
        env: baseEnv,
        reader: tokenReader(),
        admissionStore: null,
        index: { assets: [], markets: [] },
        now: () => WHEN,
      },
    });
    assert.equal(merged.identity?.limit, "admission");
    assert.equal(merged.identity?.claims.liquidityVerified, false);
    assert.equal(merged.identity?.legitimacyProven, false);
    assert.equal(merged.identity?.tradingEligibility, "not_assessed");

    const budget = readRpcAdmissionBudget(baseEnv);
    assert.ok(budget);
    console.log(`validate-discovery-rpc-admission-redis: real Redis ${redisVersion} on loopback; production Lua scripts`);
  } finally {
    clientA.disconnect();
    clientB.disconnect();
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
