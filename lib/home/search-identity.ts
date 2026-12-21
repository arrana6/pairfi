/**
 * Copy for the dApp search box. Chain identity, indexed markets, and liquidity
 * stay separate sentences. This module does not read the chain.
 */
import type { SearchIdentityResult } from "@/lib/discovery/ca-search-integration";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";

export type LiquidityClaim = {
  state: "unverified" | "unavailable";
  label: "Liquidity unverified" | "Liquidity unavailable";
};

export type ContractSearchPresentation = {
  heading: string;
  detail: string;
  address: string | null;
  symbol: string | null;
  name: string | null;
  indexedMarketCount: number;
  absentFromIndex: boolean;
  claimsNoContract: boolean;
  liquidity: LiquidityClaim;
};

export function liquidityClaim(value: string | null | undefined): LiquidityClaim {
  if (value == null || value.trim() === "") return { state: "unavailable", label: "Liquidity unavailable" };
  const amount = Number(value);
  if (!Number.isFinite(amount)) return { state: "unavailable", label: "Liquidity unavailable" };
  return { state: "unverified", label: "Liquidity unverified" };
}

export function presentContractSearch(
  identity: SearchIdentityResult | null | undefined,
  query: string,
  markets: readonly { liquidityUsd?: string | null }[] = [],
): ContractSearchPresentation | null {
  if (!identity) return null;
  const address = normalizeDiscoveryAddress(query);
  const liquidity = markets.some((market) => liquidityClaim(market.liquidityUsd).state === "unverified")
    ? liquidityClaim(markets.find((market) => liquidityClaim(market.liquidityUsd).state === "unverified")?.liquidityUsd)
    : liquidityClaim(null);
  const indexedMarketCount = identity.indexedMarketCount;
  const base = {
    address,
    symbol: textField(identity, "symbol"),
    name: textField(identity, "name"),
    indexedMarketCount,
    absentFromIndex: indexedMarketCount === 0,
    claimsNoContract: false,
    liquidity,
  };
  if (identity.resolution === "erc20_compatible" && identity.contractExists === true) {
    return {
      ...base,
      heading: "Identified token",
      detail: cachedDetail(identity, identity.metadataStatus === "token_interface"
        ? "Metadata read from the contract."
        : "Metadata read from the contract. The encoding is nonstandard."),
    };
  }
  if (identity.resolution === "partial_metadata" && identity.contractExists === true) {
    return { ...base, heading: "Partial metadata", detail: cachedDetail(identity, partialDetail(identity)) };
  }
  if (identity.resolution === "no_deployed_contract" && identity.contractExists === false) {
    return {
      ...base,
      heading: "No deployed contract",
      detail: cachedDetail(identity, "Bytecode at the pinned block was empty."),
      symbol: null,
      name: null,
      claimsNoContract: true,
    };
  }
  if (identity.limit === "throttled") {
    return {
      ...base,
      heading: "Lookup throttled",
      detail: "Contract existence was not read.",
      symbol: null,
      name: null,
    };
  }
  if (identity.limit === "saturated") {
    return {
      ...base,
      heading: "Lookup busy",
      detail: "Contract existence was not read.",
      symbol: null,
      name: null,
    };
  }
  if (identity.limit === "admission") {
    return {
      ...base,
      heading: "Lookup unavailable",
      detail: "Contract existence was not read. This is not a claim that the contract is absent.",
      symbol: null,
      name: null,
    };
  }
  if (identity.resolution === "rpc_unavailable") {
    return {
      ...base,
      heading: "RPC unavailable",
      detail: cachedDetail(identity, "Contract existence was not read."),
      symbol: null,
      name: null,
    };
  }
  if (identity.resolution === "invalid_address") {
    return { ...base, heading: "Invalid address", detail: "The query is not a 20-byte contract address.", symbol: null, name: null };
  }
  if (identity.lookupKind === "v4_pool_id") {
    return { ...base, heading: "Pool id", detail: "A pool id is not a contract address.", symbol: null, name: null };
  }
  return {
    ...base,
    heading: "Inconclusive",
    detail: identity.contractExists === true ? "Metadata unavailable." : "The chain read did not decide existence.",
    symbol: null,
    name: null,
  };
}

export function emptySearchCopy(query: string, identity: SearchIdentityResult | null | undefined): string {
  if (normalizeDiscoveryAddress(query) || /^0x[0-9a-fA-F]+$/.test(query.trim())) {
    if (!identity) return `No indexed market for “${query}”. Chain identification is off, so this is not a claim that the contract is absent.`;
    return `No indexed market for “${query}”.`;
  }
  return `No results for “${query}”.`;
}

function textField(identity: SearchIdentityResult, key: "symbol" | "name"): string | null {
  const field = identity.metadata[key];
  return field.status === "ok" && typeof field.value === "string" ? field.value : null;
}

function partialDetail(identity: SearchIdentityResult): string {
  const read = (["symbol", "name", "decimals"] as const).filter((key) => identity.metadata[key].status === "ok");
  if (read.length === 0) return "Some metadata was unavailable.";
  return `Read ${read.join(", ")}. Other metadata was unavailable.`;
}

function cachedDetail(identity: SearchIdentityResult, fresh: string): string {
  if (!identity.cached) return fresh;
  const block = identity.observedBlock == null ? "an earlier block" : `block ${identity.observedBlock}`;
  const when = identity.observedAt ? ` at ${identity.observedAt}` : "";
  return `Cached observation from ${block}${when}. This is not a fresh chain read.`;
}
