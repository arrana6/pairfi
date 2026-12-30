/**
 * Offline contract-lookup guard. Mocked readers, fake clocks, and local fixtures only.
 * Does not open a live RPC socket, PostgreSQL, or a wallet.
 */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import {
  CA_LOOKUP_CACHE_MAX,
  CA_LOOKUP_CLIENT_LIMIT,
  CA_LOOKUP_EMPTY_TTL_MS,
  CA_LOOKUP_FAILURE_TTL_MS,
  CA_LOOKUP_MAX_CONCURRENT,
  CA_LOOKUP_SUCCESS_TTL_MS,
  lookupCacheSizeForTests,
  resetContractLookupGuardForTests,
} from "../lib/discovery/ca-lookup-guard";
import { identifySearchQuery } from "../lib/discovery/ca-search-integration";
import { configuredContractSearchReader } from "../lib/discovery/ca-search-integration";
import { createReadOnlyContractReader, type ContractReaderFetch } from "../lib/discovery/ca-search-reader";
import { searchDiscoveryApi } from "../lib/discovery/queries-local";
import { mergeDiscoverySearch } from "../lib/home/search";
import { presentContractSearch } from "../lib/home/search-identity";
import type { ReadOnlyChainProvider } from "../lib/discovery/ca-chain-lookup";
import type { SearchPayload } from "../lib/data/types";
import {
  createSimulatedAdmissionStore,
  resetDiscoveryRpcAdmissionForTests,
  setDiscoveryRpcAdmissionStoreForTests,
} from "../lib/discovery/ca-rpc-admission";

const CHAIN = 4663;
const TOKEN = "0x1111111111111111111111111111111111111111";
const TOKEN_MIXED = "0x1111111111111111111111111111111111111111".replace("1111", "1111");
const ADMIT = {
  DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10000",
  DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60000",
  DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "32",
};
const ON = { DISCOVERY_CA_CHAIN_LOOKUP: "1", ...ADMIT };
const WHEN = "2026-12-18T00:00:00.000Z";
const CODE = "0x60806040";
const DECIMALS = "0x313ce567";
const SYMBOL = "0x95d89b41";
const NAME = "0x06fdde03";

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

function tokenReader(options: {
  code?: string | "throw";
  chainId?: number | "throw";
  hang?: Promise<void>;
  onCall?: () => void;
} = {}): ReadOnlyChainProvider & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    async chainId() {
      options.onCall?.();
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
      if (options.code === "throw") throw new Error("rpc failed");
      return options.code ?? CODE;
    },
    async call(tx) {
      log.push(`call:${tx.data}`);
      if (tx.data === DECIMALS) return abiUint(18);
      if (tx.data === SYMBOL) return abiString("ABC");
      if (tx.data === NAME) return abiString("Example");
      throw new Error("unexpected call");
    },
  };
}

async function identify(q: string, reader: ReadOnlyChainProvider | null, extra: {
  env?: Record<string, string | undefined>;
  clientId?: string;
  nowMs?: () => number;
  now?: () => string;
  chainId?: number;
  markets?: Array<{ venue: string; poolId: string }>;
} = {}) {
  return identifySearchQuery({
    q,
    chainId: extra.chainId ?? CHAIN,
    env: extra.env ?? ON,
    reader,
    clientId: extra.clientId ?? "direct",
    nowMs: extra.nowMs,
    now: extra.now ?? (() => WHEN),
    indexedMarkets: extra.markets,
  });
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

async function main() {
  resetContractLookupGuardForTests();
  resetDiscoveryRpcAdmissionForTests();
  setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
  const sockets: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    sockets.push(String(input));
    throw new Error(`unexpected socket ${String(input)}`);
  }) as typeof fetch;

  try {
    assert.equal(configuredContractSearchReader({}), null);
    assert.equal(configuredContractSearchReader(ON), null);
    assert.equal(configuredContractSearchReader({ ...ON, PAIRFI_LIVE_RPC_URL: "https://live.example.test" }), null);
    assert.equal(configuredContractSearchReader({ ...ON, ROBINHOOD_MAINNET_RPC_URL: "https://mainnet.example.test" }), null);
    assert.equal(configuredContractSearchReader({ ...ON, DISCOVERY_RPC_URL: "https://rpc.mainnet.chain.robinhood.com" }), null);
    assert.equal(configuredContractSearchReader({ ...ON, DISCOVERY_RPC_URL: "not-a-url" }), null);
    assert.equal(configuredContractSearchReader({
      ...ON,
      DISCOVERY_RPC_URL: "https://rpc.example.test",
      DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED: "0",
    }) != null, true);

    const disabledReader = tokenReader();
    const disabled = await identify(TOKEN, disabledReader, { env: {} });
    assert.equal(disabled, null);
    assert.equal(disabledReader.log.length, 0);

    const missing = await identify(TOKEN, null);
    assert.equal(missing?.source, "missing_provider");
    assert.equal(missing?.resolution, "rpc_unavailable");
    assert.equal(missing?.contractExists, null);
    assert.equal(sockets.length, 0);

    const wrong = await identify(TOKEN, tokenReader(), { chainId: 1 });
    assert.equal(wrong?.lookupKind, "wrong_chain");
    assert.equal(wrong?.contractExists, null);
    assert.notEqual(wrong?.resolution, "erc20_compatible");

    const readerWrong = tokenReader({ chainId: 1 });
    const disagreed = await identify(TOKEN, readerWrong);
    assert.deepEqual(readerWrong.log, ["chainId"]);
    assert.equal(disagreed?.contractExists, null);
    assert.notEqual(disagreed?.resolution, "no_deployed_contract");

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    let release!: () => void;
    const hang = new Promise<void>((resolve) => {
      release = resolve;
    });
    const shared = tokenReader({ hang });
    const first = identify(TOKEN, shared);
    const second = identify(TOKEN_MIXED.toUpperCase().replace("0X", "0x"), shared);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(shared.log.filter((line) => line === "chainId").length, 1);
    release();
    const [left, right] = await Promise.all([first, second]);
    assert.equal(left?.resolution, "erc20_compatible");
    assert.equal(right?.resolution, "erc20_compatible");
    assert.equal(shared.log.filter((line) => line === "getCode").length, 1);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    const distinct = [1, 2, 3, 4].map((n) => tokenReader());
    const distinctResults = await Promise.all(distinct.map((reader, index) => identify(addr(index + 1), reader)));
    assert.equal(distinctResults.every((row) => row?.resolution === "erc20_compatible"), true);
    assert.equal(distinct.every((reader) => reader.log.includes("getCode")), true);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    let releaseMany!: () => void;
    const hold = new Promise<void>((resolve) => {
      releaseMany = resolve;
    });
    const held = [1, 2, 3, 4].map(() => tokenReader({ hang: hold }));
    const running = held.map((reader, index) => identify(addr(index + 10), reader, { clientId: `sat-${index}` }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const extra = tokenReader();
    const saturated = await identify(addr(99), extra, { clientId: "sat-extra" });
    assert.equal(saturated?.limit, "saturated");
    assert.equal(saturated?.resolution, "rpc_unavailable");
    assert.equal(saturated?.contractExists, null);
    assert.equal(extra.log.length, 0);
    assert.equal(presentContractSearch(saturated, addr(99))?.heading, "Lookup busy");
    assert.equal(presentContractSearch(saturated, addr(99))?.claimsNoContract, false);
    releaseMany();
    await Promise.all(running);
    assert.equal(CA_LOOKUP_MAX_CONCURRENT, 4);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    for (let i = 0; i < CA_LOOKUP_CLIENT_LIMIT; i += 1) {
      const row = await identify(addr(200 + i), tokenReader(), { clientId: "rate-client" });
      assert.equal(row?.resolution, "erc20_compatible");
    }
    const throttledReader = tokenReader();
    const throttled = await identify(addr(300), throttledReader, { clientId: "rate-client" });
    assert.equal(throttled?.limit, "throttled");
    assert.equal(throttled?.contractExists, null);
    assert.equal(throttledReader.log.length, 0);
    assert.equal(presentContractSearch(throttled, addr(300))?.heading, "Lookup throttled");
    const otherClient = await identify(addr(301), tokenReader(), { clientId: "other-client" });
    assert.equal(otherClient?.resolution, "erc20_compatible");

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    let now = 1_000_000;
    const cachedReader = tokenReader();
    const fresh = await identify(TOKEN, cachedReader, { nowMs: () => now, now: () => WHEN });
    assert.equal(fresh?.cached, false);
    assert.equal(fresh?.observedBlock, 100);
    assert.equal(fresh?.observedAt, WHEN);
    const callsAfterFresh = cachedReader.log.length;
    const hit = await identify(TOKEN, cachedReader, { nowMs: () => now, now: () => "2026-12-18T00:01:00.000Z" });
    assert.equal(hit?.cached, true);
    assert.equal(hit?.observedBlock, 100);
    assert.equal(hit?.observedAt, WHEN);
    assert.equal(hit?.calls, 0);
    assert.equal(cachedReader.log.length, callsAfterFresh);
    assert.match(presentContractSearch(hit, TOKEN)?.detail ?? "", /not a fresh chain read/);
    now += CA_LOOKUP_SUCCESS_TTL_MS;
    const expired = await identify(TOKEN, cachedReader, { nowMs: () => now, now: () => "2026-12-18T00:06:00.000Z" });
    assert.equal(expired?.cached, false);
    assert.equal(expired?.observedAt, "2026-12-18T00:06:00.000Z");
    assert.equal(cachedReader.log.length > callsAfterFresh, true);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    now = 2_000_000;
    const emptyReader = tokenReader({ code: "0x" });
    const empty = await identify(TOKEN, emptyReader, { nowMs: () => now });
    assert.equal(empty?.resolution, "no_deployed_contract");
    const emptyHit = await identify(TOKEN, emptyReader, { nowMs: () => now });
    assert.equal(emptyHit?.cached, true);
    assert.equal(emptyHit?.contractExists, false);
    now += CA_LOOKUP_EMPTY_TTL_MS;
    const emptyExpired = await identify(TOKEN, emptyReader, { nowMs: () => now });
    assert.equal(emptyExpired?.cached, false);
    assert.equal(emptyReader.log.filter((line) => line === "getCode").length, 2);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    now = 3_000_000;
    const failReader = tokenReader({ chainId: "throw" });
    const failed = await identify(TOKEN, failReader, { nowMs: () => now });
    assert.equal(failed?.resolution, "rpc_unavailable");
    const failHit = await identify(TOKEN, failReader, { nowMs: () => now });
    assert.equal(failHit?.cached, true);
    assert.equal(failHit?.contractExists, null);
    now += CA_LOOKUP_FAILURE_TTL_MS;
    const failExpired = await identify(TOKEN, failReader, { nowMs: () => now });
    assert.equal(failExpired?.cached, false);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    const envA = { ...ON, DISCOVERY_RPC_URL: "https://rpc-a.example.test" };
    const envB = { ...ON, DISCOVERY_RPC_URL: "https://rpc-b.example.test" };
    const providerReader = tokenReader();
    const firstProvider = await identify(TOKEN, providerReader, { env: envA });
    assert.equal(firstProvider?.cached, false);
    const sameProvider = await identify(TOKEN, providerReader, { env: envA });
    assert.equal(sameProvider?.cached, true);
    const changedProvider = await identify(TOKEN, providerReader, { env: envB });
    assert.equal(changedProvider?.cached, false);
    assert.equal(providerReader.log.filter((line) => line === "getCode").length, 2);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    for (let i = 0; i < CA_LOOKUP_CACHE_MAX + 5; i += 1) {
      await identify(addr(1_000 + i), tokenReader(), { clientId: `cache-${i}` });
    }
    assert.equal(lookupCacheSizeForTests() <= CA_LOOKUP_CACHE_MAX, true);
    assert.equal(lookupCacheSizeForTests(), CA_LOOKUP_CACHE_MAX);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    const timeoutFetch: ContractReaderFetch = async (_url, init) => {
      assert.equal(init.redirect, "error");
      const err = new Error("aborted");
      err.name = "TimeoutError";
      throw err;
    };
    const timed = await identify(TOKEN, createReadOnlyContractReader({
      url: "https://rpc.example.test",
      fetch: timeoutFetch,
      timeoutMs: 20,
    }));
    assert.equal(timed?.resolution, "rpc_unavailable");
    assert.equal(timed?.contractExists, null);
    assert.equal(timed?.timedOut, true);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    const limitedFetch: ContractReaderFetch = async () => new Response("rate limited", { status: 429 });
    const httpLimited = await identify(TOKEN, createReadOnlyContractReader({
      url: "https://rpc.example.test",
      fetch: limitedFetch,
    }));
    assert.equal(httpLimited?.resolution, "rpc_unavailable");
    assert.equal(httpLimited?.contractExists, null);
    assert.notEqual(presentContractSearch(httpLimited, TOKEN)?.heading, "No deployed contract");

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    const malformedFetch: ContractReaderFetch = async () => new Response("not-json", { status: 200 });
    const malformed = await identify(TOKEN, createReadOnlyContractReader({
      url: "https://rpc.example.test",
      fetch: malformedFetch,
    }));
    assert.equal(malformed?.resolution, "rpc_unavailable");
    assert.equal(malformed?.contractExists, null);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    const hugeFetch: ContractReaderFetch = async () => new Response("x".repeat(64), { status: 200 });
    const oversized = await identify(TOKEN, createReadOnlyContractReader({
      url: "https://rpc.example.test",
      fetch: hugeFetch,
      maxBodyBytes: 16,
    }));
    assert.equal(oversized?.resolution, "rpc_unavailable");
    assert.equal(oversized?.contractExists, null);

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    const POOL = `0x${"cd".repeat(32)}`;
    const QUOTE = "0x2222222222222222222222222222222222222222";
    const SEEN = new Date("2026-05-22T17:58:25.000Z");
    const indexed = await searchDiscoveryApi(TOKEN, CHAIN, {
      env: ON,
      reader: tokenReader({ chainId: "throw" }),
      index: {
        assets: [{
          id: `${CHAIN}:${TOKEN}`,
          chainId: CHAIN,
          address: TOKEN,
          normalizedAddress: TOKEN,
          name: "Example",
          symbol: "ABC",
          decimals: 18,
          totalSupply: "1000",
          firstSeenBlock: 8928n,
          firstSeenAt: SEEN,
          source: "fixture",
          metadataStatus: "RESOLVED" as const,
          metadataError: null,
        }],
        markets: [{
          id: `${CHAIN}:uniswap-v2:${POOL}`,
          chainId: CHAIN,
          marketKey: `${CHAIN}:uniswap-v2:${POOL}`,
          venueRowId: `${CHAIN}:uniswap-v2`,
          venueId: "uniswap-v2",
          poolId: POOL,
          poolAddress: null,
          baseAssetId: `${CHAIN}:${TOKEN}`,
          quoteAssetId: `${CHAIN}:${QUOTE}`,
          currency0: TOKEN,
          currency1: QUOTE,
          feeTier: 3000,
          hooks: null,
          tickSpacing: null,
          createdBlock: 8928n,
          createdAt: SEEN,
          discoveredAt: SEEN,
          status: "ACTIVE",
          classification: "OTHER_SUPPORTED_DEX",
          sqrtPriceX96: null,
          tick: null,
          liquidity: "1",
          priceQuote: null,
          priceUsd: null,
          liquidityUsd: "1000000",
          tradeCount: 1,
          buyCount: 1,
          sellCount: 0,
          lastSwapAt: SEEN,
          lastSwapBlock: 8928n,
          createdTxHash: null,
          createdLogIndex: null,
        }],
      },
      now: () => WHEN,
    });
    assert.equal(indexed.markets.length, 1);
    assert.equal(indexed.identity?.resolution, "rpc_unavailable");
    assert.equal(indexed.identity?.contractExists, null);
    assert.equal(indexed.identity?.claims.liquidityVerified, false);
    assert.equal(indexed.identity?.legitimacyProven, false);
    assert.equal(indexed.identity?.tradingEligibility, "not_assessed");

    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    const mergedOutage = await mergeDiscoverySearch(payload(), TOKEN, {
      discovery: {
        env: ON,
        reader: tokenReader({ chainId: "throw" }),
        index: { assets: [], markets: [] },
        now: () => WHEN,
      },
    });
    assert.equal(mergedOutage.identity?.resolution, "rpc_unavailable");
    assert.equal(mergedOutage.identity?.claims.liquidityVerified, false);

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
    delete process.env.DISCOVERY_CA_CHAIN_LOOKUP;
    delete process.env.DISCOVERY_RPC_URL;
    delete process.env.PAIRFI_LIVE_RPC_URL;
    delete process.env.ROBINHOOD_MAINNET_RPC_URL;
    delete process.env.REDIS_URL;
    process.env.DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW = ADMIT.DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW;
    process.env.DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW = ADMIT.DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW;
    process.env.DISCOVERY_RPC_ADMIT_MAX_CONCURRENT = ADMIT.DISCOVERY_RPC_ADMIT_MAX_CONCURRENT;
    const { GET: publicSearch } = await import("../app/api/search/route");
    const { GET: discoverySearch } = await import("../app/api/discovery/search/route");
    const request = (path: string) => new NextRequest(`https://search.example.test${path}`);

    const gatedOffPublic = await (await publicSearch(request(`/api/search?scope=terminal&q=${TOKEN}`))).json() as Record<string, unknown>;
    const gatedOffDiscovery = await (await discoverySearch(request(`/api/discovery/search?q=${TOKEN}`))).json() as Record<string, unknown>;
    assert.equal(gatedOffPublic.identity ?? null, null);
    assert.equal(gatedOffDiscovery.identity ?? null, null);
    assert.equal(rpcCalls.length, 0);

    process.env.DISCOVERY_CA_CHAIN_LOOKUP = "1";
    process.env.PAIRFI_LIVE_RPC_URL = "https://live.example.test";
    const inheritedPublic = await (await publicSearch(request(`/api/search?scope=terminal&q=${TOKEN}`))).json() as {
      identity?: { source?: string; resolution?: string };
      markets?: unknown[];
    };
    const inheritedDiscovery = await (await discoverySearch(request(`/api/discovery/search?q=${TOKEN}`))).json() as {
      identity?: { source?: string; resolution?: string };
      markets?: unknown[];
    };
    assert.equal(inheritedPublic.identity?.source, "missing_provider");
    assert.equal(inheritedDiscovery.identity?.source, "missing_provider");
    assert.equal(inheritedPublic.markets?.length, 1);
    assert.equal(inheritedDiscovery.markets?.length, 1);
    assert.equal(rpcCalls.length, 0);

    process.env.DISCOVERY_RPC_URL = "https://rpc.example.test";
    resetContractLookupGuardForTests();
    resetDiscoveryRpcAdmissionForTests();
    setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
    for (let i = 0; i < CA_LOOKUP_CLIENT_LIMIT; i += 1) {
      await identify(addr(400 + i), tokenReader(), { clientId: "direct" });
    }
    const publicThrottled = await (await publicSearch(request(`/api/search?scope=terminal&q=${addr(500)}`))).json() as {
      identity?: { limit?: string; contractExists?: boolean | null; resolution?: string };
      markets?: unknown[];
    };
    const discoveryThrottled = await (await discoverySearch(request(`/api/discovery/search?q=${addr(501)}`))).json() as {
      identity?: { limit?: string; contractExists?: boolean | null; resolution?: string };
      markets?: unknown[];
    };
    assert.equal(publicThrottled.identity?.limit, "throttled");
    assert.equal(discoveryThrottled.identity?.limit, "throttled");
    assert.equal(publicThrottled.identity?.contractExists, null);
    assert.equal(discoveryThrottled.identity?.contractExists, null);
    assert.equal(publicThrottled.identity?.resolution, "rpc_unavailable");
    assert.equal(discoveryThrottled.identity?.resolution, "rpc_unavailable");
    assert.equal(Array.isArray(publicThrottled.markets) && publicThrottled.markets.length === 1, true);
    assert.equal(Array.isArray(discoveryThrottled.markets) && discoveryThrottled.markets.length === 1, true);

    delete process.env.DISCOVERY_CA_CHAIN_LOOKUP;
    delete process.env.DISCOVERY_RPC_URL;
    delete process.env.PAIRFI_LIVE_RPC_URL;
    delete process.env.DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW;
    delete process.env.DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW;
    delete process.env.DISCOVERY_RPC_ADMIT_MAX_CONCURRENT;
    resetDiscoveryRpcAdmissionForTests();
    console.log("validate-contract-lookup-guard: ok");
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
