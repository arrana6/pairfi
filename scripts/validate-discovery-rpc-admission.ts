/**
 * Offline distributed RPC admission checks.
 * Uses a simulated shared store and mocked readers only.
 * Does not connect to Redis, open a live RPC socket, PostgreSQL, or a wallet.
 * These are simulated distributed tests, not Redis integration tests.
 */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import {
  DISCOVERY_RPC_ADMIT_CALL_COST,
  DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW,
  DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW,
  DISCOVERY_RPC_ADMIT_MAX_CONCURRENT,
  DISCOVERY_RPC_ADMIT_NAMESPACE,
  admitDiscoveryRpcLookup,
  admissionKeys,
  admissionWindowKeys,
  createSimulatedAdmissionStore,
  discoveryRpcAdmissionConnectsForTests,
  readRpcAdmissionBudget,
  redisAdmissionStore,
  releaseDiscoveryRpcLookup,
  resetDiscoveryRpcAdmissionForTests,
  setDiscoveryRpcAdmissionStoreForTests,
} from "../lib/discovery/ca-rpc-admission";
import { resetContractLookupGuardForTests } from "../lib/discovery/ca-lookup-guard";
import { identifySearchQuery } from "../lib/discovery/ca-search-integration";
import { searchDiscoveryApi } from "../lib/discovery/queries-local";
import { mergeDiscoverySearch } from "../lib/home/search";
import { presentContractSearch } from "../lib/home/search-identity";
import type { ReadOnlyChainProvider } from "../lib/discovery/ca-chain-lookup";
import type { SearchPayload } from "../lib/data/types";

const CHAIN = 4663;
const TOKEN = "0x1111111111111111111111111111111111111111";
const WHEN = "2026-12-18T00:00:00.000Z";
const CODE = "0x60806040";
const ON = {
  DISCOVERY_CA_CHAIN_LOOKUP: "1",
  DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "2",
  DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "12",
  DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "2",
  DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS: "40",
};

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  const length = value.length.toString(16).padStart(64, "0");
  return `0x${(32).toString(16).padStart(64, "0")}${length}${hex}`;
}

function abiUint(value: number): string {
  return `0x${value.toString(16).padStart(64, "0")}`;
}

function addr(n: number): string {
  return `0x${n.toString(16).padStart(40, "0")}`;
}

function tokenReader(options: { hang?: Promise<void>; chainId?: number | "throw" } = {}): ReadOnlyChainProvider & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    async chainId() {
      log.push("chainId");
      if (options.hang) await options.hang;
      if (options.chainId === "throw") throw new Error("rpc failed");
      return options.chainId ?? CHAIN;
    },
    async blockNumber() {
      log.push("blockNumber");
      return 100;
    },
    async getCode() {
      log.push("getCode");
      return CODE;
    },
    async call(tx) {
      log.push(`call:${tx.data}`);
      if (tx.data === "0x313ce567") return abiUint(18);
      if (tx.data === "0x95d89b41") return abiString("ABC");
      if (tx.data === "0x06fdde03") return abiString("Example");
      throw new Error("unexpected call");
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

async function identify(q: string, reader: ReadOnlyChainProvider | null, extra: {
  env?: Record<string, string | undefined>;
  clientId?: string;
  nowMs?: () => number;
  store?: ReturnType<typeof createSimulatedAdmissionStore> | null;
  chainId?: number;
} = {}) {
  return identifySearchQuery({
    q,
    chainId: extra.chainId ?? CHAIN,
    env: extra.env ?? ON,
    reader,
    clientId: extra.clientId ?? "direct",
    nowMs: extra.nowMs,
    now: () => WHEN,
    admissionStore: extra.store,
  });
}

async function main() {
  resetContractLookupGuardForTests();
  resetDiscoveryRpcAdmissionForTests();
  setDiscoveryRpcAdmissionStoreForTests(null);
  const sockets: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    sockets.push(String(input));
    throw new Error(`unexpected socket ${String(input)}`);
  }) as typeof fetch;

  try {
    assert.equal(DISCOVERY_RPC_ADMIT_CALL_COST, 6);
    assert.equal(DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW * 6);
    assert.equal(readRpcAdmissionBudget({ DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "nope" }), null);
    assert.equal(admissionKeys().lookups.startsWith(`${DISCOVERY_RPC_ADMIT_NAMESPACE}:`), true);
    assert.equal(admissionKeys().lookups.includes("redis://"), false);
    assert.equal(admissionWindowKeys(1_000, 60_000).lookups, admissionKeys().lookups);
    assert.equal(readRpcAdmissionBudget({ DISCOVERY_RPC_ADMIT_LEASE_MS: "50" }), null);
    assert.equal(readRpcAdmissionBudget({ DISCOVERY_RPC_ADMIT_LEASE_MS: "800" }), null);

    process.env.REDIS_URL = "redis://offline-fixture.example.test:6379";
    const disabled = await identify(TOKEN, tokenReader(), { env: { REDIS_URL: process.env.REDIS_URL } });
    assert.equal(disabled, null);
    assert.equal(discoveryRpcAdmissionConnectsForTests(), 0);
    assert.equal(sockets.length, 0);
    delete process.env.REDIS_URL;

    resetContractLookupGuardForTests();
    const missingReader = tokenReader();
    const missing = await identify(TOKEN, missingReader, { store: null });
    assert.equal(missing?.limit, "admission");
    assert.equal(missing?.resolution, "rpc_unavailable");
    assert.equal(missing?.contractExists, null);
    assert.equal(missingReader.log.length, 0);
    assert.equal(presentContractSearch(missing, TOKEN)?.heading, "Lookup unavailable");
    assert.equal(presentContractSearch(missing, TOKEN)?.claimsNoContract, false);
    assert.equal(sockets.length, 0);

    const timeoutStore = createSimulatedAdmissionStore({ fail: "timeout" });
    const timeoutReader = tokenReader();
    const timed = await identify(TOKEN, timeoutReader, { store: timeoutStore });
    assert.equal(timed?.limit, "admission");
    assert.equal(timeoutReader.log.length, 0);

    const downStore = createSimulatedAdmissionStore({ fail: "unavailable" });
    const downReader = tokenReader();
    const down = await identify(TOKEN, downReader, { store: downStore });
    assert.equal(down?.limit, "admission");
    assert.equal(downReader.log.length, 0);

    const badStore = createSimulatedAdmissionStore({ fail: "malformed" });
    const badReader = tokenReader();
    const malformed = await identify(TOKEN, badReader, { store: badStore });
    assert.equal(malformed?.limit, "admission");
    assert.equal(badReader.log.length, 0);

    const shared = createSimulatedAdmissionStore();
    resetContractLookupGuardForTests();
    const first = await identify(addr(1), tokenReader(), { store: shared, clientId: "a" });
    const second = await identify(addr(2), tokenReader(), { store: shared, clientId: "b" });
    const exhaustedReader = tokenReader();
    const exhausted = await identify(addr(3), exhaustedReader, { store: shared, clientId: "c" });
    assert.equal(first?.resolution, "erc20_compatible");
    assert.equal(second?.resolution, "erc20_compatible");
    assert.equal(exhausted?.limit, "admission");
    assert.equal(exhaustedReader.log.length, 0);
    const keys = admissionKeys();
    assert.equal(shared.snapshot().calls.get(keys.calls), 12);

    resetContractLookupGuardForTests();
    const independent = createSimulatedAdmissionStore();
    const isolateA = identify(addr(11), tokenReader(), { store: independent, clientId: "iso-a" });
    const isolateB = identify(addr(12), tokenReader(), { store: independent, clientId: "iso-b" });
    const [left, right] = await Promise.all([isolateA, isolateB]);
    assert.equal(left?.resolution, "erc20_compatible");
    assert.equal(right?.resolution, "erc20_compatible");
    const isolateCReader = tokenReader();
    const isolateC = await identify(addr(13), isolateCReader, { store: independent, clientId: "iso-c" });
    assert.equal(isolateC?.limit, "admission");
    assert.equal(isolateCReader.log.length, 0);

    resetContractLookupGuardForTests();
    let releaseHang!: () => void;
    const hang = new Promise<void>((resolve) => {
      releaseHang = resolve;
    });
    const concurrentStore = createSimulatedAdmissionStore();
    const held = [
      identify(addr(21), tokenReader({ hang }), { store: concurrentStore, clientId: "h1", env: { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60" } }),
      identify(addr(22), tokenReader({ hang }), { store: concurrentStore, clientId: "h2", env: { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60" } }),
    ];
    await new Promise((resolve) => setTimeout(resolve, 20));
    const blockedReader = tokenReader();
    const blocked = await identify(addr(23), blockedReader, {
      store: concurrentStore,
      clientId: "h3",
      env: { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60" },
    });
    assert.equal(blocked?.limit, "admission");
    assert.equal(blockedReader.log.length, 0);
    releaseHang();
    await Promise.all(held);

    resetContractLookupGuardForTests();
    const cacheStore = createSimulatedAdmissionStore();
    let now = 5_000_000;
    const cacheReader = tokenReader();
    const fresh = await identify(TOKEN, cacheReader, { store: cacheStore, nowMs: () => now, env: { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" } });
    assert.equal(fresh?.cached, false);
    const callsAfterFresh = cacheReader.log.length;
    const hit = await identify(TOKEN, cacheReader, { store: cacheStore, nowMs: () => now, env: { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" } });
    assert.equal(hit?.cached, true);
    assert.equal(hit?.observedAt, WHEN);
    assert.equal(hit?.observedBlock, 100);
    assert.equal(cacheReader.log.length, callsAfterFresh);
    const afterCache = tokenReader();
    const deniedAfterCache = await identify(addr(31), afterCache, {
      store: cacheStore,
      nowMs: () => now,
      env: { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" },
    });
    assert.equal(deniedAfterCache?.limit, "admission");
    assert.equal(afterCache.log.length, 0);

    resetContractLookupGuardForTests();
    let releaseLocal!: () => void;
    const localHang = new Promise<void>((resolve) => {
      releaseLocal = resolve;
    });
    const localStore = createSimulatedAdmissionStore();
    const localEnv = {
      ...ON,
      DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "20",
      DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "120",
      DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "8",
    };
    const localHeld = [1, 2, 3, 4].map((n) => identify(addr(40 + n), tokenReader({ hang: localHang }), {
      store: localStore,
      clientId: `local-${n}`,
      env: localEnv,
    }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const localExtra = tokenReader();
    const localSaturated = await identify(addr(49), localExtra, { store: localStore, clientId: "local-extra", env: localEnv });
    assert.equal(localSaturated?.limit, "saturated");
    assert.equal(localExtra.log.length, 0);
    releaseLocal();
    await Promise.all(localHeld);

    resetContractLookupGuardForTests();
    const restartStore = createSimulatedAdmissionStore();
    const restartEnv = { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" };
    const beforeRestart = await identify(addr(51), tokenReader(), { store: restartStore, env: restartEnv });
    assert.equal(beforeRestart?.resolution, "erc20_compatible");
    resetContractLookupGuardForTests();
    const afterRestartReader = tokenReader();
    const afterRestart = await identify(addr(52), afterRestartReader, { store: restartStore, env: restartEnv });
    assert.equal(afterRestart?.limit, "admission");
    assert.equal(afterRestartReader.log.length, 0);

    resetContractLookupGuardForTests();
    const overlapStore = createSimulatedAdmissionStore();
    const overlapEnv = { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" };
    const previewA = await identify(addr(61), tokenReader(), { store: overlapStore, env: overlapEnv, clientId: "preview-a" });
    resetContractLookupGuardForTests();
    const previewBReader = tokenReader();
    const previewB = await identify(addr(62), previewBReader, { store: overlapStore, env: overlapEnv, clientId: "preview-b" });
    assert.equal(previewA?.resolution, "erc20_compatible");
    assert.equal(previewB?.limit, "admission");
    assert.equal(previewBReader.log.length, 0);

    resetContractLookupGuardForTests();
    const providerStore = createSimulatedAdmissionStore();
    const providerEnvA = { ...ON, DISCOVERY_RPC_URL: "https://rpc-a.example.test", DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" };
    const providerEnvB = { ...ON, DISCOVERY_RPC_URL: "https://rpc-b.example.test", DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6" };
    const providerReader = tokenReader();
    const providerFirst = await identify(TOKEN, providerReader, { store: providerStore, env: providerEnvA });
    assert.equal(providerFirst?.cached, false);
    const providerChanged = tokenReader();
    const changed = await identify(TOKEN, providerChanged, { store: providerStore, env: providerEnvB });
    assert.equal(changed?.limit, "admission");
    assert.equal(providerChanged.log.length, 0);

    resetContractLookupGuardForTests();
    const wrong = await identify(TOKEN, tokenReader(), { store: createSimulatedAdmissionStore(), chainId: 1 });
    assert.equal(wrong?.lookupKind, "wrong_chain");
    assert.equal(wrong?.contractExists, null);
    const failReader = tokenReader({ chainId: "throw" });
    const failed = await identify(TOKEN, failReader, { store: createSimulatedAdmissionStore() });
    assert.equal(failed?.resolution, "rpc_unavailable");
    assert.equal(failed?.contractExists, null);
    assert.notEqual(failed?.resolution, "no_deployed_contract");

    resetContractLookupGuardForTests();
    const indexed = await searchDiscoveryApi(TOKEN, CHAIN, {
      env: ON,
      reader: tokenReader(),
      admissionStore: null,
      index: {
        assets: [],
        markets: [],
      },
      now: () => WHEN,
    });
    assert.equal(indexed.identity?.limit, "admission");
    const merged = await mergeDiscoverySearch(payload(), TOKEN, {
      discovery: {
        env: ON,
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

    const catalogCalls: string[] = [];
    const rpcCalls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://discovery.example.test/")) {
        catalogCalls.push(url);
        return Response.json({
          assets: [{ address: TOKEN, symbol: "ABC", name: "Example", metadataStatus: "RESOLVED" }],
          markets: [{
            marketKey: `4663:uniswap-v2:0x${"cd".repeat(32)}`,
            chainId: 4663,
            venueId: "uniswap-v2",
            poolId: `0x${"cd".repeat(32)}`,
            pair: "ABC/USD",
            status: "ACTIVE",
            classification: "OTHER_SUPPORTED_DEX",
            venueName: "Uniswap V2",
            priceUsd: null,
            volume24hUsd: null,
            liquidityUsd: "1000000",
            base: { address: TOKEN, name: "Example", symbol: "ABC" },
            quote: { address: "0x2222222222222222222222222222222222222222", name: "Quote", symbol: "USD" },
          }],
        });
      }
      rpcCalls.push(url);
      throw new Error(`rpc ${url}`);
    }) as typeof fetch;

    process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.example.test";
    process.env.PAIRFI_DISCOVERY_API_TOKEN = "offline-test-token";
    process.env.DISCOVERY_CA_CHAIN_LOOKUP = "1";
    process.env.DISCOVERY_RPC_URL = "https://rpc.example.test";
    process.env.DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW = "1";
    process.env.DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW = "6";
    process.env.DISCOVERY_RPC_ADMIT_MAX_CONCURRENT = "4";
    delete process.env.REDIS_URL;
    const sharedRouteStore = createSimulatedAdmissionStore();
    setDiscoveryRpcAdmissionStoreForTests(sharedRouteStore);
    resetContractLookupGuardForTests();
    const { GET: publicSearch } = await import("../app/api/search/route");
    const { GET: discoverySearch } = await import("../app/api/discovery/search/route");
    const request = (path: string) => new NextRequest(`https://search.example.test${path}`);
    const firstRoute = await (await publicSearch(request(`/api/search?scope=terminal&q=${TOKEN}`))).json() as {
      identity?: { resolution?: string; limit?: string };
      markets?: unknown[];
    };
    const secondRoute = await (await discoverySearch(request(`/api/discovery/search?q=${addr(71)}`))).json() as {
      identity?: { resolution?: string; limit?: string };
      markets?: unknown[];
    };
    assert.equal(firstRoute.identity?.resolution, "rpc_unavailable");
    assert.notEqual(firstRoute.identity?.limit, "admission");
    assert.equal(rpcCalls.length > 0, true);
    assert.equal(secondRoute.identity?.limit, "admission");
    assert.equal(Array.isArray(firstRoute.markets) && firstRoute.markets.length === 1, true);
    assert.equal(Array.isArray(secondRoute.markets) && secondRoute.markets.length === 1, true);
    assert.equal(rpcCalls.every((url) => url.startsWith("https://rpc.example.test")), true);

    const leaseStore = createSimulatedAdmissionStore();
    const budget = readRpcAdmissionBudget({
      DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10",
      DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60",
      DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "1",
      DISCOVERY_RPC_ADMIT_LEASE_MS: "2000",
    });
    assert.ok(budget);
    let clock = 10_000;
    const firstLease = await admitDiscoveryRpcLookup({ store: leaseStore, nowMs: () => clock, env: {
      DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10",
      DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60",
      DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "1",
      DISCOVERY_RPC_ADMIT_LEASE_MS: "2000",
    } });
    assert.equal(firstLease.ok, true);
    if (!firstLease.ok) throw new Error("expected lease");
    const stolen = await releaseDiscoveryRpcLookup({
      store: leaseStore,
      lease: { ...firstLease.lease, owner: "other-owner" },
    });
    assert.equal(stolen.ok, false);
    assert.equal(stolen.ok === false && stolen.reason, "owner");
    const stillHeld = await admitDiscoveryRpcLookup({ store: leaseStore, nowMs: () => clock, env: {
      DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10",
      DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60",
      DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "1",
      DISCOVERY_RPC_ADMIT_LEASE_MS: "2000",
    } });
    assert.equal(stillHeld.ok, false);
    clock += 2001;
    const afterExpiry = await admitDiscoveryRpcLookup({ store: leaseStore, nowMs: () => clock, env: {
      DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10",
      DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60",
      DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "1",
      DISCOVERY_RPC_ADMIT_LEASE_MS: "2000",
    } });
    assert.equal(afterExpiry.ok, true);
    if (!afterExpiry.ok) throw new Error("expected expiry admit");
    const released = await releaseDiscoveryRpcLookup({ store: leaseStore, lease: afterExpiry.lease });
    assert.equal(released.ok, true);
    const delayed = await releaseDiscoveryRpcLookup({ store: leaseStore, lease: firstLease.lease });
    assert.equal(delayed.ok, false);

    const evals: string[] = [];
    const fakeRedis = {
      async eval(script: string, numKeys: number, ...args: Array<string | number>) {
        evals.push(`${numKeys}:${String(args[0])}`);
        if (script.includes("HDEL") && numKeys === 1) return [1, "released"];
        return [1, args[10], args[11], "1", "2000"];
      },
    };
    const redisLike = redisAdmissionStore(fakeRedis);
    const redisAdmit = await admitDiscoveryRpcLookup({
      store: redisLike,
      env: {
        DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10",
        DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60",
      },
    });
    assert.equal(redisAdmit.ok, true);
    assert.equal(evals[0]?.startsWith("4:dexomo:discovery:rpc-admit:v1:lookups"), true);
    assert.equal(evals.some((row) => row.includes("https://")), false);
    assert.equal(evals.some((row) => row.includes("redis://")), false);

    const malformedRedis = redisAdmissionStore({
      async eval() {
        return "bad";
      },
    });
    const malformedAdmit = await admitDiscoveryRpcLookup({ store: malformedRedis });
    assert.equal(malformedAdmit.ok, false);
    assert.equal(malformedAdmit.ok === false && malformedAdmit.reason, "malformed_response");

    resetContractLookupGuardForTests();
    const mismatchStore = createSimulatedAdmissionStore();
    const mismatchFirst = await identify(addr(81), tokenReader(), {
      store: mismatchStore,
      env: { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "2", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "12" },
    });
    assert.equal(mismatchFirst?.resolution, "erc20_compatible");
    const mismatchReader = tokenReader();
    const mismatch = await identify(addr(82), mismatchReader, {
      store: mismatchStore,
      env: { ...ON, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "9", DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "54" },
    });
    assert.equal(mismatch?.limit, "admission");
    assert.equal(mismatchReader.log.length, 0);

    resetContractLookupGuardForTests();
    const rollingStore = createSimulatedAdmissionStore();
    let rollingNow = 1_000_000;
    const rollingEnv = {
      ...ON,
      DISCOVERY_RPC_ADMIT_WINDOW_MS: "1000",
      DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "1",
      DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "6",
    };
    const rollingFirst = await identify(addr(91), tokenReader(), {
      store: rollingStore,
      nowMs: () => rollingNow,
      env: rollingEnv,
    });
    assert.equal(rollingFirst?.resolution, "erc20_compatible");
    rollingNow += 999;
    const rollingDeniedReader = tokenReader();
    const rollingDenied = await identify(addr(92), rollingDeniedReader, {
      store: rollingStore,
      nowMs: () => rollingNow,
      env: rollingEnv,
    });
    assert.equal(rollingDenied?.limit, "admission");
    assert.equal(rollingDeniedReader.log.length, 0);
    rollingNow += 2;
    const rollingLater = await identify(addr(93), tokenReader(), {
      store: rollingStore,
      nowMs: () => rollingNow,
      env: rollingEnv,
    });
    assert.equal(rollingLater?.resolution, "erc20_compatible");

    resetContractLookupGuardForTests();
    const lateInner = createSimulatedAdmissionStore();
    const lateStore = {
      admit: async (input: Parameters<typeof lateInner.admit>[0]) => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return lateInner.admit(input);
      },
      release: (input: Parameters<typeof lateInner.release>[0]) => lateInner.release(input),
    };
    const lateEnv = {
      ...ON,
      DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "2",
      DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "12",
      DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "1",
      DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS: "20",
    };
    const lateReader = tokenReader();
    const late = await identifySearchQuery({
      q: addr(101),
      chainId: CHAIN,
      env: lateEnv,
      reader: lateReader,
      clientId: "late",
      now: () => WHEN,
      admissionStore: lateStore,
    });
    assert.equal(late?.limit, "admission");
    assert.equal(lateReader.log.length, 0);
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(lateInner.snapshot().leases.size, 0);
    const afterLateReader = tokenReader();
    const afterLate = await identifySearchQuery({
      q: addr(102),
      chainId: CHAIN,
      env: { ...lateEnv, DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS: "400" },
      reader: afterLateReader,
      clientId: "late-after",
      now: () => WHEN,
      admissionStore: lateStore,
    });
    assert.equal(afterLate?.resolution, "erc20_compatible");
    assert.equal(afterLateReader.log.length > 0, true);

    resetContractLookupGuardForTests();
    const remainStore = createSimulatedAdmissionStore();
    let remainClock = 2_000_000;
    const remainReader = tokenReader();
    const remain = await identifySearchQuery({
      q: addr(111),
      chainId: CHAIN,
      env: {
        ...ON,
        DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "2",
        DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "12",
        DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "1",
        DISCOVERY_RPC_ADMIT_LEASE_MS: "2000",
      },
      reader: remainReader,
      clientId: "remain",
      now: () => WHEN,
      nowMs: () => remainClock,
      admissionStore: {
        admit: async (input) => {
          remainClock += 1_300;
          return remainStore.admit(input);
        },
        release: (input) => remainStore.release(input),
      },
    });
    assert.equal(remain?.limit, "admission");
    assert.equal(remainReader.log.length, 0);
    assert.equal(remainStore.snapshot().leases.size, 0);

    delete process.env.DISCOVERY_CA_CHAIN_LOOKUP;
    delete process.env.DISCOVERY_RPC_URL;
    delete process.env.DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW;
    delete process.env.DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW;
    delete process.env.DISCOVERY_RPC_ADMIT_MAX_CONCURRENT;
    resetDiscoveryRpcAdmissionForTests();
    resetContractLookupGuardForTests();
    console.log("validate-discovery-rpc-admission: simulated distributed checks only; no Redis connection");
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
