/**
 * Exact-address search identity for Robinhood Chain 4663.
 *
 * The dApp search route and the discovery search route both reach
 * searchDiscoveryApi. A chain read happens only when DISCOVERY_CA_CHAIN_LOOKUP
 * is exactly "1" and DISCOVERY_RPC_URL is set. Shared live RPC URLs are not
 * inherited. This file does not open a socket. The reader it returns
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
import {
  guardedContractLookup,
  lookupProviderFingerprint,
} from "@/lib/discovery/ca-lookup-guard";
import { createReadOnlyContractReader } from "@/lib/discovery/ca-search-reader";
import { isPublicRobinhoodRpc } from "@/lib/discovery/venues";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";
import type { RpcAdmissionStore } from "@/lib/discovery/ca-rpc-admission";

/**
 * This constant is not read by `/api/search` or `/api/discovery/search`.
 * Both routes use configuredContractSearchReader. That function returns null
 * unless DISCOVERY_CA_CHAIN_LOOKUP is exactly "1" and DISCOVERY_RPC_URL is set,
 * so neither route is index-only while the other can read the chain. False
 * records that this build does not turn the gate on.
 */
export const CONTRACT_SEARCH_READER_CONFIGURED = false;

export function configuredContractSearchReader(env: LookupEnv = process.env): ReadOnlyChainProvider | null {
  if (!caChainLookupEnabled(env)) return null;
  // Search identity reads DISCOVERY_RPC_URL only. Shared live RPC names and the
  // public Robinhood endpoint are not inherited, even when the lookup gate is on.
  const url = env.DISCOVERY_RPC_URL?.trim() ?? "";
  if (!url) return null;
  if (isPublicRobinhoodRpc(url) && env.DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED !== "1") return null;
  try {
    return createReadOnlyContractReader({ url });
  } catch {
    return null;
  }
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
  /** True when this identity reuses an earlier observation. Block and time stay original. */
  cached: boolean;
  /** Set when lookup was refused for rate, concurrency, or shared admission. Never means absence. */
  limit: null | "throttled" | "saturated" | "admission";
  claims: SearchIdentityClaims;
};

/**
 * Chain identity for one search query.
 * Returns null for a disabled gate, ordinary text, and an empty query.
 * Invalid hex, V4 pool ids, and wrong chains do not receive the reader.
 * A 20-byte 4663 address receives the injected reader, which may be null.
 */
function toSearchIdentity(identified: ContractIdentification): SearchIdentityResult {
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
    cached: false,
    limit: null,
    claims: {
      chainIdentity: identified.resolution,
      marketExistence: "index",
      liquidityVerified: false,
      legitimacyProven: false,
      tradingEligibility: "not_assessed",
    },
  };
}

function limitedIdentity(
  reason: "throttled" | "saturated" | "admission",
  indexedMarketCount: number,
): SearchIdentityResult {
  return {
    enabled: true,
    calls: 0,
    timedOut: false,
    disagreement: false,
    lookupKind: "address",
    resolution: "rpc_unavailable",
    contractExists: null,
    supportedToken: null,
    proxySuspected: false,
    metadata: {
      decimals: { status: "missing" },
      symbol: { status: "missing" },
      name: { status: "missing" },
    },
    metadataStatus: "not_read",
    source: "injected_provider",
    observedBlock: null,
    observedAt: null,
    indexedMarketCount,
    outcome: {
      code: "UNVERIFIED",
      reason: reason === "throttled"
        ? "Contract lookup was throttled. This is not a claim that the contract is absent."
        : reason === "saturated"
          ? "Contract lookup capacity is full. This is not a claim that the contract is absent."
          : "Contract lookup admission was denied. This is not a claim that the contract is absent.",
    },
    implementation: null,
    writes: 0,
    liquidityAssessed: false,
    safetyAssessed: false,
    legitimacyProven: false,
    tradingEligibility: "not_assessed",
    cached: false,
    limit: reason,
    claims: {
      chainIdentity: "rpc_unavailable",
      marketExistence: "index",
      liquidityVerified: false,
      legitimacyProven: false,
      tradingEligibility: "not_assessed",
    },
  };
}

export async function identifySearchQuery(input: {
  q: string;
  chainId?: number | string | null;
  indexedMarkets?: readonly IndexedMarketEvidence[];
  env?: LookupEnv;
  reader?: ReadOnlyChainProvider | null;
  now?: () => string;
  clock?: () => number;
  clientId?: string;
  nowMs?: () => number;
  admissionStore?: RpcAdmissionStore | null;
}): Promise<SearchIdentityResult | null> {
  const env = input.env ?? {};
  if (!caChainLookupEnabled(env)) return null;
  const query = input.q.trim();
  const chain = parseDiscoverySearchChain(input.chainId);
  const kind = chain.supported ? parseCaLookupKind(query) : "wrong_chain";
  if (kind === "text" || kind === "empty") return null;
  const markets = input.indexedMarkets ?? [];
  const reader = kind === "ambiguous_address" ? input.reader ?? null : undefined;
  const run = async () => toSearchIdentity(await identifyContract({
    query,
    requestedChainId: input.chainId,
    env,
    indexedMarkets: markets,
    now: input.now,
    clock: input.clock,
    truncated: markets.length >= 50,
    provider: reader,
  }));
  if (kind !== "ambiguous_address" || !reader) return run();
  const address = normalizeDiscoveryAddress(query);
  if (!address) return run();
  return guardedContractLookup({
    chainId: ROBINHOOD_CHAIN_ID,
    address,
    clientId: input.clientId?.trim() || "direct",
    fingerprint: lookupProviderFingerprint(env, reader),
    nowMs: input.nowMs ?? Date.now,
    indexedMarketCount: markets.length,
    env,
    admissionStore: input.admissionStore,
    run,
    limited: (reason) => limitedIdentity(reason, markets.length),
  });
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
  options?: {
    env?: LookupEnv;
    reader?: ReadOnlyChainProvider | null;
    clientId?: string;
    nowMs?: () => number;
    admissionStore?: RpcAdmissionStore | null;
  },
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
    clientId: options?.clientId,
    nowMs: options?.nowMs,
    admissionStore: options?.admissionStore,
  });
  return { ...payload, identity };
}
