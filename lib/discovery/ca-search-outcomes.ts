/**
 * Contract-address search outcome model.
 *
 * The live search path (`searchDiscoveryApi`) matches indexed Discovery rows.
 * It does not read bytecode, factory coverage, or price evidence, so it cannot
 * separate cases A–G. Callers must pass facts from a chain read and the index.
 * Null facts stay unverified. This module does not query RPC or PostgreSQL.
 */

export type CaSearchCase = "A" | "B" | "C" | "D" | "E" | "F" | "G";

export type CaSearchClassification = {
  code: CaSearchCase | "UNVERIFIED";
  reason: string;
};

export type CaSearchFacts = {
  selectedChainSupported: boolean;
  /** Null until an eth_getCode or equivalent read on the selected chain. */
  contractExists: boolean | null;
  /** Null until a supported token interface is actually checked. */
  supportedToken: boolean | null;
  /** Null until supported factories have been queried for this token. */
  supportedPoolOnChain: boolean | null;
  /** Null until unsupported-protocol detection exists. Today it does not. */
  unsupportedPoolOnChain: boolean | null;
  assetIndexed: boolean;
  poolIndexed: boolean;
  priceVerified: boolean;
  liquidityVerified: boolean;
  /**
   * none: no factory scan.
   * known_factories_only: the verified V2/V4 factories were queried. That cannot prove case C.
   * exhaustive: an approved coverage source ruled out other protocols. Not available in this build.
   */
  protocolCoverage?: "none" | "known_factories_only" | "exhaustive";
};

export function currentIndexedSearchCanSeparateExistenceCases(): false {
  return false;
}

export function classifyCaSearch(facts: CaSearchFacts): CaSearchClassification {
  if (!facts.selectedChainSupported) {
    return { code: "UNVERIFIED", reason: "Selected chain is outside the verified Discovery network set." };
  }
  if (facts.contractExists == null) {
    return { code: "UNVERIFIED", reason: "Contract existence was not read from the selected chain." };
  }
  if (!facts.contractExists) {
    return { code: "A", reason: "Contract does not exist on the selected chain." };
  }
  if (facts.supportedToken == null) {
    return { code: "UNVERIFIED", reason: "Token interface was not verified." };
  }
  if (!facts.supportedToken) {
    return { code: "B", reason: "Contract exists but is not a supported token." };
  }
  if (facts.poolIndexed && facts.supportedPoolOnChain === false) {
    return { code: "UNVERIFIED", reason: "An indexed pool contradicts a no-supported-pool fact." };
  }
  if (
    facts.unsupportedPoolOnChain === true &&
    facts.supportedPoolOnChain === false &&
    !facts.poolIndexed
  ) {
    return { code: "D", reason: "Token has a pool in an unsupported protocol and no supported indexed pool." };
  }
  if (facts.supportedPoolOnChain === true && !facts.poolIndexed) {
    return { code: "E", reason: "A supported pool was observed on chain and is not in the index yet." };
  }
  if (facts.supportedPoolOnChain == null) {
    return {
      code: "UNVERIFIED",
      reason: "Factory coverage was not read. An empty index is not case C, D, or E.",
    };
  }
  if (facts.supportedPoolOnChain === false && !facts.poolIndexed) {
    if (facts.protocolCoverage !== "exhaustive") {
      return {
        code: "UNVERIFIED",
        reason: "Known factories do not prove that no pool exists. Case C stays unavailable.",
      };
    }
    return { code: "C", reason: "Valid token with no pool after exhaustive protocol coverage." };
  }
  if (!facts.poolIndexed) {
    return { code: "E", reason: "Token or pool has not yet been indexed." };
  }
  if (!facts.priceVerified || !facts.liquidityVerified) {
    return { code: "F", reason: "Token and pool exist but pricing or liquidity cannot be verified." };
  }
  return { code: "G", reason: "Token is fully indexed with adequate price and liquidity evidence." };
}
