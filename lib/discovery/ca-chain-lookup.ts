/**
 * Bounded, read-only contract identification.
 *
 * Disabled unless DISCOVERY_CA_CHAIN_LOOKUP is exactly "1". The Discovery
 * search route does not construct a provider, so production search stays on
 * the index annotation. This module never opens a socket by itself: the
 * caller injects a reader. A missing index row is not case A.
 *
 * Symbol, name, and decimals do not prove a market. A 32-byte V4 pool id is
 * not sent to eth_getCode. Known-factory silence is not case C.
 */
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { classifyCaSearch, type CaSearchClassification } from "@/lib/discovery/ca-search-outcomes";
import { parseDiscoverySearchChain } from "@/lib/discovery/ca-search-plan";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";

export const CA_LOOKUP_TIMEOUT_MS = 800;
export const CA_LOOKUP_MAX_CALLS = 6;
export const CA_LOOKUP_MAX_IN_FLIGHT = 1;
export const CA_LOOKUP_MAX_CODE_BYTES = 24_576;
export const SUPPORTED_INDEX_VENUES = ["uniswap-v2", "uniswap-v3", "uniswap-v4"] as const;

const DECIMALS_SELECTOR = "0x313ce567";
const SYMBOL_SELECTOR = "0x95d89b41";
const NAME_SELECTOR = "0x06fdde03";
const MINIMAL_PROXY_PREFIX = "363d3d373d3d3d363d73";
const EIP1967_SLOT = "360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

export type ChainCall = { to: string; data: string };

export type ReadOnlyChainProvider = {
  chainId(): Promise<number>;
  blockNumber(): Promise<number>;
  getCode(address: string, blockNumber: number): Promise<string>;
  call(tx: ChainCall, blockNumber: number): Promise<string>;
};

export type IndexedMarketEvidence = {
  venue: string;
  poolId: string;
};

export type ChainObservation = {
  supportedPoolOnChain?: boolean | null;
  unsupportedPoolOnChain?: boolean | null;
  protocolCoverage?: "none" | "known_factories_only" | "exhaustive";
  priceVerified?: boolean;
  liquidityVerified?: boolean;
};

export type LookupEnv = { [name: string]: string | undefined };

export type IdentifyContractInput = {
  query: string;
  requestedChainId?: number | string | null;
  provider?: ReadOnlyChainProvider | null;
  env?: LookupEnv;
  indexedMarkets?: readonly IndexedMarketEvidence[];
  truncated?: boolean;
  /** Facts this provider cannot invent. Tests and a future coverage worker pass them. */
  chainObservations?: ChainObservation;
  now?: () => string;
  /** Test clock for the shared lookup deadline. Production uses Date.now. */
  clock?: () => number;
};

export type MetadataField = { status: "ok" | "missing" | "reverted" | "malformed"; value?: string | number };

export type ContractIdentification = {
  enabled: boolean;
  calls: number;
  timedOut: boolean;
  disagreement: boolean;
  lookupKind: "address" | "v4_pool_id" | "invalid" | "wrong_chain";
  contractExists: boolean | null;
  supportedToken: boolean | null;
  proxySuspected: boolean;
  metadata: { decimals: MetadataField; symbol: MetadataField; name: MetadataField };
  metadataStatus: "not_read" | "token_interface" | "nonstandard" | "not_a_token_interface";
  legitimacyProven: false;
  observedBlock: number | null;
  observedAt: string | null;
  indexedMarketCount: number;
  truncated: boolean;
  source: "disabled" | "missing_provider" | "injected_provider" | "index_only";
  outcome: CaSearchClassification;
};

export function caChainLookupEnabled(env: LookupEnv = process.env): boolean {
  return env.DISCOVERY_CA_CHAIN_LOOKUP === "1";
}

class Budget {
  calls = 0;
  inFlight = 0;
  private readonly started: number;

  /** One deadline for every sequential call. It does not reset per call. */
  constructor(private readonly timeoutMs: number, private readonly clock: () => number = Date.now) {
    this.started = clock();
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.calls >= CA_LOOKUP_MAX_CALLS) throw new Error("request budget exhausted");
    if (this.inFlight >= CA_LOOKUP_MAX_IN_FLIGHT) throw new Error("concurrency limit");
    const remaining = this.timeoutMs - (this.clock() - this.started);
    if (remaining <= 0) throw new Error("rpc timeout");
    this.calls += 1;
    this.inFlight += 1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        work(),
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => reject(new Error("rpc timeout")), remaining);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      this.inFlight -= 1;
    }
  }
}

function isAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

function isV4PoolId(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value);
}

function emptyCode(code: string): boolean {
  return /^0x0*$/i.test(code);
}

function proxySuspected(code: string): boolean {
  const body = code.slice(2).toLowerCase();
  return body.startsWith(MINIMAL_PROXY_PREFIX) || body.includes(EIP1967_SLOT);
}

function hexWord(data: string, index: number): bigint | null {
  const body = data.startsWith("0x") ? data.slice(2) : data;
  const slice = body.slice(index * 64, (index + 1) * 64);
  if (!/^[0-9a-fA-F]{64}$/.test(slice)) return null;
  return BigInt(`0x${slice}`);
}

function decodeString(data: string): { ok: true; value: string; standard: boolean } | { ok: false } {
  if (!/^0x[0-9a-fA-F]*$/.test(data) || data === "0x") return { ok: false };
  const offset = hexWord(data, 0);
  if (offset === 32n) {
    const length = hexWord(data, 1);
    if (length == null || length < 0n || length > 64n) return { ok: false };
    const start = 2 + 128;
    const hex = data.slice(start, start + Number(length) * 2);
    if (hex.length !== Number(length) * 2) return { ok: false };
    const value = Buffer.from(hex, "hex").toString("utf8");
    if (/[\u0000-\u001f]/.test(value)) return { ok: false };
    return { ok: true, value, standard: true };
  }
  const word = data.slice(2);
  if (!/^[0-9a-fA-F]{64}$/.test(word)) return { ok: false };
  const bytes = Buffer.from(word, "hex");
  const end = bytes.indexOf(0);
  const text = (end === -1 ? bytes : bytes.subarray(0, end)).toString("utf8");
  if (!text || /[\u0000-\u001f]/.test(text)) return { ok: false };
  return { ok: true, value: text, standard: false };
}

function decodeDecimals(data: string): { ok: true; value: number } | { ok: false } {
  const word = hexWord(data, 0);
  if (word == null || word > 36n) return { ok: false };
  return { ok: true, value: Number(word) };
}

function blank(status: MetadataField["status"]): MetadataField {
  return { status };
}

export type ContractClass = "erc20_like" | "proxy_incomplete" | "non_token" | "unknown";

/** Classify from code and metadata already in hand. This does not call a provider. */
export function classifyContractEvidence(input: {
  code: string | null;
  decimals?: string | null;
  symbol?: string | null;
  name?: string | null;
}): {
  classification: ContractClass;
  metadataStatus: ContractIdentification["metadataStatus"];
  proxySuspected: boolean;
  legitimacyProven: false;
  verificationState: "unverified";
  tradable: false;
} {
  const unread = {
    classification: "unknown" as const,
    metadataStatus: "not_read" as const,
    proxySuspected: false,
    legitimacyProven: false as const,
    verificationState: "unverified" as const,
    tradable: false as const,
  };
  if (input.code == null || !/^0x[0-9a-fA-F]*$/.test(input.code) || emptyCode(input.code)) return unread;
  const proxy = proxySuspected(input.code);
  const attempted = input.decimals != null || input.symbol != null || input.name != null;
  if (!attempted) {
    return { ...unread, proxySuspected: proxy, classification: proxy ? "proxy_incomplete" : "unknown" };
  }
  const decimals = decodeDecimals(input.decimals ?? "0x");
  const symbol = decodeString(input.symbol ?? "0x");
  const name = decodeString(input.name ?? "0x");
  const interfaceOk = decimals.ok && symbol.ok && name.ok;
  if (proxy) {
    return {
      classification: "proxy_incomplete",
      metadataStatus: interfaceOk ? "nonstandard" : "not_a_token_interface",
      proxySuspected: true,
      legitimacyProven: false,
      verificationState: "unverified",
      tradable: false,
    };
  }
  if (interfaceOk) {
    return {
      classification: "erc20_like",
      metadataStatus: "token_interface",
      proxySuspected: false,
      legitimacyProven: false,
      verificationState: "unverified",
      tradable: false,
    };
  }
  return {
    classification: "non_token",
    metadataStatus: "not_a_token_interface",
    proxySuspected: false,
    legitimacyProven: false,
    verificationState: "unverified",
    tradable: false,
  };
}

export async function identifyContract(input: IdentifyContractInput): Promise<ContractIdentification> {
  const env: LookupEnv = input.env ?? process.env;
  const enabled = caChainLookupEnabled(env);
  const observedAt = (input.now ?? (() => new Date().toISOString()))();
  const markets = input.indexedMarkets ?? [];
  const query = input.query.trim();
  const requested = parseDiscoverySearchChain(input.requestedChainId);
  const base = {
    enabled,
    calls: 0,
    timedOut: false,
    disagreement: false,
    proxySuspected: false,
    metadata: { decimals: blank("missing"), symbol: blank("missing"), name: blank("missing") },
    metadataStatus: "not_read" as const,
    legitimacyProven: false as const,
    observedBlock: null,
    observedAt: null,
    indexedMarketCount: markets.length,
    truncated: input.truncated === true || markets.length >= 50,
    source: "disabled" as ContractIdentification["source"],
  };

  if (!requested.supported) {
    return {
      ...base,
      lookupKind: "wrong_chain",
      contractExists: null,
      supportedToken: null,
      outcome: classifyCaSearch(facts(false, null, null, markets, input.chainObservations)),
    };
  }
  if (isV4PoolId(query)) {
    return {
      ...base,
      lookupKind: "v4_pool_id",
      contractExists: null,
      supportedToken: null,
      source: enabled ? "index_only" : "disabled",
      outcome: {
        code: "UNVERIFIED",
        reason: "A V4 pool id is a 32-byte market identifier, not an ERC-20 contract. eth_getCode was not called.",
      },
    };
  }
  if (!isAddress(query)) {
    return {
      ...base,
      lookupKind: "invalid",
      contractExists: null,
      supportedToken: null,
      outcome: { code: "UNVERIFIED", reason: "The query is not a 20-byte contract address." },
    };
  }
  if (!enabled || !input.provider) {
    return {
      ...base,
      lookupKind: "address",
      contractExists: null,
      supportedToken: null,
      source: enabled ? "missing_provider" : "disabled",
      outcome: classifyCaSearch(facts(true, null, null, markets, input.chainObservations)),
    };
  }

  const budget = new Budget(CA_LOOKUP_TIMEOUT_MS, input.clock);
  const provider = input.provider;
  try {
    const chainId = await budget.run(() => provider.chainId());
    if (chainId !== ROBINHOOD_CHAIN_ID) {
      return {
        ...base,
        calls: budget.calls,
        disagreement: true,
        lookupKind: "address",
        contractExists: null,
        supportedToken: null,
        source: "injected_provider",
        outcome: {
          code: "UNVERIFIED",
          reason: "The injected reader reported a chain other than 4663. This is not case A.",
        },
      };
    }
    const block = await budget.run(() => provider.blockNumber());
    if (!Number.isInteger(block) || block < 0) {
      return unverified(base, budget.calls, "The reader did not return an explicit block. Existence was not decided.");
    }
    const normalized = normalizeDiscoveryAddress(query) ?? query;
    const code = await budget.run(() => provider.getCode(normalized, block));
    if (typeof code !== "string" || !/^0x[0-9a-fA-F]*$/.test(code)) {
      return unverified(base, budget.calls, "eth_getCode returned a malformed payload. This is not case A.");
    }
    if ((code.length - 2) / 2 > CA_LOOKUP_MAX_CODE_BYTES) {
      return unverified(base, budget.calls, "eth_getCode exceeded the response budget. This is not case A.");
    }
    if (emptyCode(code)) {
      const outcome = classifyCaSearch(facts(true, false, null, markets, input.chainObservations));
      return {
        ...base,
        calls: budget.calls,
        lookupKind: "address",
        contractExists: false,
        supportedToken: null,
        observedBlock: block,
        observedAt,
        source: "injected_provider",
        outcome,
      };
    }

    const proxy = proxySuspected(code);
    const decimals = await readField(budget, () => provider.call({ to: normalized, data: DECIMALS_SELECTOR }, block), "decimals");
    const symbol = await readField(budget, () => provider.call({ to: normalized, data: SYMBOL_SELECTOR }, block), "symbol");
    const name = await readField(budget, () => provider.call({ to: normalized, data: NAME_SELECTOR }, block), "name");
    const interfaceOk = decimals.status === "ok" && symbol.status === "ok" && name.status === "ok";
    const nonstandard = interfaceOk && (
      proxy
      || decimals.value === 0
      || symbol.standard === false
      || name.standard === false
      || (typeof symbol.value === "string" && /[^\x20-\x7e]/.test(symbol.value))
    );
    const supportedToken = interfaceOk;
    const observations = input.chainObservations;
    const indexedSupported = markets.length > 0 && markets.every((market) =>
      (SUPPORTED_INDEX_VENUES as readonly string[]).includes(market.venue),
    );
    const supportedPool = observations?.supportedPoolOnChain !== undefined
      ? observations.supportedPoolOnChain
      : indexedSupported ? true : null;
    const outcome = classifyCaSearch({
      selectedChainSupported: true,
      contractExists: true,
      supportedToken,
      supportedPoolOnChain: supportedPool,
      unsupportedPoolOnChain: observations?.unsupportedPoolOnChain ?? null,
      protocolCoverage: observations?.protocolCoverage ?? "none",
      assetIndexed: supportedToken && markets.length > 0,
      poolIndexed: markets.length > 0,
      priceVerified: observations?.priceVerified === true,
      liquidityVerified: observations?.liquidityVerified === true,
    });
    return {
      ...base,
      calls: budget.calls,
      lookupKind: "address",
      contractExists: true,
      supportedToken,
      proxySuspected: proxy,
      metadata: {
        decimals: { status: decimals.status, value: decimals.value },
        symbol: { status: symbol.status, value: symbol.value },
        name: { status: name.status, value: name.value },
      },
      metadataStatus: interfaceOk ? (nonstandard ? "nonstandard" : "token_interface") : "not_a_token_interface",
      observedBlock: block,
      observedAt,
      source: "injected_provider",
      outcome,
    };
  } catch (err) {
    const timedOut = err instanceof Error && err.message === "rpc timeout";
    return {
      ...base,
      calls: budget.calls,
      timedOut,
      lookupKind: "address",
      contractExists: null,
      supportedToken: null,
      source: "injected_provider",
      outcome: {
        code: "UNVERIFIED",
        reason: timedOut
          ? "The reader timed out. An RPC failure is not case A."
          : "The reader failed. An RPC error is not case A.",
      },
    };
  }
}

function unverified(
  base: Omit<ContractIdentification, "lookupKind" | "contractExists" | "supportedToken" | "outcome">,
  calls: number,
  reason: string,
): ContractIdentification {
  return {
    ...base,
    calls,
    lookupKind: "address",
    contractExists: null,
    supportedToken: null,
    source: "injected_provider",
    outcome: { code: "UNVERIFIED", reason },
  };
}

async function readField(
  budget: Budget,
  work: () => Promise<string>,
  kind: "decimals" | "symbol" | "name",
): Promise<MetadataField & { standard?: boolean }> {
  try {
    const data = await budget.run(work);
    if (kind === "decimals") {
      const decoded = decodeDecimals(data);
      return decoded.ok ? { status: "ok", value: decoded.value, standard: true } : { status: "malformed" };
    }
    const decoded = decodeString(data);
    if (!decoded.ok || decoded.value.length === 0 || decoded.value.length > 64) return { status: "malformed" };
    return { status: "ok", value: decoded.value, standard: decoded.standard };
  } catch (err) {
    if (err instanceof Error && (err.message === "rpc timeout" || err.message === "request budget exhausted")) throw err;
    return { status: "reverted" };
  }
}

export type DiscoveredContractEvidence = {
  classification: ContractClass;
  canonical: boolean;
};

export type ContractCatalog = {
  findIndexed(address: string, chainId: number): Promise<{ assets: number; markets: readonly IndexedMarketEvidence[] }>;
  findDiscovered?(address: string, chainId: number): Promise<DiscoveredContractEvidence | null>;
};

export type IdentityEvidence =
  | "indexed"
  | "discovered_without_market"
  | "identified_unindexed"
  | "code_without_metadata"
  | "no_code"
  | "proxy_incomplete"
  | "unknown"
  | "unavailable"
  | "disabled"
  | "invalid"
  | "wrong_chain"
  | "v4_pool_id";

export type ContractSearchStanding =
  | "indexed_with_market"
  | "discovered_without_market"
  | "unindexed_contract"
  | "unknown"
  | "unavailable"
  | "non_token"
  | "no_code"
  | "proxy_incomplete"
  | "v4_pool_id"
  | "invalid"
  | "wrong_chain"
  | "disabled";

export type ContractLookupResult = ContractIdentification & {
  evidence: IdentityEvidence;
  standing: ContractSearchStanding;
  /** Set only when a proxy pattern is seen. The implementation address was not read. */
  implementation: null;
  writes: 0;
};

/**
 * Index first. The chain reader is used only when the flag is exactly "1"
 * and the caller injects one. This function does not construct a provider,
 * open a socket, or write a catalog row.
 */
export async function lookupContractIdentity(input: {
  query: string;
  requestedChainId?: number | string | null;
  catalog: ContractCatalog;
  env?: LookupEnv;
  reader?: ReadOnlyChainProvider | null;
  now?: () => string;
  clock?: () => number;
}): Promise<ContractLookupResult> {
  const env = input.env ?? {};
  const enabled = caChainLookupEnabled(env);
  const chain = parseDiscoverySearchChain(input.requestedChainId);
  const query = input.query.trim();
  const address = normalizeDiscoveryAddress(query);
  if (!chain.supported) {
    return finish(await identifyContract({
      query: address ?? query,
      requestedChainId: input.requestedChainId,
      env,
      now: input.now,
    }), "wrong_chain");
  }
  if (isV4PoolId(query)) {
    return finish(await identifyContract({ query, env, now: input.now }), "v4_pool_id");
  }
  if (!address) {
    return finish(await identifyContract({ query, env, now: input.now }), "invalid");
  }
  const indexed = await input.catalog.findIndexed(address, chain.chainId ?? ROBINHOOD_CHAIN_ID);
  if (indexed.assets > 0 || indexed.markets.length > 0) {
    const identified = await identifyContract({
      query: address,
      requestedChainId: input.requestedChainId,
      env: {},
      indexedMarkets: indexed.markets,
      now: input.now,
      clock: input.clock,
    });
    return finish({ ...identified, source: "index_only", calls: 0, enabled }, "indexed");
  }
  if ("findDiscovered" in input.catalog && input.catalog.findDiscovered) {
    const discovered = await input.catalog.findDiscovered(address, chain.chainId ?? ROBINHOOD_CHAIN_ID);
    if (discovered?.canonical) {
      const identified = await identifyContract({
        query: address,
        requestedChainId: input.requestedChainId,
        env: {},
        now: input.now,
        clock: input.clock,
      });
      return finish({
        ...identified,
        source: "index_only",
        calls: 0,
        enabled,
        contractExists: true,
        supportedToken: discovered.classification === "erc20_like",
        proxySuspected: discovered.classification === "proxy_incomplete",
        legitimacyProven: false,
      }, evidenceForDiscovered(discovered.classification));
    }
  }
  if (!enabled) {
    const identified = await identifyContract({
      query: address,
      requestedChainId: input.requestedChainId,
      env,
      indexedMarkets: indexed.markets,
      now: input.now,
    });
    return finish(identified, "disabled");
  }
  const identified = await identifyContract({
    query: address,
    requestedChainId: input.requestedChainId,
    provider: input.reader ?? null,
    env,
    indexedMarkets: indexed.markets,
    now: input.now,
    clock: input.clock,
  });
  return finish(identified, evidenceFor(identified));
}

function evidenceForDiscovered(classification: ContractClass): IdentityEvidence {
  if (classification === "erc20_like") return "discovered_without_market";
  if (classification === "proxy_incomplete") return "proxy_incomplete";
  if (classification === "non_token") return "code_without_metadata";
  return "unknown";
}

function evidenceFor(result: ContractIdentification): IdentityEvidence {
  if (result.timedOut || result.disagreement || result.outcome.code === "UNVERIFIED" && result.contractExists == null && result.lookupKind === "address") {
    return result.enabled ? "unavailable" : "disabled";
  }
  if (result.contractExists === false) return "no_code";
  if (result.proxySuspected) return "proxy_incomplete";
  if (result.contractExists === true && result.supportedToken === true && result.indexedMarketCount === 0) return "identified_unindexed";
  if (result.contractExists === true && result.supportedToken !== true) return "code_without_metadata";
  if (result.lookupKind === "invalid") return "invalid";
  if (result.lookupKind === "wrong_chain") return "wrong_chain";
  if (result.lookupKind === "v4_pool_id") return "v4_pool_id";
  return "unavailable";
}

function finish(result: ContractIdentification, evidence: IdentityEvidence): ContractLookupResult {
  return { ...result, evidence, standing: standingFor(result, evidence), implementation: null, writes: 0 };
}

function standingFor(result: ContractIdentification, evidence: IdentityEvidence): ContractSearchStanding {
  if (evidence === "indexed") return "indexed_with_market";
  if (evidence === "discovered_without_market") return "discovered_without_market";
  if (evidence === "identified_unindexed") return "unindexed_contract";
  if (evidence === "unknown") return "unknown";
  if (evidence === "unavailable") return "unavailable";
  if (evidence === "code_without_metadata") return "non_token";
  if (evidence === "no_code") return "no_code";
  if (evidence === "proxy_incomplete") return "proxy_incomplete";
  if (evidence === "v4_pool_id") return "v4_pool_id";
  if (evidence === "invalid") return "invalid";
  if (evidence === "wrong_chain") return "wrong_chain";
  if (evidence === "disabled") return "disabled";
  return result.contractExists == null ? "unavailable" : "unknown";
}

function facts(
  selected: boolean,
  exists: boolean | null,
  token: boolean | null,
  markets: readonly IndexedMarketEvidence[],
  observations: ChainObservation | undefined,
) {
  return {
    selectedChainSupported: selected,
    contractExists: exists,
    supportedToken: token,
    supportedPoolOnChain: observations?.supportedPoolOnChain ?? null,
    unsupportedPoolOnChain: observations?.unsupportedPoolOnChain ?? null,
    protocolCoverage: observations?.protocolCoverage ?? "none" as const,
    assetIndexed: markets.length > 0,
    poolIndexed: markets.length > 0,
    priceVerified: observations?.priceVerified === true,
    liquidityVerified: observations?.liquidityVerified === true,
  };
}
