/**
 * Offline path from the dApp search payload to the contract notice.
 * Mocked JSON-RPC only. Does not open a socket, PostgreSQL, or a wallet.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SearchPayload } from "../lib/data/types";
import { configuredContractSearchReader, CONTRACT_SEARCH_READER_CONFIGURED, withSearchIdentity, type SearchIdentityResult } from "../lib/discovery/ca-search-integration";
import { createReadOnlyContractReader, type ContractReaderFetch } from "../lib/discovery/ca-search-reader";
import { mergeDiscoverySearch } from "../lib/home/search";
import { emptySearchCopy, liquidityClaim, presentContractSearch } from "../lib/home/search-identity";
import { resetContractLookupGuardForTests } from "../lib/discovery/ca-lookup-guard";
import {
  createSimulatedAdmissionStore,
  resetDiscoveryRpcAdmissionForTests,
  setDiscoveryRpcAdmissionStoreForTests,
} from "../lib/discovery/ca-rpc-admission";

const CHAIN = 4663;
const TOKEN = "0x1111111111111111111111111111111111111111";
const QUOTE = "0x2222222222222222222222222222222222222222";
const POOL = `0x${"cd".repeat(32)}`;
const ON = {
  DISCOVERY_CA_CHAIN_LOOKUP: "1",
  DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: "10000",
  DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: "60000",
  DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: "32",
};
const WHEN = "2026-12-18T00:00:00.000Z";
const SEEN = new Date("2026-05-22T17:58:25.000Z");
const CODE = "0x60806040";

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  const length = value.length.toString(16).padStart(64, "0");
  return `0x${(32).toString(16).padStart(64, "0")}${length}${hex}`;
}

function abiUint(value: number): string {
  return `0x${value.toString(16).padStart(64, "0")}`;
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

function indexed() {
  return {
    assets: [
      {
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
      },
      {
        id: `${CHAIN}:${QUOTE}`,
        chainId: CHAIN,
        address: QUOTE,
        normalizedAddress: QUOTE,
        name: "Quote",
        symbol: "USD",
        decimals: 18,
        totalSupply: "1000",
        firstSeenBlock: 8928n,
        firstSeenAt: SEEN,
        source: "fixture",
        metadataStatus: "RESOLVED" as const,
        metadataError: null,
      },
    ],
    markets: [
      {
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
        status: "ACTIVE" as const,
        classification: "OTHER_SUPPORTED_DEX" as const,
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
      },
    ],
  };
}

function rpcFetch(handler: (method: string, params: unknown[]) => unknown): { calls: string[]; fetch: ContractReaderFetch } {
  const calls: string[] = [];
  const fetchImpl: ContractReaderFetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { method: string; params: unknown[] };
    calls.push(body.method);
    const result = handler(body.method, body.params);
    if (result instanceof Error) throw result;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
  };
  return { calls, fetch: fetchImpl };
}

function tokenReader(code = CODE) {
  return rpcFetch((method, params) => {
    if (method === "eth_chainId") return "0x1237";
    if (method === "eth_blockNumber") return "0x22e0";
    if (method === "eth_getCode") return code;
    if (method === "eth_call") {
      const data = (params[0] as { data?: string }).data;
      if (data === "0x313ce567") return abiUint(18);
      if (data === "0x95d89b41") return abiString("ABC");
      if (data === "0x06fdde03") return abiString("Example");
    }
    throw new Error(`unexpected ${method}`);
  });
}

function readerFor(transport: { fetch: ContractReaderFetch }, timeoutMs?: number) {
  return createReadOnlyContractReader({ url: "https://rpc.example.test", fetch: transport.fetch, timeoutMs });
}

async function merged(q: string, transport: { fetch: ContractReaderFetch } | null, index?: ReturnType<typeof indexed>, env: Record<string, string> = ON) {
  return mergeDiscoverySearch(payload(), q, {
    discovery: {
      env,
      reader: transport ? readerFor(transport) : null,
      index: index ?? { assets: [], markets: [] },
      now: () => WHEN,
    },
  });
}

async function main() {
  resetContractLookupGuardForTests();
  resetDiscoveryRpcAdmissionForTests();
  setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
  assert.notEqual(process.env.DISCOVERY_CA_CHAIN_LOOKUP, "1");
  assert.equal(CONTRACT_SEARCH_READER_CONFIGURED, false);
  assert.equal(configuredContractSearchReader({}), null);
  assert.equal(configuredContractSearchReader(ON), null);
  const approvedPublic = configuredContractSearchReader({ ...ON, DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED: "1" });
  assert.equal(typeof approvedPublic?.chainId, "function");
  assert.equal(configuredContractSearchReader({ ...ON, ROBINHOOD_MAINNET_RPC_URL: "https://rpc.example.test" }), null);
  assert.equal(configuredContractSearchReader({ ...ON, PAIRFI_LIVE_RPC_URL: "https://live.example.test" }), null);
  assert.equal(configuredContractSearchReader({ ...ON, DISCOVERY_RPC_URL: "https://rpc.mainnet.chain.robinhood.com" }), null);
  const configuredPrivate = configuredContractSearchReader({ ...ON, DISCOVERY_RPC_URL: "https://rpc.example.test" });
  assert.equal(typeof configuredPrivate?.chainId, "function");

  const ui = readFileSync(new URL("../components/global-search.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../app/api/search/route.ts", import.meta.url), "utf8");
  const discoveryRoute = readFileSync(new URL("../app/api/discovery/search/route.ts", import.meta.url), "utf8");
  const readerSource = readFileSync(new URL("../lib/discovery/ca-search-reader.ts", import.meta.url), "utf8");
  assert.equal(ui.includes("presentContractSearch"), true);
  assert.equal(ui.includes("Verified liquidity"), false);
  const board = readFileSync(new URL("../components/terminal/terminal-board.tsx", import.meta.url), "utf8");
  assert.equal(board.includes("presentContractSearch"), true);
  assert.equal(board.includes("Verified liquidity"), false);
  const identityCopy = readFileSync(new URL("../lib/home/search-identity.ts", import.meta.url), "utf8");
  assert.equal(identityCopy.includes("Liquidity unverified"), true);
  assert.equal(identityCopy.includes("Liquidity unavailable"), true);
  assert.equal(identityCopy.includes("Verified liquidity"), false);
  assert.equal(route.includes("mergeDiscoverySearch"), true);
  assert.equal(route.includes("DISCOVERY_CA_CHAIN_LOOKUP"), false);
  assert.equal(route.includes("CONTRACT_SEARCH_READER_CONFIGURED"), false);
  assert.equal(discoveryRoute.includes("CONTRACT_SEARCH_READER_CONFIGURED"), false);
  assert.equal(discoveryRoute.includes("configuredContractSearchReader"), true);
  assert.equal(discoveryRoute.includes("DISCOVERY_CA_CHAIN_LOOKUP"), false);
  assert.equal(readerSource.includes("eth_sendTransaction"), false);
  assert.equal(readerSource.includes("personal_sign"), false);
  assert.equal(readerSource.includes("signTransaction"), false);
  assert.equal(readerSource.includes("withRpcRetry"), false);
  assert.equal(readerSource.includes("createPublicClient"), false);
  assert.equal(readerSource.includes('redirect: "error"'), true);

  const offTransport = tokenReader();
  const disabled = await merged(TOKEN, offTransport, { assets: [], markets: [] }, {});
  assert.equal(disabled.identity, null);
  assert.equal(disabled.tokens?.length ?? 0, 0);
  assert.equal(offTransport.calls.length, 0);
  assert.match(emptySearchCopy(TOKEN, null), /not a claim that the contract is absent/);

  const indexedTransport = tokenReader();
  const indexedHit = await merged(TOKEN, indexedTransport, indexed());
  assert.equal(indexedHit.identity?.resolution, "erc20_compatible");
  assert.equal(indexedHit.markets.length, 1);
  assert.equal(indexedHit.markets[0]?.liquidityUsd, "1000000");
  assert.equal(liquidityClaim(indexedHit.markets[0]?.liquidityUsd).label, "Liquidity unverified");
  assert.equal(indexedHit.identity?.claims.liquidityVerified, false);
  assert.equal(indexedHit.tokens?.some((token) => token.symbol === "ABC"), true);
  const indexedView = presentContractSearch(indexedHit.identity, TOKEN, indexedHit.markets);
  assert.equal(indexedView?.heading, "Identified token");
  assert.equal(indexedView?.absentFromIndex, false);
  assert.equal(indexedView?.claimsNoContract, false);
  assert.equal(indexedView?.liquidity.label, "Liquidity unverified");
  assert.equal(indexedTransport.calls.filter((method) => method === "eth_getCode").length, 1);
  assert.equal(indexedTransport.calls.length <= 6, true);

  const unindexedTransport = tokenReader();
  const unindexed = await merged(TOKEN, unindexedTransport);
  assert.equal(unindexed.markets.length, 0);
  assert.equal(unindexed.identity?.resolution, "erc20_compatible");
  assert.equal(unindexed.identity?.contractExists, true);
  assert.equal(unindexed.tokens?.length, 1);
  assert.equal(unindexed.tokens?.[0]?.symbol, "ABC");
  assert.equal(unindexed.tokens?.[0]?.marketCount, 0);
  const unindexedView = presentContractSearch(unindexed.identity, TOKEN, unindexed.markets);
  assert.equal(unindexedView?.heading, "Identified token");
  assert.equal(unindexedView?.detail, "Metadata read from the contract.");
  assert.equal(unindexedView?.absentFromIndex, true);
  assert.equal(unindexedView?.claimsNoContract, false);
  assert.equal(unindexedView?.liquidity.label, "Liquidity unavailable");
  assert.doesNotMatch(unindexedView?.detail ?? "", /does not exist/);

  const outage = rpcFetch(() => { throw new Error("socket hang up"); });
  const failed = await merged(TOKEN, outage);
  assert.equal(outage.calls.length, 1);
  assert.equal(failed.identity?.resolution, "rpc_unavailable");
  assert.equal(failed.identity?.contractExists, null);
  assert.equal(failed.tokens?.length ?? 0, 0);
  assert.equal(presentContractSearch(failed.identity, TOKEN)?.heading, "RPC unavailable");
  assert.equal(presentContractSearch(failed.identity, TOKEN)?.claimsNoContract, false);

  const missing = await merged(TOKEN, null);
  assert.equal(missing.identity?.source, "missing_provider");
  assert.equal(presentContractSearch(missing.identity, TOKEN)?.heading, "RPC unavailable");

  const partialTransport = rpcFetch((method, params) => {
    if (method === "eth_chainId") return "0x1237";
    if (method === "eth_blockNumber") return "0x22e0";
    if (method === "eth_getCode") return CODE;
    if (method === "eth_call") {
      const data = (params[0] as { data?: string }).data;
      if (data === "0x313ce567") return abiUint(18);
      return { message: "execution reverted" };
    }
    throw new Error(`unexpected ${method}`);
  });
  const partialFetch: ContractReaderFetch = async (url, init) => {
    const response = await partialTransport.fetch(url, init);
    const parsed = JSON.parse(await response.clone().text()) as { result?: { message?: string } };
    if (parsed.result && typeof parsed.result === "object" && parsed.result.message) {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: parsed.result.message } }), { status: 200 });
    }
    return response;
  };
  const partial = await merged(TOKEN, { fetch: partialFetch });
  assert.equal(partial.identity?.resolution, "partial_metadata");
  assert.equal(partial.identity?.contractExists, true);
  assert.equal(partial.identity?.metadata.decimals.status, "ok");
  assert.equal(partial.identity?.metadata.symbol.status, "reverted");
  const partialView = presentContractSearch(partial.identity, TOKEN);
  assert.equal(partialView?.heading, "Partial metadata");
  assert.equal(partialView?.symbol, null);
  assert.equal(partial.tokens?.length, 1);

  const malformedTransport = tokenReader();
  const malformed = await merged("0x1234", malformedTransport);
  assert.equal(malformedTransport.calls.length, 0);
  assert.equal(malformed.identity?.resolution, "invalid_address");
  assert.equal(presentContractSearch(malformed.identity, "0x1234")?.heading, "Invalid address");
  assert.equal(malformed.markets.length, 0);

  const poolTransport = tokenReader();
  const pool = await merged(POOL, poolTransport, indexed());
  assert.equal(poolTransport.calls.length, 0);
  assert.equal(pool.identity?.lookupKind, "v4_pool_id");
  assert.equal(pool.markets.length, 1);
  assert.equal(presentContractSearch(pool.identity, POOL, pool.markets)?.heading, "Pool id");
  assert.equal(liquidityClaim(pool.markets[0]?.liquidityUsd).state, "unverified");

  const textTransport = tokenReader();
  const text = await merged("ABC", textTransport, indexed());
  assert.equal(text.identity, null);
  assert.equal(textTransport.calls.length, 0);
  assert.equal(text.tokens?.some((token) => token.symbol === "ABC"), true);
  assert.equal(text.markets.length, 1);
  assert.equal(emptySearchCopy("ABC", null), "No results for “ABC”.");

  const absentTransport = tokenReader("0x");
  const absent = await merged(TOKEN, absentTransport);
  assert.equal(absent.identity?.resolution, "no_deployed_contract");
  assert.equal(absent.identity?.contractExists, false);
  assert.equal(absent.tokens?.length ?? 0, 0);
  const absentView = presentContractSearch(absent.identity, TOKEN);
  assert.equal(absentView?.heading, "No deployed contract");
  assert.equal(absentView?.claimsNoContract, true);

  const wrongChain = rpcFetch((method) => (method === "eth_chainId" ? "0x1" : "0x0"));
  const disagreed = await merged(TOKEN, wrongChain);
  assert.deepEqual(wrongChain.calls, ["eth_chainId"]);
  assert.equal(disagreed.identity?.contractExists, null);
  assert.notEqual(presentContractSearch(disagreed.identity, TOKEN)?.heading, "No deployed contract");

  let attempts = 0;
  const hanging: ContractReaderFetch = async (_url, init) => {
    attempts += 1;
    await new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error("test hung")), 1000);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        const err = new Error("aborted");
        err.name = "TimeoutError";
        reject(err);
      });
    });
    return new Response("");
  };
  const timed = await mergeDiscoverySearch(payload(), TOKEN, {
    discovery: {
      env: ON,
      reader: createReadOnlyContractReader({ url: "https://rpc.example.test", fetch: hanging, timeoutMs: 40 }),
      index: { assets: [], markets: [] },
      now: () => WHEN,
    },
  });
  assert.equal(attempts, 1);
  assert.equal(timed.identity?.timedOut, true);
  assert.equal(timed.identity?.resolution, "rpc_unavailable");
  assert.equal(timed.identity?.contractExists, null);

  const limited: ContractReaderFetch = async () => new Response("rate limited", { status: 429 });
  const rateLimited = await mergeDiscoverySearch(payload(), TOKEN, {
    discovery: {
      env: ON,
      reader: createReadOnlyContractReader({ url: "https://rpc.example.test", fetch: limited }),
      index: { assets: [], markets: [] },
      now: () => WHEN,
    },
  });
  assert.equal(rateLimited.identity?.resolution, "rpc_unavailable");
  assert.equal(rateLimited.identity?.contractExists, null);
  assert.notEqual(presentContractSearch(rateLimited.identity, TOKEN)?.heading, "No deployed contract");

  const huge = rpcFetch(() => "0x" + "ab".repeat(80));
  const oversized = await mergeDiscoverySearch(payload(), TOKEN, {
    discovery: {
      env: ON,
      reader: createReadOnlyContractReader({ url: "http://127.0.0.1:9", fetch: huge.fetch, maxBodyBytes: 16 }),
      index: { assets: [], markets: [] },
      now: () => WHEN,
    },
  });
  assert.equal(huge.calls.length, 1);
  assert.equal(oversized.identity?.resolution, "rpc_unavailable");
  assert.equal(oversized.identity?.contractExists, null);
  assert.notEqual(presentContractSearch(oversized.identity, TOKEN)?.heading, "No deployed contract");

  const remoteAbsence = {
    markets: [],
    identity: { resolution: "no_deployed_contract", contractExists: false } as SearchIdentityResult,
  };
  let forwardedCalls = 0;
  const forwardedReader = {
    async chainId() { forwardedCalls += 1; throw new Error("socket hang up"); },
    async blockNumber() { forwardedCalls += 1; throw new Error("socket hang up"); },
    async getCode() { forwardedCalls += 1; throw new Error("socket hang up"); },
    async call() { forwardedCalls += 1; throw new Error("socket hang up"); },
  };
  const gatedOff = await withSearchIdentity(TOKEN, CHAIN, remoteAbsence, { env: {}, reader: forwardedReader });
  assert.equal(gatedOff.identity, null);
  assert.equal(forwardedCalls, 0);

  const remoteHit = {
    markets: [{ venueId: "uniswap-v2", poolId: POOL }],
    identity: { resolution: "erc20_compatible", contractExists: true, indexedMarketCount: 1 } as SearchIdentityResult,
  };
  const reused = await withSearchIdentity(TOKEN, CHAIN, remoteHit, { env: ON, reader: forwardedReader });
  assert.equal(reused.identity?.resolution, "erc20_compatible");
  assert.equal(reused.identity?.contractExists, true);
  assert.equal(forwardedCalls, 0);

  const filled = await withSearchIdentity(TOKEN, CHAIN, { markets: [] }, { env: ON, reader: forwardedReader });
  assert.equal(filled.identity?.resolution, "rpc_unavailable");
  assert.equal(filled.identity?.contractExists, null);
  assert.equal(forwardedCalls, 1);

  console.log("validate-dapp-contract-search: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
