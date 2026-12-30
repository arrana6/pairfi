import { invalidHexMarketQuery } from "@/lib/discovery/identity";
import { looksLikeContractAddress, looksLikeV4PoolId } from "@/lib/product/graduation";

/**
 * Read-only chain lookup stays off. This module must not call RPC.
 * A well-formed address with no catalog row is "not indexed", not "does not exist".
 * "verified" is only returned if a future approved adapter sets both flags.
 */
export const CHAIN_LOOKUP_ENABLED = false;

export type SearchEvidenceKind =
  | "invalid"
  | "indexed"
  | "not-indexed"
  | "verified"
  | "lookup-unavailable"
  | "name-miss";

export function classifySearchEvidence(input: {
  query: string;
  loading: boolean;
  error: boolean;
  indexedHit: boolean;
  /** Caller may set this only after an approved lookup. Ignored while the adapter is off. */
  verifiedByApprovedLookup?: boolean;
}): SearchEvidenceKind {
  const query = input.query.trim();
  if (!query || input.loading) return "lookup-unavailable";
  if (invalidHexMarketQuery(query)) return "invalid";
  const addressLike = looksLikeContractAddress(query) || looksLikeV4PoolId(query);
  if (input.error) return addressLike ? "lookup-unavailable" : "lookup-unavailable";
  if (input.indexedHit) return "indexed";
  if (addressLike && CHAIN_LOOKUP_ENABLED && input.verifiedByApprovedLookup) return "verified";
  if (addressLike) return "not-indexed";
  return "name-miss";
}

export function searchEvidenceMessage(kind: SearchEvidenceKind, scope: "terminal" | "markets"): string {
  const surface = scope === "terminal"
    ? "Robinhood Chain 4663 Discovery"
    : "the DEXOMO catalog and Robinhood Chain 4663 Discovery";
  switch (kind) {
    case "invalid":
      return "That value starts with 0x but is not a 20-byte address or a 32-byte pool id.";
    case "indexed":
      return `Indexed catalog match on ${surface}. This is not a live chain lookup.`;
    case "not-indexed":
      return `This address is well formed. No indexed market on ${surface} matches it. Chain lookup is off, so this is not a claim that the contract is absent.`;
    case "verified":
      return "An approved chain lookup found contract code. That is not an indexed market, and it is not permission to trade.";
    case "lookup-unavailable":
      return "The index could not be read. That is not a verdict on whether a contract exists.";
    case "name-miss":
      return `No indexed name or symbol matches on ${surface}.`;
  }
}
