/**
 * Bounded, read-only contract identification for Robinhood Chain (4663).
 *
 * Disabled unless DISCOVERY_CA_CHAIN_LOOKUP is exactly "1". This module never
 * opens a socket: the caller injects a reader. A missing index row is not
 * case A and is not reported as "no deployed contract".
 *
 * Symbol, name, and decimals do not prove a market, liquidity, safety, or
 * trading eligibility. A 32-byte V4 pool id is not sent to eth_getCode.
 * Known-factory silence is not case C. Proxy bytecode is flagged and the
 * implementation address is not read.
 *
 * Search passes a reader only for a 20-byte 4663 address, and only when the
 * gate is exactly "1". configuredContractSearchReader returns null while that
 * gate is off, so the dApp does not open a socket. caSearch stays the index
 * annotation. lookupContractIdentity remains the catalog entry.
 */
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { classifyCaSearch, type CaSearchClassification } from "@/lib/discovery/ca-search-outcomes";
import { parseDiscoverySearchChain } from "@/lib/discovery/ca-search-plan";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";

export const CA_LOOKUP_TIMEOUT_MS = 800;
export const CA_LOOKUP_MAX_CALLS = 6;
export const CA_LOOKUP_MAX_IN_FLIGHT = 1;
export const CA_LOOKUP_MAX_CODE_BYTES = 24_576;
/** eth_call payloads larger than this are malformed. They are not decoded. */
export const CA_LOOKUP_MAX_RETURN_BYTES = 256;
export const SUPPORTED_INDEX_VENUES = ["uniswap-v2", "uniswap-v3", "uniswap-v4"] as const;

/**
 * Index venue names are not on-chain pool proof. The route does not construct
 * a client. The reader factory stays null until the feature gate is exactly "1".
 */
export const CONTRACT_ADDRESS_SEARCH_WIRING = {
  status: "injected" as const,
  adapter: "identifyContract" as const,
  catalogAdapter: "lookupContractIdentity" as const,
  searchRoute: "app/api/discovery/search/route.ts" as const,
  searchFunction: "searchDiscoveryApi" as const,
  annotation: "annotateIndexedSearch" as const,
  reader: "configuredContractSearchReader" as const,
  readerConfigured: false as const,
  productionActivation: "not_approved" as const,
  existenceLookup: "not_performed" as const,
  knownIndexVenues: SUPPORTED_INDEX_VENUES,
  reason:
    "Exact 4663 address search calls identifyContract only when DISCOVERY_CA_CHAIN_LOOKUP is exactly \"1\". The dApp route is /api/search. configuredContractSearchReader uses DISCOVERY_RPC_URL only while that gate is on, and this build does not set the gate. Shared live RPC URLs are not inherited. A new lookup also needs shared admission before RPC. caSearch remains the index annotation. An empty index is not case A. Identity does not set liquidity, legitimacy, or trading eligibility.",
} as const;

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
  /** Accepted on the type and ignored. Identification does not take a price verdict. */
  priceVerified?: boolean;
  /** Accepted on the type and ignored. Identification does not take a liquidity verdict. */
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

/**
 * Precise identification outcome. Legacy `metadataStatus` stays for callers
 * that only know the older four buckets. `resolution` is the distinction
 * this adapter reports.
 */
export type ContractResolution =
  | "invalid_address"
  | "no_deployed_contract"
  | "rpc_unavailable"
  | "partial_metadata"
  | "erc20_compatible"
  | "unsupported_or_inconclusive"
  | "not_read";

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
  resolution: ContractResolution;
  /** Always false. Identification does not measure liquidity. */
  liquidityAssessed: false;
  /** Always false. Identification does not measure safety. */
  safetyAssessed: false;
  /** Always not_assessed. Identification does not allow or block a trade. */
  tradingEligibility: "not_assessed";
  legitimacyProven: false;
  observedBlock: number | null;
  observedAt: string | null;
  indexedMarketCount: number;
  truncated: boolean;
  source: "disabled" | "missing_provider" | "injected_provider" | "index_only";
  outcome: CaSearchClassification;
};

export type NormalizedContractQuery =
  | { kind: "address"; address: string }
  | { kind: "v4_pool_id"; poolId: string }
  | { kind: "invalid" };

/** Validate a search string. Does not read the chain or the index. */
export function normalizeContractQuery(query: string): NormalizedContractQuery {
  const trimmed = query.trim();
  if (/^0x[0-9a-fA-F]{64}$/.test(trimmed)) return { kind: "v4_pool_id", poolId: trimmed.toLowerCase() };
  const address = normalizeDiscoveryAddress(trimmed);
  if (address) return { kind: "address", address };
  return { kind: "invalid" };
}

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

const UNSAFE_TEXT = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>]/;

function hexWord(data: string, index: number): bigint | null {
  const body = data.startsWith("0x") ? data.slice(2) : data;
  const slice = body.slice(index * 64, (index + 1) * 64);
  if (!/^[0-9a-fA-F]{64}$/.test(slice)) return null;
  return BigInt(`0x${slice}`);
}

function payloadBytes(data: string): number | null {
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]*$/.test(data)) return null;
  const hex = data.slice(2);
  if (hex.length % 2 !== 0) return null;
  return hex.length / 2;
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function acceptText(value: string): boolean {
  if (!value.trim() || value.length > 64) return false;
  return !UNSAFE_TEXT.test(value);
}

function decodeString(data: string): { ok: true; value: string; standard: boolean } | { ok: false } {
  const size = payloadBytes(data);
  if (size == null || size === 0 || size > CA_LOOKUP_MAX_RETURN_BYTES) return { ok: false };
  const offset = hexWord(data, 0);
  if (offset === 32n) {
    const length = hexWord(data, 1);
    if (length == null || length < 1n || length > 64n) return { ok: false };
    const start = 2 + 128;
    const hex = data.slice(start, start + Number(length) * 2);
    if (hex.length !== Number(length) * 2 || hex.length % 2 !== 0) return { ok: false };
    const value = decodeUtf8(Buffer.from(hex, "hex"));
    if (value == null || !acceptText(value)) return { ok: false };
    return { ok: true, value, standard: true };
  }
  const word = data.slice(2);
  if (!/^[0-9a-fA-F]{64}$/.test(word)) return { ok: false };
  const bytes = Buffer.from(word, "hex");
  const end = bytes.indexOf(0);
  const text = decodeUtf8(end === -1 ? bytes : bytes.subarray(0, end));
  if (text == null || !acceptText(text)) return { ok: false };
  return { ok: true, value: text, standard: false };
}

function decodeDecimals(data: string): { ok: true; value: number } | { ok: false } {
  if (payloadBytes(data) !== 32) return { ok: false };
  const word = hexWord(data, 0);
  if (word == null || word > 36n) return { ok: false };
  return { ok: true, value: Number(word) };
}

function inspectCode(code: string): "malformed" | "empty" | "oversized" | "present" {
  if (typeof code !== "string" || !/^0x[0-9a-fA-F]*$/.test(code)) return "malformed";
  if (/^0x0*$/i.test(code)) return "empty";
  const hex = code.slice(2);
  if (hex.length % 2 !== 0) return "malformed";
  if (hex.length / 2 > CA_LOOKUP_MAX_CODE_BYTES) return "oversized";
  return "present";
}

function isRevert(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const message = err.message.toLowerCase();
  return message === "reverted" || message.includes("execution reverted") || /\brevert(?:ed)?\b/.test(message);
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

type UnsealedIdentification = Omit<
  ContractIdentification,
  "resolution" | "liquidityAssessed" | "safetyAssessed" | "tradingEligibility"
>;

function resolutionFor(result: UnsealedIdentification, failure?: "transport" | "malformed"): ContractResolution {
  if (result.lookupKind === "invalid") return "invalid_address";
  if (result.lookupKind === "v4_pool_id" || result.lookupKind === "wrong_chain") return "unsupported_or_inconclusive";
  if (!result.enabled || result.source === "disabled" || result.source === "index_only") return "not_read";
  if (result.source === "missing_provider" || result.timedOut || failure === "transport") return "rpc_unavailable";
  if (result.contractExists === false) return "no_deployed_contract";
  if (result.contractExists == null) return "unsupported_or_inconclusive";
  const okCount = [result.metadata.decimals, result.metadata.symbol, result.metadata.name]
    .filter((field) => field.status === "ok").length;
  if (okCount === 3 && result.supportedToken === true) return "erc20_compatible";
  if (okCount > 0) return "partial_metadata";
  return "unsupported_or_inconclusive";
}

function seal(result: UnsealedIdentification, failure?: "transport" | "malformed"): ContractIdentification {
  return {
    ...result,
    resolution: resolutionFor(result, failure),
    liquidityAssessed: false,
    safetyAssessed: false,
    tradingEligibility: "not_assessed",
  };
}

function field(result: MetadataField & { standard?: boolean }): MetadataField {
  if (result.status !== "ok") return { status: result.status };
  return { status: "ok", value: result.value };
}

export async function identifyContract(input: IdentifyContractInput): Promise<ContractIdentification> {
  const env: LookupEnv = input.env ?? process.env;
  const enabled = caChainLookupEnabled(env);
  const observedAt = (input.now ?? (() => new Date().toISOString()))();
  const markets = input.indexedMarkets ?? [];
  const query = input.query.trim();
  const parsed = normalizeContractQuery(query);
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
    return seal({
      ...base,
      lookupKind: "wrong_chain",
      contractExists: null,
      supportedToken: null,
      outcome: classifyCaSearch(facts(false, null, null, markets, input.chainObservations)),
    });
  }
  if (parsed.kind === "v4_pool_id") {
    return seal({
      ...base,
      lookupKind: "v4_pool_id",
      contractExists: null,
      supportedToken: null,
      source: enabled ? "index_only" : "disabled",
      outcome: {
        code: "UNVERIFIED",
        reason: "A V4 pool id is a 32-byte market identifier, not an ERC-20 contract. eth_getCode was not called.",
      },
    });
  }
  if (parsed.kind !== "address") {
    return seal({
      ...base,
      lookupKind: "invalid",
      contractExists: null,
      supportedToken: null,
      outcome: { code: "UNVERIFIED", reason: "The query is not a 20-byte contract address." },
    });
  }
  if (!enabled || !input.provider) {
    return seal({
      ...base,
      lookupKind: "address",
      contractExists: null,
      supportedToken: null,
      source: enabled ? "missing_provider" : "disabled",
      outcome: classifyCaSearch(facts(true, null, null, markets, input.chainObservations)),
    });
  }

  const budget = new Budget(CA_LOOKUP_TIMEOUT_MS, input.clock);
  const provider = input.provider;
  const normalized = parsed.address;
  try {
    const chainId = await budget.run(() => provider.chainId());
    if (typeof chainId !== "number" || !Number.isInteger(chainId) || chainId !== ROBINHOOD_CHAIN_ID) {
      return seal({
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
      });
    }
    const block = await budget.run(() => provider.blockNumber());
    if (typeof block !== "number" || !Number.isInteger(block) || block < 0) {
      return unverified(base, budget.calls, "The reader did not return an explicit block. Existence was not decided.");
    }
    const code = await budget.run(() => provider.getCode(normalized, block));
    const codeState = inspectCode(code);
    if (codeState === "malformed") {
      return unverified(base, budget.calls, "eth_getCode returned a malformed payload. This is not case A.");
    }
    if (codeState === "oversized") {
      return unverified(base, budget.calls, "eth_getCode exceeded the response budget. This is not case A.");
    }
    if (codeState === "empty") {
      return seal({
        ...base,
        calls: budget.calls,
        lookupKind: "address",
        contractExists: false,
        supportedToken: null,
        observedBlock: block,
        observedAt,
        source: "injected_provider",
        outcome: classifyCaSearch(facts(true, false, null, markets, input.chainObservations)),
      });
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
    return seal({
      ...base,
      calls: budget.calls,
      lookupKind: "address",
      contractExists: true,
      supportedToken,
      proxySuspected: proxy,
      metadata: {
        decimals: field(decimals),
        symbol: field(symbol),
        name: field(name),
      },
      metadataStatus: interfaceOk ? (nonstandard ? "nonstandard" : "token_interface") : "not_a_token_interface",
      observedBlock: block,
      observedAt,
      source: "injected_provider",
      outcome: classifyCaSearch({
        selectedChainSupported: true,
        contractExists: true,
        supportedToken,
        supportedPoolOnChain: observations?.supportedPoolOnChain ?? null,
        unsupportedPoolOnChain: observations?.unsupportedPoolOnChain ?? null,
        protocolCoverage: observations?.protocolCoverage ?? "none",
        assetIndexed: supportedToken && markets.length > 0,
        poolIndexed: markets.length > 0,
        priceVerified: false,
        liquidityVerified: false,
      }),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.message === "rpc timeout";
    return seal({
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
    }, "transport");
  }
}

function unverified(
  base: Omit<UnsealedIdentification, "lookupKind" | "contractExists" | "supportedToken" | "outcome">,
  calls: number,
  reason: string,
): ContractIdentification {
  return seal({
    ...base,
    calls,
    lookupKind: "address",
    contractExists: null,
    supportedToken: null,
    source: "injected_provider",
    outcome: { code: "UNVERIFIED", reason },
  }, "malformed");
}

async function readField(
  budget: Budget,
  work: () => Promise<string>,
  kind: "decimals" | "symbol" | "name",
): Promise<MetadataField & { standard?: boolean }> {
  try {
    const data = await budget.run(work);
    const size = payloadBytes(data);
    if (size == null || size > CA_LOOKUP_MAX_RETURN_BYTES) return { status: "malformed" };
    if (kind === "decimals") {
      const decoded = decodeDecimals(data);
      return decoded.ok ? { status: "ok", value: decoded.value, standard: true } : { status: "malformed" };
    }
    const decoded = decodeString(data);
    if (!decoded.ok) return { status: "malformed" };
    return { status: "ok", value: decoded.value, standard: decoded.standard };
  } catch (err) {
    if (err instanceof Error && (err.message === "rpc timeout" || err.message === "request budget exhausted")) throw err;
    if (isRevert(err)) return { status: "reverted" };
    throw err;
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
  // Legacy bucket. Partial reads keep this evidence so older callers stay stable.
  // `resolution` reports partial_metadata separately.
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
    priceVerified: false,
    liquidityVerified: false,
  };
}
