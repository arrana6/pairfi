/**
 * Offline contract identification. Readers and catalogs are injected.
 * This script does not open a socket, write a catalog, or enable lookup.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import {
  CA_LOOKUP_MAX_CALLS,
  CA_LOOKUP_TIMEOUT_MS,
  caChainLookupEnabled,
  lookupContractIdentity,
  type ContractCatalog,
  type IndexedMarketEvidence,
  type ReadOnlyChainProvider,
} from "../lib/discovery/ca-chain-lookup";
import { discoverySearchShortCircuit, planContractExistenceLookup } from "../lib/discovery/ca-search-plan";

const TOKEN = "0x1111111111111111111111111111111111111111";
const CHECKSUM = "0xABCDEF1111111111111111111111111111111111";
const POOL = `0x${"ab".repeat(32)}`;
const DECIMALS = "0x313ce567";
const SYMBOL = "0x95d89b41";
const NAME = "0x06fdde03";

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  const length = value.length.toString(16).padStart(64, "0");
  const offset = (32).toString(16).padStart(64, "0");
  return `0x${offset}${length}${hex}`;
}

function abiUint(value: number): string {
  return `0x${value.toString(16).padStart(64, "0")}`;
}

type LogReader = ReadOnlyChainProvider & { log: string[] };

function reader(code: string, calls: Record<string, string | (() => Promise<string>)> = {}): LogReader {
  const log: string[] = [];
  return {
    log,
    async chainId() {
      log.push("chainId");
      return 4663;
    },
    async blockNumber() {
      log.push("block");
      return 100;
    },
    async getCode(address) {
      log.push(`code:${address}`);
      return code;
    },
    async call(tx) {
      log.push(`call:${tx.data}`);
      const found = calls[tx.data];
      if (typeof found === "function") return found();
      if (found) return found;
      throw new Error("reverted");
    },
  };
}

function catalog(found: { assets: number; markets: IndexedMarketEvidence[] }): ContractCatalog & { reads: number; writes: number; address: string | null } {
  const state = { reads: 0, writes: 0, address: null as string | null };
  const api = {
    async findIndexed(address: string) {
      state.reads += 1;
      state.address = address;
      return found;
    },
  };
  return new Proxy(api, {
    get(target, prop) {
      if (prop === "findIndexed") return target.findIndexed;
      if (prop === "reads") return state.reads;
      if (prop === "writes") return state.writes;
      if (prop === "address") return state.address;
      if (prop === "then") return undefined;
      state.writes += 1;
      throw new Error(`catalog write ${String(prop)}`);
    },
  }) as unknown as ContractCatalog & { reads: number; writes: number; address: string | null };
}

const tokenCode = "0x60806040";
const tokenCalls = {
  [DECIMALS]: abiUint(18),
  [SYMBOL]: abiString("ABC"),
  [NAME]: abiString("Example"),
};
const indexedMarket: IndexedMarketEvidence = { venue: "uniswap-v3", poolId: POOL };

async function main() {
  assert.notEqual(process.env.DISCOVERY_CA_CHAIN_LOOKUP, "1");
  assert.equal(caChainLookupEnabled({}), false);
  assert.equal(caChainLookupEnabled({ DISCOVERY_CA_CHAIN_LOOKUP: "1 " }), false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(CA_LOOKUP_MAX_CALLS, 6);
  assert.equal(CA_LOOKUP_TIMEOUT_MS, 800);
  const source = readFileSync(new URL("../lib/discovery/ca-chain-lookup.ts", import.meta.url), "utf8");
  assert.equal(source.includes("createPublicClient"), false);
  assert.equal(source.includes("http("), false);

  const indexedReader = reader(tokenCode, tokenCalls);
  const indexedCatalog = catalog({ assets: 1, markets: [indexedMarket] });
  const indexed = await lookupContractIdentity({
    query: CHECKSUM,
    catalog: indexedCatalog,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: indexedReader,
  });
  assert.equal(indexed.evidence, "indexed");
  assert.equal(indexed.calls, 0);
  assert.equal(indexed.legitimacyProven, false);
  assert.equal(indexed.writes, 0);
  assert.equal(indexedReader.log.length, 0);
  assert.equal(indexedCatalog.address, CHECKSUM.toLowerCase());
  assert.equal(indexedCatalog.writes, 0);

  const identifiedCatalog = catalog({ assets: 0, markets: [] });
  const identifiedReader = reader(tokenCode, tokenCalls);
  const identified = await lookupContractIdentity({
    query: TOKEN,
    catalog: identifiedCatalog,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: identifiedReader,
  });
  assert.equal(identified.evidence, "identified_unindexed");
  assert.equal(identified.contractExists, true);
  assert.equal(identified.supportedToken, true);
  assert.equal(identified.legitimacyProven, false);
  assert.equal(identified.outcome.code, "UNVERIFIED");
  assert.equal(identified.calls <= 6, true);
  assert.equal(identifiedReader.log.filter((line) => line.startsWith("code:")).length, 1);
  assert.equal(identifiedCatalog.writes, 0);

  const bareCatalog = catalog({ assets: 0, markets: [] });
  const bare = await lookupContractIdentity({
    query: TOKEN,
    catalog: bareCatalog,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: reader(tokenCode, { [DECIMALS]: abiUint(18) }),
  });
  assert.equal(bare.evidence, "code_without_metadata");
  assert.equal(bare.contractExists, true);
  assert.equal(bare.supportedToken, false);
  assert.equal(bare.metadataStatus, "not_a_token_interface");
  assert.equal(bare.legitimacyProven, false);

  const emptyCatalog = catalog({ assets: 0, markets: [] });
  const empty = await lookupContractIdentity({
    query: TOKEN,
    catalog: emptyCatalog,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: reader("0x"),
  });
  assert.equal(empty.evidence, "no_code");
  assert.equal(empty.contractExists, false);
  assert.equal(empty.outcome.code, "A");

  const proxyCode = `0x363d3d373d3d3d363d73${TOKEN.slice(2)}5af43d82803e903d91602b57fd5bf3`;
  const proxyCatalog = catalog({ assets: 0, markets: [] });
  const proxy = await lookupContractIdentity({
    query: TOKEN,
    catalog: proxyCatalog,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: reader(proxyCode, tokenCalls),
  });
  assert.equal(proxy.evidence, "proxy_incomplete");
  assert.equal(proxy.proxySuspected, true);
  assert.equal(proxy.implementation, null);
  assert.equal(proxy.legitimacyProven, false);
  assert.equal(proxyReaderCalls(proxy.calls), true);

  const hung: ReadOnlyChainProvider = {
    chainId: () => new Promise(() => {}),
    blockNumber: async () => 1,
    getCode: async () => "0x",
    call: async () => "0x",
  };
  const timed = await lookupContractIdentity({
    query: TOKEN,
    catalog: catalog({ assets: 0, markets: [] }),
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: hung,
  });
  assert.equal(timed.evidence, "unavailable");
  assert.equal(timed.timedOut, true);
  assert.equal(timed.contractExists, null);
  assert.equal(timed.outcome.code, "UNVERIFIED");
  assert.match(timed.outcome.reason, /not case A/i);
  assert.equal(timed.calls, 1);

  const foreign = catalog({ assets: 1, markets: [indexedMarket] });
  const wrong = await lookupContractIdentity({
    query: TOKEN,
    requestedChainId: 46630,
    catalog: foreign,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: reader(tokenCode, tokenCalls),
  });
  assert.equal(wrong.evidence, "wrong_chain");
  assert.equal(wrong.lookupKind, "wrong_chain");
  assert.equal(wrong.calls, 0);
  assert.equal(foreign.reads, 0);
  const native = discoverySearchShortCircuit({ q: TOKEN, chainId: 46630 });
  assert.equal(native?.markets.length, 0);
  assert.equal(native?.assets.length, 0);
  assert.equal(native?.caSearch.chainRole, "native_testnet");
  const dotted = await lookupContractIdentity({
    query: TOKEN,
    requestedChainId: "4663.0",
    catalog: foreign,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: reader(tokenCode, tokenCalls),
  });
  assert.equal(dotted.evidence, "wrong_chain");
  assert.equal(foreign.reads, 0);

  const poolReader = reader(tokenCode, tokenCalls);
  const poolCatalog = catalog({ assets: 1, markets: [indexedMarket] });
  const pool = await lookupContractIdentity({
    query: POOL,
    catalog: poolCatalog,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: poolReader,
  });
  assert.equal(pool.evidence, "v4_pool_id");
  assert.equal(pool.lookupKind, "v4_pool_id");
  assert.equal(pool.calls, 0);
  assert.equal(poolReader.log.length, 0);
  assert.equal(poolCatalog.reads, 0);

  const invalidCatalog = catalog({ assets: 1, markets: [indexedMarket] });
  const invalid = await lookupContractIdentity({
    query: "0x1234",
    catalog: invalidCatalog,
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
    reader: reader(tokenCode, tokenCalls),
  });
  assert.equal(invalid.evidence, "invalid");
  assert.equal(invalid.lookupKind, "invalid");
  assert.equal(invalid.calls, 0);
  assert.equal(invalidCatalog.reads, 0);
  const blocked = discoverySearchShortCircuit({ q: "0x1234", chainId: 4663 });
  assert.equal(blocked?.queryStatus, "invalid_address");

  let disabledCalls = 0;
  const disabledReader: ReadOnlyChainProvider = {
    chainId: async () => {
      disabledCalls += 1;
      return 4663;
    },
    blockNumber: async () => {
      disabledCalls += 1;
      return 1;
    },
    getCode: async () => {
      disabledCalls += 1;
      return tokenCode;
    },
    call: async () => {
      disabledCalls += 1;
      return "0x";
    },
  };
  const disabled = await lookupContractIdentity({
    query: TOKEN,
    catalog: catalog({ assets: 0, markets: [] }),
    env: { DISCOVERY_CA_CHAIN_LOOKUP: "1 " },
    reader: disabledReader,
  });
  assert.equal(disabled.evidence, "disabled");
  assert.equal(disabled.calls, 0);
  assert.equal(disabledCalls, 0);
  const omitted = await lookupContractIdentity({
    query: CHECKSUM,
    catalog: catalog({ assets: 0, markets: [] }),
    env: {},
  });
  assert.equal(omitted.calls, 0);
  assert.equal(omitted.evidence, "disabled");

  const quiet = catalog({ assets: 0, markets: [] });
  const untouched = await lookupContractIdentity({
    query: TOKEN,
    catalog: quiet,
    env: {},
  });
  assert.equal(untouched.writes, 0);
  assert.equal(quiet.writes, 0);
  assert.equal(quiet.reads, 1);

  const plan = planContractExistenceLookup(TOKEN);
  assert.equal(plan?.execute, false);
  assert.equal(plan?.chainId, 4663);
  assert.equal(plan?.method, "eth_getCode");

  console.log("validate-discovery-identity: ok");
}

function proxyReaderCalls(calls: number): boolean {
  return calls > 0 && calls <= 6;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
