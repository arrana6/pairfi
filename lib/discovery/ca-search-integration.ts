/**
 * Exact-address search identity for Robinhood Chain 4663.
 *
 * The dApp search route and the discovery search route both reach
 * searchDiscoveryApi. A chain read happens only when DISCOVERY_CA_CHAIN_LOOKUP
 * is exactly "1". This file does not open a socket. The reader it returns
 * performs one HTTP request per method, with no retry.
 *
 * Index rows stay on caSearch. Identity, market existence, liquidity,
 * legitimacy, and trading eligibility are separate claims.
 */
import {
  caChainLookupEnabled,
  identifyContract,
  type ContractIdentification,
  type IndexedMarketEvidence,
  type LookupEnv,
  type ReadOnlyChainProvider,
} from "@/lib/discovery/ca-chain-lookup";
import { parseCaLookupKind, parseDiscoverySearchChain } from "@/lib/discovery/ca-search-plan";
import { createReadOnlyContractReader } from "@/lib/discovery/ca-search-reader";
import { approvedDiscoveryTransportUrls } from "@/lib/discovery/venues";

/**
 * This constant is not read by `/api/search` or `/api/discovery/search`.
 * Both routes use configuredContractSearchReader. That function returns null
 * unless DISCOVERY_CA_CHAIN_LOOKUP is exactly "1", so neither route is
 * index-only while the other can read the chain. False records that this
 * build does not turn the gate on.
 */
export const CONTRACT_SEARCH_READER_CONFIGURED = false;

export function configuredContractSearchReader(env: LookupEnv = process.env): ReadOnlyChainProvider | null {
  if (!caChainLookupEnabled(env)) return null;
  const url = approvedDiscoveryTransportUrls(env)[0];
  if (!url) return null;
  return createReadOnlyContractReader({ url });
}

export type SearchIdentityClaims = {
  chainIdentity: ContractIdentification["resolution"];
  /** Pools are the index `markets` array. This result does not prove one. */
  marketExistence: "index";
  liquidityVerified: false;
  legitimacyProven: false;
  tradingEligibility: "not_assessed";
};

export type SearchIdentityResult = {
  enabled: true;
  calls: number;
  timedOut: boolean;
  disagreement: boolean;
  lookupKind: ContractIdentification["lookupKind"];
  resolution: ContractIdentification["resolution"];
  contractExists: boolean | null;
  supportedToken: boolean | null;
  proxySuspected: boolean;
  metadata: ContractIdentification["metadata"];
  metadataStatus: ContractIdentification["metadataStatus"];
  source: ContractIdentification["source"];
  observedBlock: number | null;
  observedAt: string | null;
  indexedMarketCount: number;
  outcome: ContractIdentification["outcome"];
  implementation: null;
  writes: 0;
  liquidityAssessed: false;
  safetyAssessed: false;
  legitimacyProven: false;
  tradingEligibility: "not_assessed";
  claims: SearchIdentityClaims;
};

/**
 * Chain identity for one search query.
 * Returns null for a disabled gate, ordinary text, and an empty query.
 * Invalid hex, V4 pool ids, and wrong chains do not receive the reader.
 * A 20-byte 4663 address receives the injected reader, which may be null.
 */
export async function identifySearchQuery(input: {
  q: string;
  chainId?: number | string | null;
  indexedMarkets?: readonly IndexedMarketEvidence[];
  env?: LookupEnv;
  reader?: ReadOnlyChainProvider | null;
  now?: () => string;
  clock?: () => number;
}): Promise<SearchIdentityResult | null> {
  const env = input.env ?? {};
  if (!caChainLookupEnabled(env)) return null;
  const query = input.q.trim();
  const chain = parseDiscoverySearchChain(input.chainId);
  const kind = chain.supported ? parseCaLookupKind(query) : "wrong_chain";
  if (kind === "text" || kind === "empty") return null;
  const markets = input.indexedMarkets ?? [];
  const identified = await identifyContract({
    query,
    requestedChainId: input.chainId,
    env,
    indexedMarkets: markets,
    now: input.now,
    clock: input.clock,
    truncated: markets.length >= 50,
    provider: kind === "ambiguous_address" ? input.reader ?? null : undefined,
  });
  return {
    enabled: true,
    calls: identified.calls,
    timedOut: identified.timedOut,
    disagreement: identified.disagreement,
    lookupKind: identified.lookupKind,
    resolution: identified.resolution,
    contractExists: identified.contractExists,
    supportedToken: identified.supportedToken,
    proxySuspected: identified.proxySuspected,
    metadata: identified.metadata,
    metadataStatus: identified.metadataStatus,
    source: identified.source,
    observedBlock: identified.observedBlock,
    observedAt: identified.observedAt,
    indexedMarketCount: identified.indexedMarketCount,
    outcome: identified.outcome,
    implementation: null,
    writes: 0,
    liquidityAssessed: false,
    safetyAssessed: false,
    legitimacyProven: false,
    tradingEligibility: "not_assessed",
    claims: {
      chainIdentity: identified.resolution,
      marketExistence: "index",
      liquidityVerified: false,
      legitimacyProven: false,
      tradingEligibility: "not_assessed",
    },
  };
}

type RemoteSearchPayload = {
  markets?: { venueId?: string; poolId?: string }[];
  identity?: SearchIdentityResult | null;
};

/**
 * The local gate wins. A remote identity is removed when the gate is off, so
 * a forwarded "no deployed contract" cannot bypass DISCOVERY_CA_CHAIN_LOOKUP.
 * A remote identity object is reused when the gate is on. A missing or null
 * identity gets one local read and is not tried again.
 */
export async function withSearchIdentity<T extends RemoteSearchPayload>(
  q: string,
  chainId: number | undefined,
  payload: T,
  options?: { env?: LookupEnv; reader?: ReadOnlyChainProvider | null },
): Promise<T & { identity: SearchIdentityResult | null }> {
  const env = options?.env ?? process.env;
  if (!caChainLookupEnabled(env)) return { ...payload, identity: null };
  if (payload && typeof payload === "object" && payload.identity) {
    return payload as T & { identity: SearchIdentityResult | null };
  }
  const reader = options && Object.prototype.hasOwnProperty.call(options, "reader")
    ? options.reader ?? null
    : configuredContractSearchReader(env);
  const markets = Array.isArray(payload?.markets) ? payload.markets : [];
  const identity = await identifySearchQuery({
    q,
    chainId,
    indexedMarkets: markets.flatMap((market) =>
      market.venueId && market.poolId ? [{ venue: market.venueId, poolId: market.poolId }] : [],
    ),
    env,
    reader,
  });
  return { ...payload, identity };
}
