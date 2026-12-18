/**
 * Offline Robinhood Chain (4663) contract identification.
 * Replays fixtures/discovery/contract-identification/robinhood-4663.json.
 * Does not open a socket, a database, or a wallet.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CA_LOOKUP_MAX_CALLS,
  CA_LOOKUP_MAX_CODE_BYTES,
  CA_LOOKUP_MAX_IN_FLIGHT,
  CA_LOOKUP_MAX_RETURN_BYTES,
  CA_LOOKUP_TIMEOUT_MS,
  CONTRACT_ADDRESS_SEARCH_WIRING,
  caChainLookupEnabled,
  identifyContract,
  lookupContractIdentity,
  type ReadOnlyChainProvider,
} from "../lib/discovery/ca-chain-lookup";
import { CONTRACT_SEARCH_READER_CONFIGURED, configuredContractSearchReader } from "../lib/discovery/ca-search-integration";
import { annotateIndexedSearch, discoverySearchShortCircuit } from "../lib/discovery/ca-search-plan";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";

const TOKEN = "0x1111111111111111111111111111111111111111";
const DECIMALS = "0x313ce567";
const SYMBOL = "0x95d89b41";
const NAME = "0x06fdde03";

type CallReply = string | "revert" | "throw";

type FixtureReader = {
  chainId: number | string | "throw";
  blockNumber: number | string | "throw";
  code: string | "throw" | "oversized";
  calls?: Record<string, CallReply>;
  advanceClockMs?: number;
};

type FixtureCase = {
  id: string;
  query: string;
  requestedChainId?: number | string | null;
  enabled?: boolean;
  omitProvider?: boolean;
  indexedMarkets?: { venue: string; poolId: string }[];
  chainObservations?: {
    supportedPoolOnChain?: boolean | null;
    unsupportedPoolOnChain?: boolean | null;
    protocolCoverage?: "none" | "known_factories_only" | "exhaustive";
    priceVerified?: boolean;
    liquidityVerified?: boolean;
  };
  reader?: FixtureReader;
  expect: {
    resolution: string;
    contractExists: boolean | null;
    supportedToken: boolean | null;
    lookupKind: string;
    outcomeCode?: string;
    outcomeNot?: string[];
    timedOut?: boolean;
    disagreement?: boolean;
    proxySuspected?: boolean;
    calls?: number;
    getCodeCalls?: number;
    callCount?: number;
    block?: number;
    metadataStatus?: string;
    metadata?: { decimals: string; symbol: string; name: string };
    values?: { decimals?: number; symbol?: string; name?: string };
    absentValues?: Array<"decimals" | "symbol" | "name">;
    normalizedCodeAddress?: string;
    legitimacyProven: false;
    liquidityAssessed: false;
    safetyAssessed: false;
    tradingEligibility: "not_assessed";
  };
};

type FixtureFile = {
  chainId: number;
  selectors: { decimals: string; symbol: string; name: string };
  bounds: { timeoutMs: number; maxCalls: number; maxInFlight: number; maxCodeBytes: number; maxReturnBytes: number };
  cases: FixtureCase[];
};

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  const length = value.length.toString(16).padStart(64, "0");
  const offset = (32).toString(16).padStart(64, "0");
  return `0x${offset}${length}${hex}`;
}

function abiUint(value: number): string {
  return `0x${value.toString(16).padStart(64, "0")}`;
}

function oversizedCode(): string {
  return `0x${"60".repeat(CA_LOOKUP_MAX_CODE_BYTES + 1)}`;
}

function replay(spec: FixtureReader): ReadOnlyChainProvider & { log: string[]; clock: { now: number } } {
  const log: string[] = [];
  const clock = { now: 0 };
  const reader = {
    log,
    clock,
    async chainId() {
      log.push("chainId");
      if (spec.advanceClockMs) clock.now += spec.advanceClockMs;
      if (spec.chainId === "throw") throw new Error("socket hang up");
      return spec.chainId as number;
    },
    async blockNumber() {
      log.push("block");
      if (spec.advanceClockMs) clock.now += spec.advanceClockMs;
      if (spec.blockNumber === "throw") throw new Error("socket hang up");
      return spec.blockNumber as number;
    },
    async getCode(address: string, blockNumber: number) {
      log.push(`code:${address}@${blockNumber}`);
      if (spec.advanceClockMs) clock.now += spec.advanceClockMs;
      if (spec.code === "throw") throw new Error("socket hang up");
      if (spec.code === "oversized") return oversizedCode();
      return spec.code;
    },
    async call(tx: { to: string; data: string }, blockNumber: number) {
      log.push(`call:${tx.data}@${blockNumber}`);
      if (spec.advanceClockMs) clock.now += spec.advanceClockMs;
      const found = spec.calls?.[tx.data];
      if (found === "throw") throw new Error("socket hang up");
      if (found == null || found === "revert") throw new Error("execution reverted");
      return found;
    },
  };
  return reader;
}

function assertCase(item: FixtureCase, result: Awaited<ReturnType<typeof identifyContract>>, log: string[]) {
  const expected = item.expect;
  assert.equal(result.resolution, expected.resolution, item.id);
  assert.equal(result.contractExists, expected.contractExists, item.id);
  assert.equal(result.supportedToken, expected.supportedToken, item.id);
  assert.equal(result.lookupKind, expected.lookupKind, item.id);
  assert.equal(result.legitimacyProven, false, item.id);
  assert.equal(result.liquidityAssessed, false, item.id);
  assert.equal(result.safetyAssessed, false, item.id);
  assert.equal(result.tradingEligibility, "not_assessed", item.id);
  assert.equal(result.timedOut, expected.timedOut === true, item.id);
  assert.equal(result.disagreement, expected.disagreement === true, item.id);
  assert.equal(result.proxySuspected, expected.proxySuspected === true, item.id);
  assert.equal(result.calls <= CA_LOOKUP_MAX_CALLS, true, item.id);
  if (expected.outcomeCode) assert.equal(result.outcome.code, expected.outcomeCode, `${item.id} ${result.outcome.reason}`);
  for (const banned of expected.outcomeNot ?? []) {
    assert.notEqual(result.outcome.code, banned, item.id);
  }
  if (expected.calls != null) assert.equal(result.calls, expected.calls, item.id);
  if (expected.metadataStatus) assert.equal(result.metadataStatus, expected.metadataStatus, item.id);
  if (expected.metadata) {
    assert.equal(result.metadata.decimals.status, expected.metadata.decimals, item.id);
    assert.equal(result.metadata.symbol.status, expected.metadata.symbol, item.id);
    assert.equal(result.metadata.name.status, expected.metadata.name, item.id);
  }
  if (expected.values?.decimals != null) assert.equal(result.metadata.decimals.value, expected.values.decimals, item.id);
  if (expected.values?.symbol != null) assert.equal(result.metadata.symbol.value, expected.values.symbol, item.id);
  if (expected.values?.name != null) assert.equal(result.metadata.name.value, expected.values.name, item.id);
  for (const key of expected.absentValues ?? []) {
    assert.equal(Object.hasOwn(result.metadata[key], "value"), false, `${item.id} ${key}`);
  }
  const codeLines = log.filter((line) => line.startsWith("code:"));
  const callLines = log.filter((line) => line.startsWith("call:"));
  if (expected.getCodeCalls != null) assert.equal(codeLines.length, expected.getCodeCalls, item.id);
  if (expected.callCount != null) assert.equal(callLines.length, expected.callCount, item.id);
  if (expected.normalizedCodeAddress) {
    assert.equal(codeLines.some((line) => line.startsWith(`code:${expected.normalizedCodeAddress}@`)), true, item.id);
  }
  if (expected.block != null) {
    assert.equal(codeLines.every((line) => line.endsWith(`@${expected.block}`)), true, item.id);
    assert.equal(callLines.every((line) => line.endsWith(`@${expected.block}`)), true, item.id);
  }
  if (expected.lookupKind === "v4_pool_id") assert.equal(log.length, 0, item.id);
}

async function replayFixtures(doc: FixtureFile) {
  assert.equal(doc.chainId, 4663);
  assert.equal(doc.selectors.decimals, DECIMALS);
  assert.equal(doc.selectors.symbol, SYMBOL);
  assert.equal(doc.selectors.name, NAME);
  assert.deepEqual(doc.bounds, {
    timeoutMs: CA_LOOKUP_TIMEOUT_MS,
    maxCalls: CA_LOOKUP_MAX_CALLS,
    maxInFlight: CA_LOOKUP_MAX_IN_FLIGHT,
    maxCodeBytes: CA_LOOKUP_MAX_CODE_BYTES,
    maxReturnBytes: CA_LOOKUP_MAX_RETURN_BYTES,
  });
  const oversized = doc.cases.find((item) => item.id === "partial-oversized-return");
  const huge = oversized?.reader?.calls?.[SYMBOL];
  assert.equal(typeof huge, "string");
  assert.equal(((huge?.length ?? 2) - 2) / 2 > CA_LOOKUP_MAX_RETURN_BYTES, true);
  const seen = new Set<string>();
  for (const item of doc.cases) {
    assert.equal(seen.has(item.id), false, item.id);
    seen.add(item.id);
    const played = item.reader ? replay(item.reader) : null;
    const result = await identifyContract({
      query: item.query,
      requestedChainId: item.requestedChainId,
      provider: item.omitProvider ? null : played,
      env: item.enabled === false ? {} : { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
      indexedMarkets: item.indexedMarkets,
      chainObservations: item.chainObservations,
      now: () => "2026-12-18T00:00:00.000Z",
      clock: played ? () => played.clock.now : () => 0,
    });
    assertCase(item, result, played?.log ?? []);
    if (item.id === "missing-provider") assert.equal(result.source, "missing_provider");
    if (item.id === "disabled") assert.equal(result.source, "disabled");
    if (item.id === "erc20-abi-string") assert.equal(result.source, "injected_provider");
  }
  assert.equal(seen.size >= 30, true);
}

async function searchGap() {
  assert.equal(CONTRACT_ADDRESS_SEARCH_WIRING.status, "injected");
  assert.equal(CONTRACT_ADDRESS_SEARCH_WIRING.existenceLookup, "not_performed");
  assert.equal(CONTRACT_ADDRESS_SEARCH_WIRING.adapter, "identifyContract");
  assert.equal(CONTRACT_ADDRESS_SEARCH_WIRING.catalogAdapter, "lookupContractIdentity");
  assert.equal(CONTRACT_ADDRESS_SEARCH_WIRING.readerConfigured, false);
  assert.equal(CONTRACT_ADDRESS_SEARCH_WIRING.productionActivation, "not_approved");
  assert.equal(CONTRACT_SEARCH_READER_CONFIGURED, false);
  assert.equal(configuredContractSearchReader(), null);
  const root = new URL("../", import.meta.url);
  const route = readFileSync(new URL("app/api/discovery/search/route.ts", root), "utf8");
  const local = readFileSync(new URL("lib/discovery/queries-local.ts", root), "utf8");
  const integration = readFileSync(new URL("lib/discovery/ca-search-integration.ts", root), "utf8");
  const home = readFileSync(new URL("lib/home/search.ts", root), "utf8");
  const adapter = readFileSync(new URL("lib/discovery/ca-chain-lookup.ts", root), "utf8");
  assert.equal(route.includes("configuredContractSearchReader"), true);
  assert.equal(route.includes("createPublicClient"), false);
  assert.equal(route.includes("fetch("), false);
  assert.equal(route.includes("http("), false);
  assert.equal(local.includes("withRpcRetry"), false);
  assert.equal(integration.includes("createPublicClient"), false);
  assert.equal(integration.includes("withRpcRetry"), false);
  assert.equal(integration.includes("fetch("), false);
  assert.equal(integration.includes("http("), false);
  assert.equal(home.includes("ca-chain-lookup"), false);
  assert.equal(adapter.includes("createPublicClient"), false);
  assert.equal(adapter.includes("http("), false);
  assert.equal(adapter.includes("fetch("), false);
  const annotated = annotateIndexedSearch({ assets: [], markets: [] }, { q: TOKEN, chainId: 4663 });
  assert.equal(annotated.caSearch.existenceLookup, "not_performed");
  assert.equal(annotated.caSearch.noPoolClaim, false);
  assert.equal(annotated.caSearch.onchainPlan?.execute, false);
  assert.notEqual(annotated.caSearch.outcome?.code, "A");
  assert.equal(annotated.caSearch.outcome?.code, "UNVERIFIED");
  const blocked = discoverySearchShortCircuit({ q: "0x1234", chainId: 4663 });
  assert.equal(blocked?.queryStatus, "invalid_address");
  assert.notEqual(blocked?.caSearch.outcome?.code, "A");
}

async function lookupPaths() {
  let explosions = 0;
  const exploding: ReadOnlyChainProvider = {
    async chainId() {
      explosions += 1;
      throw new Error("socket hang up");
    },
    async blockNumber() {
      explosions += 1;
      throw new Error("socket hang up");
    },
    async getCode() {
      explosions += 1;
      throw new Error("socket hang up");
    },
    async call() {
      explosions += 1;
      throw new Error("socket hang up");
    },
  };
  const absent = await lookupContractIdentity({
    query: TOKEN,
    catalog: { async findIndexed() { return { assets: 0, markets: [] }; } },
    env: {},
    reader: exploding,
    now: () => "2026-12-18T00:00:00.000Z",
  });
  assert.equal(absent.resolution, "not_read");
  assert.equal(absent.contractExists, null);
  assert.equal(absent.standing, "disabled");
  assert.notEqual(absent.outcome.code, "A");
  assert.equal(absent.calls, 0);
  assert.equal(explosions, 0);
  assert.equal(absent.liquidityAssessed, false);
  assert.equal(absent.tradingEligibility, "not_assessed");

  const emptyReader = replay({ chainId: 4663, blockNumber: 8928, code: "0x" });
  const empty = await lookupContractIdentity({
    query: TOKEN,
    catalog: { async findIndexed() { return { assets: 0, markets: [] }; } },
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: emptyReader,
    now: () => "2026-12-18T00:00:00.000Z",
    clock: () => emptyReader.clock.now,
  });
  assert.equal(empty.resolution, "no_deployed_contract");
  assert.equal(empty.evidence, "no_code");
  assert.equal(empty.outcome.code, "A");
  assert.equal(empty.contractExists, false);

  const tokenReader = replay({
    chainId: 4663,
    blockNumber: 8928,
    code: "0x60806040",
    calls: {
      [DECIMALS]: abiUint(18),
      [SYMBOL]: abiString("ABC"),
      [NAME]: abiString("Example"),
    },
  });
  const identified = await lookupContractIdentity({
    query: "0xABCDEF1111111111111111111111111111111111",
    catalog: { async findIndexed() { return { assets: 0, markets: [] }; } },
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: tokenReader,
    now: () => "2026-12-18T00:00:00.000Z",
    clock: () => tokenReader.clock.now,
  });
  assert.equal(identified.resolution, "erc20_compatible");
  assert.equal(identified.evidence, "identified_unindexed");
  assert.equal(identified.standing, "unindexed_contract");
  assert.equal(identified.contractExists, true);
  assert.notEqual(identified.outcome.code, "A");
  assert.notEqual(identified.outcome.code, "G");
  assert.equal(identified.writes, 0);
  assert.equal(identified.implementation, null);
  assert.equal(tokenReader.log.some((line) => line.startsWith("code:0xabcdef1111111111111111111111111111111111@")), true);

  const partialReader = replay({
    chainId: 4663,
    blockNumber: 8928,
    code: "0x60806040",
    calls: { [DECIMALS]: abiUint(18), [SYMBOL]: "revert", [NAME]: "revert" },
  });
  const partial = await lookupContractIdentity({
    query: TOKEN,
    catalog: { async findIndexed() { return { assets: 0, markets: [] }; } },
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: partialReader,
    now: () => "2026-12-18T00:00:00.000Z",
    clock: () => partialReader.clock.now,
  });
  assert.equal(partial.resolution, "partial_metadata");
  assert.equal(partial.evidence, "code_without_metadata");
  assert.equal(partial.standing, "non_token");
  assert.equal(partial.metadata.decimals.status, "ok");
  assert.equal(partial.metadata.symbol.status, "reverted");
  assert.equal(Object.hasOwn(partial.metadata.symbol, "value"), false);

  const proxyCode = `0x363d3d373d3d3d363d73${TOKEN.slice(2)}5af43d82803e903d91602b57fd5bf3`;
  const proxyReader = replay({
    chainId: 4663,
    blockNumber: 8928,
    code: proxyCode,
    calls: {
      [DECIMALS]: abiUint(18),
      [SYMBOL]: abiString("ABC"),
      [NAME]: abiString("Example"),
    },
  });
  const proxy = await lookupContractIdentity({
    query: TOKEN,
    catalog: { async findIndexed() { return { assets: 0, markets: [] }; } },
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: proxyReader,
    now: () => "2026-12-18T00:00:00.000Z",
    clock: () => proxyReader.clock.now,
  });
  assert.equal(proxy.evidence, "proxy_incomplete");
  assert.equal(proxy.resolution, "erc20_compatible");
  assert.equal(proxy.proxySuspected, true);
  assert.equal(proxy.implementation, null);
  assert.equal(proxy.legitimacyProven, false);
  assert.equal(proxy.tradingEligibility, "not_assessed");

  const pool = `0x${"ab".repeat(32)}`;
  const poolReader = replay({ chainId: 4663, blockNumber: 1, code: "0x60806040" });
  const poolResult = await lookupContractIdentity({
    query: pool,
    catalog: { async findIndexed() { throw new Error("index read"); } },
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: poolReader,
    now: () => "2026-12-18T00:00:00.000Z",
  });
  assert.equal(poolResult.lookupKind, "v4_pool_id");
  assert.equal(poolResult.resolution, "unsupported_or_inconclusive");
  assert.equal(poolResult.calls, 0);
  assert.equal(poolReader.log.length, 0);
  assert.equal(poolResult.contractExists, null);
}

async function main() {
  assert.notEqual(process.env.DISCOVERY_CA_CHAIN_LOOKUP, "1");
  assert.equal(caChainLookupEnabled({}), false);
  assert.equal(caChainLookupEnabled({ DISCOVERY_CA_CHAIN_LOOKUP: "1 " }), false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(CA_LOOKUP_MAX_IN_FLIGHT, 1);
  const doc = JSON.parse(readFileSync(new URL("../fixtures/discovery/contract-identification/robinhood-4663.json", import.meta.url), "utf8")) as FixtureFile;
  await replayFixtures(doc);
  await searchGap();
  await lookupPaths();
  console.log("validate-contract-identification: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
