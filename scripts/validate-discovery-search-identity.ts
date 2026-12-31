/**
 * Offline API search identity. Injected index rows and readers only.
 * Does not open a socket, PostgreSQL, or a wallet.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CA_LOOKUP_MAX_CALLS, CA_LOOKUP_MAX_IN_FLIGHT, type ReadOnlyChainProvider } from "../lib/discovery/ca-chain-lookup";
import { CONTRACT_SEARCH_READER_CONFIGURED, configuredContractSearchReader } from "../lib/discovery/ca-search-integration";
import { searchDiscoveryApi } from "../lib/discovery/queries-local";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import { resetContractLookupGuardForTests } from "../lib/discovery/ca-lookup-guard";
import {
  createSimulatedAdmissionStore,
  resetDiscoveryRpcAdmissionForTests,
  setDiscoveryRpcAdmissionStoreForTests,
} from "../lib/discovery/ca-rpc-admission";
import type { DiscoveryAssetRecord, DiscoveryMarketRecord } from "../lib/discovery/types";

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

function admitOfflineLookups(): void {
  resetContractLookupGuardForTests();
  resetDiscoveryRpcAdmissionForTests();
  setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
}
const WHEN = "2026-12-18T00:00:00.000Z";
const SEEN = new Date("2026-05-22T17:58:25.000Z");

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  const length = value.length.toString(16).padStart(64, "0");
  const offset = (32).toString(16).padStart(64, "0");
  return `0x${offset}${length}${hex}`;
}

function abiUint(value: number): string {
  return `0x${value.toString(16).padStart(64, "0")}`;
}

const DECIMALS = "0x313ce567";
const SYMBOL = "0x95d89b41";
const NAME = "0x06fdde03";
const CODE = "0x60806040";

type Reply = string | "revert" | "throw";

function reader(spec: {
  code?: string | "throw";
  calls?: Record<string, Reply>;
  chainId?: number | "throw";
  advanceClockMs?: number;
} = {}): ReadOnlyChainProvider & { log: string[]; clock: { now: number } } {
  const log: string[] = [];
  const clock = { now: 0 };
  return {
    log,
    clock,
    async chainId() {
      log.push("chainId");
      if (spec.advanceClockMs) clock.now += spec.advanceClockMs;
      if (spec.chainId === "throw") throw new Error("socket hang up");
      return spec.chainId ?? 4663;
    },
    async blockNumber() {
      log.push("block");
      if (spec.advanceClockMs) clock.now += spec.advanceClockMs;
      return 8928;
    },
    async getCode(address, blockNumber) {
      log.push(`code:${address}@${blockNumber}`);
      if (spec.advanceClockMs) clock.now += spec.advanceClockMs;
      if (spec.code === "throw") throw new Error("socket hang up");
      return spec.code ?? CODE;
    },
    async call(tx, blockNumber) {
      log.push(`call:${tx.data}@${blockNumber}`);
      if (spec.advanceClockMs) clock.now += spec.advanceClockMs;
      const found = spec.calls?.[tx.data];
      if (found === "throw") throw new Error("socket hang up");
      if (found == null || found === "revert") throw new Error("execution reverted");
      return found;
    },
  };
}

function asset(address: string, symbol: string, name: string): DiscoveryAssetRecord {
  return {
    id: `${CHAIN}:${address.toLowerCase()}`,
    chainId: CHAIN,
    address,
    normalizedAddress: address.toLowerCase(),
    name,
    symbol,
    decimals: 18,
    totalSupply: "1000",
    firstSeenBlock: 8928n,
    firstSeenAt: SEEN,
    source: "fixture",
    metadataStatus: "RESOLVED",
    metadataError: null,
  };
}

function market(): DiscoveryMarketRecord {
  return {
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
  };
}

const tokenCalls = {
  [DECIMALS]: abiUint(18),
  [SYMBOL]: abiString("ABC"),
  [NAME]: abiString("Example"),
};

function indexed() {
  return {
    assets: [asset(TOKEN, "ABC", "Example"), asset(QUOTE, "USD", "Quote")],
    markets: [market()],
  };
}

function empty() {
  return { assets: [] as DiscoveryAssetRecord[], markets: [] as DiscoveryMarketRecord[] };
}

async function main() {
  admitOfflineLookups();
  assert.notEqual(process.env.DISCOVERY_CA_CHAIN_LOOKUP, "1");
  assert.equal(CONTRACT_SEARCH_READER_CONFIGURED, false);
  assert.equal(configuredContractSearchReader(), null);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(CA_LOOKUP_MAX_CALLS, 6);
  assert.equal(CA_LOOKUP_MAX_IN_FLIGHT, 1);
  const route = readFileSync(new URL("../app/api/discovery/search/route.ts", import.meta.url), "utf8");
  const integration = readFileSync(new URL("../lib/discovery/ca-search-integration.ts", import.meta.url), "utf8");
  assert.equal(route.includes("configuredContractSearchReader"), true);
  for (const source of [route, integration]) {
    assert.equal(source.includes("createPublicClient"), false);
    assert.equal(source.includes("fetch("), false);
    assert.equal(source.includes("http("), false);
    assert.equal(source.includes("withRpcRetry"), false);
  }

  const disabledReader = reader({ calls: tokenCalls });
  const disabled = await searchDiscoveryApi(TOKEN, CHAIN, {
    env: {},
    reader: disabledReader,
    index: empty(),
    now: () => WHEN,
    clock: () => disabledReader.clock.now,
  });
  assert.equal(disabled.identity, null);
  assert.equal(disabled.markets.length, 0);
  assert.equal(disabled.assets.length, 0);
  assert.ok(disabled.caSearch);
  assert.equal(disabled.caSearch.existenceLookup, "not_performed");
  assert.notEqual(disabled.caSearch.outcome?.code, "A");
  assert.equal(disabledReader.log.length, 0);

  admitOfflineLookups();
  const withMarket = reader({ calls: tokenCalls });
  const indexedHit = await searchDiscoveryApi(TOKEN, CHAIN, {
    env: ON,
    reader: withMarket,
    index: indexed(),
    now: () => WHEN,
    clock: () => withMarket.clock.now,
  });
  assert.equal(indexedHit.markets.length, 1);
  assert.equal(indexedHit.markets[0]?.liquidityUsd, "1000000");
  assert.equal(indexedHit.assets[0]?.symbol, "ABC");
  assert.equal(indexedHit.identity?.resolution, "erc20_compatible");
  assert.equal(indexedHit.identity?.contractExists, true);
  assert.equal(indexedHit.identity?.metadata.symbol.value, "ABC");
  assert.equal(indexedHit.identity?.indexedMarketCount, 1);
  assert.equal(indexedHit.identity?.claims.marketExistence, "index");
  assert.equal(indexedHit.identity?.claims.liquidityVerified, false);
  assert.equal(indexedHit.identity?.claims.legitimacyProven, false);
  assert.equal(indexedHit.identity?.tradingEligibility, "not_assessed");
  assert.notEqual(indexedHit.identity?.outcome.code, "A");
  assert.notEqual(indexedHit.identity?.outcome.code, "G");
  assert.ok(indexedHit.caSearch);
  assert.equal(indexedHit.caSearch.existenceLookup, "not_performed");
  assert.notEqual(indexedHit.caSearch.outcome?.code, "A");
  assert.equal(withMarket.log.filter((line) => line.startsWith("code:")).length, 1);
  assert.equal(indexedHit.identity && indexedHit.identity.calls <= CA_LOOKUP_MAX_CALLS, true);

  admitOfflineLookups();
  const bare = reader({ calls: tokenCalls });
  const unindexed = await searchDiscoveryApi(TOKEN, CHAIN, {
    env: ON,
    reader: bare,
    index: empty(),
    now: () => WHEN,
    clock: () => bare.clock.now,
  });
  assert.equal(unindexed.markets.length, 0);
  assert.equal(unindexed.assets.length, 0);
  assert.equal(unindexed.identity?.resolution, "erc20_compatible");
  assert.equal(unindexed.identity?.contractExists, true);
  assert.equal(unindexed.identity?.supportedToken, true);
  assert.equal(unindexed.identity?.metadata.decimals.value, 18);
  assert.equal(unindexed.identity?.indexedMarketCount, 0);
  assert.notEqual(unindexed.identity?.outcome.code, "A");
  assert.ok(unindexed.caSearch);
  assert.notEqual(unindexed.caSearch.outcome?.code, "A");
  assert.equal(unindexed.identity?.liquidityAssessed, false);
  assert.equal(unindexed.identity?.safetyAssessed, false);

  admitOfflineLookups();
  const outage = reader({ chainId: "throw" });
  const failed = await searchDiscoveryApi(TOKEN, CHAIN, {
    env: ON,
    reader: outage,
    index: empty(),
    now: () => WHEN,
    clock: () => outage.clock.now,
  });
  assert.equal(failed.identity?.resolution, "rpc_unavailable");
  assert.equal(failed.identity?.contractExists, null);
  assert.equal(failed.identity?.timedOut, false);
  assert.equal(failed.identity?.calls, 1);
  assert.equal(outage.log.length, 1);
  assert.notEqual(failed.identity?.outcome.code, "A");
  assert.equal(failed.markets.length, 0);

  const missing = await searchDiscoveryApi(TOKEN, CHAIN, {
    env: ON,
    reader: null,
    index: empty(),
    now: () => WHEN,
  });
  assert.equal(missing.identity?.source, "missing_provider");
  assert.equal(missing.identity?.resolution, "rpc_unavailable");
  assert.equal(missing.identity?.calls, 0);
  assert.equal(missing.identity?.contractExists, null);
  assert.notEqual(missing.identity?.outcome.code, "A");

  admitOfflineLookups();
  const partialReader = reader({ calls: { [DECIMALS]: abiUint(18), [SYMBOL]: "revert", [NAME]: "revert" } });
  const partial = await searchDiscoveryApi(TOKEN, CHAIN, {
    env: ON,
    reader: partialReader,
    index: empty(),
    now: () => WHEN,
    clock: () => partialReader.clock.now,
  });
  assert.equal(partial.identity?.resolution, "partial_metadata");
  assert.equal(partial.identity?.supportedToken, false);
  assert.equal(partial.identity?.metadata.decimals.status, "ok");
  assert.equal(partial.identity?.metadata.decimals.value, 18);
  assert.equal(partial.identity?.metadata.symbol.status, "reverted");
  assert.equal(partial.identity?.metadata.name.status, "reverted");
  assert.equal(Object.hasOwn(partial.identity?.metadata.symbol ?? {}, "value"), false);
  assert.equal(partial.identity?.contractExists, true);
  assert.notEqual(partial.identity?.outcome.code, "A");

  const malformedReader = reader({ calls: tokenCalls });
  const malformed = await searchDiscoveryApi("0x1234", CHAIN, {
    env: ON,
    reader: malformedReader,
    index: indexed(),
    now: () => WHEN,
  });
  assert.equal("queryStatus" in malformed ? malformed.queryStatus : undefined, "invalid_address");
  assert.equal(malformed.identity?.resolution, "invalid_address");
  assert.equal(malformed.identity?.lookupKind, "invalid");
  assert.equal(malformed.identity?.calls, 0);
  assert.equal(malformed.markets.length, 0);
  assert.equal(malformedReader.log.length, 0);

  const poolReader = reader({ calls: tokenCalls });
  const pool = await searchDiscoveryApi(POOL, CHAIN, {
    env: ON,
    reader: poolReader,
    index: indexed(),
    now: () => WHEN,
  });
  assert.equal(pool.markets.length, 1);
  assert.equal(pool.identity?.lookupKind, "v4_pool_id");
  assert.equal(pool.identity?.resolution, "unsupported_or_inconclusive");
  assert.equal(pool.identity?.contractExists, null);
  assert.equal(pool.identity?.calls, 0);
  assert.equal(poolReader.log.length, 0);
  assert.notEqual(pool.identity?.outcome.code, "A");

  const textReader = reader({ calls: tokenCalls });
  const text = await searchDiscoveryApi("ABC", CHAIN, {
    env: ON,
    reader: textReader,
    index: indexed(),
    now: () => WHEN,
  });
  assert.equal(text.identity, null);
  assert.equal(text.assets.some((item) => item.symbol === "ABC"), true);
  assert.equal(text.markets.length, 1);
  assert.equal(textReader.log.length, 0);

  admitOfflineLookups();
  const noCode = reader({ code: "0x" });
  const absentCode = await searchDiscoveryApi(TOKEN, CHAIN, {
    env: ON,
    reader: noCode,
    index: empty(),
    now: () => WHEN,
    clock: () => noCode.clock.now,
  });
  assert.equal(absentCode.identity?.resolution, "no_deployed_contract");
  assert.equal(absentCode.identity?.contractExists, false);
  assert.equal(absentCode.identity?.outcome.code, "A");
  assert.ok(absentCode.caSearch);
  assert.notEqual(absentCode.caSearch.outcome?.code, "A");
  assert.equal(absentCode.markets.length, 0);

  admitOfflineLookups();
  const slow = reader({ calls: tokenCalls, advanceClockMs: 300 });
  const timed = await searchDiscoveryApi(TOKEN, CHAIN, {
    env: ON,
    reader: slow,
    index: empty(),
    now: () => WHEN,
    clock: () => slow.clock.now,
  });
  assert.equal(timed.identity?.timedOut, true);
  assert.equal(timed.identity?.resolution, "rpc_unavailable");
  assert.equal(timed.identity?.contractExists, null);
  assert.equal(timed.identity?.calls, 3);
  assert.equal(slow.log.filter((line) => line.startsWith("call:")).length, 0);

  console.log("validate-discovery-search-identity: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
}).finally(() => {
  resetContractLookupGuardForTests();
  resetDiscoveryRpcAdmissionForTests();
});
