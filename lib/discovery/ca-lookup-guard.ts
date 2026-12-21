/**
 * Process-local protection for contract identification.
 * Gate and provider checks happen before this module is asked to cache or read.
 * These counters are not a deployment-wide RPC boundary.
 */
import { createHash } from "node:crypto";
import type { ReadOnlyChainProvider } from "@/lib/discovery/ca-chain-lookup";
import type { SearchIdentityResult } from "@/lib/discovery/ca-search-integration";
import { approvedDiscoveryTransportUrls } from "@/lib/discovery/venues";
import {
  admitDiscoveryRpcLookup,
  leaseHasRpcBudget,
  releaseDiscoveryRpcLookup,
  type RpcAdmissionStore,
} from "@/lib/discovery/ca-rpc-admission";

export const CA_LOOKUP_MAX_CONCURRENT = 4;
export const CA_LOOKUP_CLIENT_LIMIT = 10;
export const CA_LOOKUP_CLIENT_WINDOW_MS = 60_000;
export const CA_LOOKUP_SUCCESS_TTL_MS = 5 * 60_000;
export const CA_LOOKUP_EMPTY_TTL_MS = 15_000;
export const CA_LOOKUP_FAILURE_TTL_MS = 5_000;
export const CA_LOOKUP_CACHE_MAX = 1_000;

type CacheKind = "success" | "empty" | "failure";

type CacheEntry = {
  identity: SearchIdentityResult;
  expiresAt: number;
  kind: CacheKind;
};

type ClientWindow = { count: number; resetAt: number };

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<SearchIdentityResult>>();
const clients = new Map<string, ClientWindow>();
const readerIds = new WeakMap<ReadOnlyChainProvider, string>();
let readerSeq = 0;
let concurrent = 0;

export function resetContractLookupGuardForTests() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Contract lookup guard test reset is refused in production.");
  }
  cache.clear();
  inflight.clear();
  clients.clear();
  readerIdsClear();
  concurrent = 0;
}

function readerIdsClear() {
  readerSeq = 0;
}

export function lookupCacheSizeForTests(): number {
  return cache.size;
}

export function lookupProviderFingerprint(
  env: Record<string, string | undefined>,
  reader: ReadOnlyChainProvider,
): string {
  const url = approvedDiscoveryTransportUrls(env)[0];
  if (url) {
    const fallback = env.DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED === "1" ? "1" : "0";
    return `url:${createHash("sha256").update(`${url}|${fallback}`).digest("hex")}`;
  }
  const existing = readerIds.get(reader);
  if (existing) return existing;
  readerSeq += 1;
  const created = `injected:${readerSeq}`;
  readerIds.set(reader, created);
  return created;
}

export function lookupCacheKey(chainId: number, address: string, fingerprint: string): string {
  return `${chainId}:${address.toLowerCase()}:${fingerprint}`;
}

function ttlFor(identity: SearchIdentityResult): { kind: CacheKind; ttl: number } | null {
  if (identity.resolution === "no_deployed_contract" && identity.contractExists === false) {
    return { kind: "empty", ttl: CA_LOOKUP_EMPTY_TTL_MS };
  }
  if (identity.contractExists === true) {
    return { kind: "success", ttl: CA_LOOKUP_SUCCESS_TTL_MS };
  }
  if (identity.resolution === "rpc_unavailable" || identity.resolution === "unsupported_or_inconclusive") {
    return { kind: "failure", ttl: CA_LOOKUP_FAILURE_TTL_MS };
  }
  return null;
}

function remember(key: string, identity: SearchIdentityResult, now: number) {
  const ttl = ttlFor(identity);
  if (!ttl) return;
  if (cache.has(key)) cache.delete(key);
  cache.set(key, {
    identity: { ...identity, cached: false, limit: null },
    expiresAt: now + ttl.ttl,
    kind: ttl.kind,
  });
  while (cache.size > CA_LOOKUP_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest == null) break;
    cache.delete(oldest);
  }
}

function cachedHit(key: string, now: number): SearchIdentityResult | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.identity;
}

function takeClientSlot(clientId: string, now: number): boolean {
  const current = clients.get(clientId);
  if (!current || current.resetAt <= now) {
    clients.set(clientId, { count: 1, resetAt: now + CA_LOOKUP_CLIENT_WINDOW_MS });
    return true;
  }
  if (current.count >= CA_LOOKUP_CLIENT_LIMIT) return false;
  current.count += 1;
  return true;
}

export function overlayLookupIdentity(
  identity: SearchIdentityResult,
  indexedMarketCount: number,
  cached: boolean,
): SearchIdentityResult {
  return {
    ...identity,
    calls: cached ? 0 : identity.calls,
    indexedMarketCount,
    cached,
    claims: {
      ...identity.claims,
      liquidityVerified: false,
      legitimacyProven: false,
      tradingEligibility: "not_assessed",
    },
    liquidityAssessed: false,
    safetyAssessed: false,
    legitimacyProven: false,
    tradingEligibility: "not_assessed",
  };
}

export async function guardedContractLookup(input: {
  chainId: number;
  address: string;
  clientId: string;
  fingerprint: string;
  nowMs: () => number;
  indexedMarketCount: number;
  env?: Record<string, string | undefined>;
  admissionStore?: RpcAdmissionStore | null;
  run: () => Promise<SearchIdentityResult>;
  limited: (reason: "throttled" | "saturated" | "admission") => SearchIdentityResult;
}): Promise<SearchIdentityResult> {
  const key = lookupCacheKey(input.chainId, input.address, input.fingerprint);
  const now = input.nowMs();
  const hit = cachedHit(key, now);
  if (hit) return overlayLookupIdentity(hit, input.indexedMarketCount, true);

  const pending = inflight.get(key);
  if (pending) {
    const shared = await pending;
    return overlayLookupIdentity(shared, input.indexedMarketCount, shared.cached === true);
  }

  if (!takeClientSlot(input.clientId, now)) {
    return overlayLookupIdentity(input.limited("throttled"), input.indexedMarketCount, false);
  }
  if (concurrent >= CA_LOOKUP_MAX_CONCURRENT) {
    return overlayLookupIdentity(input.limited("saturated"), input.indexedMarketCount, false);
  }

  concurrent += 1;
  const work = (async () => {
    let lease: { leaseId: string; owner: string; leaseMs: number; admittedAtMs: number } | null = null;
    try {
      const admitted = await admitDiscoveryRpcLookup({
        env: input.env,
        nowMs: input.nowMs,
        store: input.admissionStore,
      });
      if (!admitted.ok) {
        return input.limited("admission");
      }
      lease = admitted.lease;
      if (!leaseHasRpcBudget(lease, input.nowMs())) {
        return input.limited("admission");
      }
      const identity = await input.run();
      remember(key, identity, input.nowMs());
      return identity;
    } finally {
      if (lease) {
        await releaseDiscoveryRpcLookup({
          lease,
          env: input.env,
          store: input.admissionStore,
        });
      }
      concurrent -= 1;
      inflight.delete(key);
    }
  })();
  inflight.set(key, work);
  const identity = await work;
  return overlayLookupIdentity(identity, input.indexedMarketCount, false);
}
