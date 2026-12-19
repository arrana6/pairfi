/**
 * Contract-address search planning.
 * Index rows are not chain existence, token type, or pool coverage.
 * This module does not open RPC, PostgreSQL, or a wallet.
 *
 * The HTTP search path keeps this annotation for index rows. Chain identity
 * is a separate field from ca-search-integration.ts. existenceLookup stays
 * "not_performed" here. See CONTRACT_ADDRESS_SEARCH_WIRING.
 */
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { invalidHexMarketQuery, normalizeDiscoveryAddress } from "@/lib/discovery/identity";
import { classifyCaSearch, type CaSearchClassification } from "@/lib/discovery/ca-search-outcomes";

export const CA_SEARCH_MARKET_TAKE = 50;

export type CaLookupKind =
  | "empty"
  | "invalid"
  | "ambiguous_address"
  | "v4_pool_id"
  | "text"
  | "wrong_chain";

export type CaChainRole = "discovery" | "native_testnet" | "unsupported";

export type ContractExistencePlan = {
  execute: false;
  chainId: typeof ROBINHOOD_CHAIN_ID;
  method: "eth_getCode";
  address: string;
  blockTag: "latest";
  /** Refuse a code payload larger than this. Not a live call. */
  maxCodeBytes: 256;
  metadataAfterNonEmptyCode: readonly ["erc20.decimals", "erc20.symbol", "erc20.name"];
  unsupportedProtocolDetection: "unavailable";
};

export type CaSearchAnnotation = {
  lookupKind: CaLookupKind;
  chainRole: CaChainRole;
  requestedChainId: number | null;
  searchChainId: typeof ROBINHOOD_CHAIN_ID | null;
  indexedAssetCount: number;
  indexedMarketCount: number;
  /** True when the index returned the hard take. More pools may exist. */
  truncated: boolean;
  matchedToken: boolean;
  matchedPool: boolean;
  existenceLookup: "not_performed";
  /** An empty index is never reported as case C. */
  noPoolClaim: false;
  outcome: CaSearchClassification | null;
  onchainPlan: ContractExistencePlan | null;
  unsupportedDex: string;
};

const UNSUPPORTED_DEX =
  "Case D requires a verified adapter that observed a pool on a protocol this indexer does not read. Case C requires that same adapter to have queried the supported factories and found none. An empty DiscoveredMarket result is neither.";

export function parseCaLookupKind(q: string): CaLookupKind {
  const query = q.trim();
  if (!query) return "empty";
  if (invalidHexMarketQuery(query)) return "invalid";
  if (/^0x[0-9a-fA-F]{64}$/.test(query)) return "v4_pool_id";
  if (/^0x[0-9a-fA-F]{40}$/.test(query)) return "ambiguous_address";
  return "text";
}

export function parseDiscoverySearchChain(chainId: number | string | null | undefined): {
  chainId: number | null;
  role: CaChainRole;
  supported: boolean;
} {
  if (chainId == null || chainId === "") {
    return { chainId: ROBINHOOD_CHAIN_ID, role: "discovery", supported: true };
  }
  const raw = typeof chainId === "number" ? String(chainId) : chainId.trim();
  if (raw === String(ROBINHOOD_CHAIN_ID)) {
    return { chainId: ROBINHOOD_CHAIN_ID, role: "discovery", supported: true };
  }
  if (raw === String(ROBINHOOD_TESTNET_CHAIN_ID)) {
    return { chainId: ROBINHOOD_TESTNET_CHAIN_ID, role: "native_testnet", supported: false };
  }
  const numeric = typeof chainId === "number" ? chainId : Number(raw);
  return {
    chainId: Number.isInteger(numeric) ? numeric : null,
    role: "unsupported",
    supported: false,
  };
}

/** Bounded read that a future approved worker may perform. Calling this does not send it. */
export function planContractExistenceLookup(address: string): ContractExistencePlan | null {
  const normalized = normalizeDiscoveryAddress(address);
  if (!normalized) return null;
  return {
    execute: false,
    chainId: ROBINHOOD_CHAIN_ID,
    method: "eth_getCode",
    address: normalized,
    blockTag: "latest",
    maxCodeBytes: 256,
    metadataAfterNonEmptyCode: ["erc20.decimals", "erc20.symbol", "erc20.name"],
    unsupportedProtocolDetection: "unavailable",
  };
}

export type IndexedSearchShape = {
  assets?: readonly unknown[];
  markets?: readonly unknown[];
  queryStatus?: "invalid_address";
  caSearch?: CaSearchAnnotation;
};

export function annotateIndexedSearch<T extends IndexedSearchShape>(
  result: T,
  input: { q: string; chainId?: number | string | null },
): T & { caSearch: CaSearchAnnotation; queryStatus?: "invalid_address" } {
  if (result.caSearch) return result as T & { caSearch: CaSearchAnnotation };
  const chain = parseDiscoverySearchChain(input.chainId);
  const lookupKind = chain.supported ? parseCaLookupKind(input.q) : "wrong_chain";
  const assetCount = result.assets?.length ?? 0;
  const marketCount = result.markets?.length ?? 0;
  const address = normalizeDiscoveryAddress(input.q);
  const contractCase = lookupKind === "ambiguous_address" || lookupKind === "v4_pool_id" || lookupKind === "wrong_chain";
  const outcome = contractCase
    ? classifyCaSearch({
        selectedChainSupported: chain.supported,
        contractExists: null,
        supportedToken: null,
        supportedPoolOnChain: null,
        unsupportedPoolOnChain: null,
        assetIndexed: assetCount > 0,
        poolIndexed: marketCount > 0,
        priceVerified: false,
        liquidityVerified: false,
      })
    : null;
  return {
    ...result,
    caSearch: {
      lookupKind,
      chainRole: chain.role,
      requestedChainId: chain.chainId,
      searchChainId: chain.supported ? ROBINHOOD_CHAIN_ID : null,
      indexedAssetCount: assetCount,
      indexedMarketCount: marketCount,
      truncated: marketCount >= CA_SEARCH_MARKET_TAKE,
      matchedToken: assetCount > 0,
      matchedPool: marketCount > 0,
      existenceLookup: "not_performed",
      noPoolClaim: false,
      outcome,
      onchainPlan: lookupKind === "ambiguous_address" && address ? planContractExistenceLookup(address) : null,
      unsupportedDex: UNSUPPORTED_DEX,
    },
  };
}

export function discoverySearchShortCircuit(input: {
  q: string;
  chainId?: number | string | null;
}): { assets: []; markets: []; queryStatus?: "invalid_address"; caSearch: CaSearchAnnotation } | null {
  const query = input.q.trim();
  if (!query) return null;
  const chain = parseDiscoverySearchChain(input.chainId);
  const lookupKind = parseCaLookupKind(query);
  if (!chain.supported || lookupKind === "invalid") {
    const annotated = annotateIndexedSearch(
      { assets: [] as unknown[], markets: [] as unknown[], ...(lookupKind === "invalid" && chain.supported ? { queryStatus: "invalid_address" as const } : {}) },
      input,
    );
    return {
      assets: [],
      markets: [],
      ...(annotated.queryStatus === "invalid_address" ? { queryStatus: "invalid_address" as const } : {}),
      caSearch: annotated.caSearch,
    };
  }
  return null;
}
