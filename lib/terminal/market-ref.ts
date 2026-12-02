/**
 * Layer 1 / Layer 2 seam: the stable identity of one Discovery market (a Uniswap V2 pair or V4 pool on
 * Robinhood Chain 4663 that DEXOMO has indexed).
 *
 * PURE: no React, no I/O, no database. Pages (Layer 1) build links and agent attachments from it; agents and
 * intelligence (Layer 2) accept it as their input and read market data through the Discovery API boundary
 * (`/api/discovery/...`, `hooks/use-api.ts`), never through the Discovery database.
 *
 * Identity. `marketKey = "${chainId}:${venueId}:${poolId}"`, the same id as `DiscoveredMarket.id`. For a V2
 * pair `poolId` is the lowercase pair address, for a V4 pool the 32-byte pool id. `poolManager` (the V4
 * PoolManager, which is the venue's factory) is carried for display and for agents only. It is NOT part of the
 * key or the URL: putting it there needs a schema change that has not been authorised.
 */

export const DISCOVERY_CHAIN_ID = 4663;
export const NATIVE_CHAIN_ID = 46630;

export type MarketRef = {
  chainId: number;
  venueId: string;
  /** Lowercase hex: a 20-byte pair address (V2) or a 32-byte pool id (V4). */
  poolId: string;
  /** V4 PoolManager address when known. Informational, never part of identity. */
  poolManager?: string | null;
  /** `${chainId}:${venueId}:${poolId}` — never includes poolManager. */
  marketKey: string;
};

type MarketRefInput = {
  chainId: number | string;
  venueId: string;
  poolId: string;
  poolManager?: string | null;
};

const VENUE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const POOL_ID = /^0x(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const NATIVE_PAIR_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Native-only path prefixes that must never appear on a 4663 Discovery marketHref. */
export const NATIVE_ONLY_PATH_PREFIXES = ["/pairs/", "/tokens/", "/launches/", "/portfolio"] as const;

function chainIdOf(value: number | string): number | null {
  const n = typeof value === "number" ? value : /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function normalizePoolManager(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return ADDRESS.test(trimmed) ? trimmed : null;
}

/** `${chainId}:${venueId}:${poolId}` for already-normalised parts. Use `marketRefFrom` to validate raw input. */
export function marketKeyOf(chainId: number, venueId: string, poolId: string): string {
  return `${chainId}:${venueId}:${poolId}`;
}

/**
 * Validated, normalised reference (venue id and pool id lowercased). null when any part is not a well-formed
 * market identity, so a malformed value can never reach a URL or an agent attachment.
 *
 * `poolManager` is optional and informational only: it is never written into `marketKey`, never appended as a
 * fourth key segment, and never appears in Discovery URLs.
 */
export function marketRefFrom(input: MarketRefInput): MarketRef | null {
  const chainId = chainIdOf(input.chainId);
  const venueId = typeof input.venueId === "string" ? input.venueId.trim().toLowerCase() : "";
  const poolId = typeof input.poolId === "string" ? input.poolId.trim().toLowerCase() : "";
  if (chainId === null || !VENUE_ID.test(venueId) || !POOL_ID.test(poolId)) return null;
  const poolManager = normalizePoolManager(input.poolManager ?? null);
  const marketKey = marketKeyOf(chainId, venueId, poolId);
  // Refuse any attempt to smuggle poolManager into identity (e.g. key already containing a fourth segment).
  if (marketKey.split(":").length !== 3) return null;
  if (poolManager && marketKey.includes(poolManager)) return null;
  return { chainId, venueId, poolId, ...(poolManager ? { poolManager } : {}), marketKey };
}

/** Inverse of `marketKeyOf`. null when the key is not exactly three well-formed parts. */
export function parseMarketKey(key: string): MarketRef | null {
  if (typeof key !== "string") return null;
  const parts = key.split(":");
  // Exactly three segments: chainId, venueId, poolId. A fourth (e.g. poolManager) is rejected.
  if (parts.length !== 3) return null;
  return marketRefFrom({ chainId: parts[0], venueId: parts[1], poolId: parts[2] });
}

/** True when the ref is a Robinhood Chain 4663 Discovery market (never native 46630). */
export function isDiscoveryMarketRef(ref: Pick<MarketRef, "chainId">): boolean {
  return ref.chainId === DISCOVERY_CHAIN_ID;
}

/**
 * The one canonical link to a market page: `/discovery/markets/{chainId}/{venueId}/{poolId}`. Segments are
 * URI-encoded (a no-op for well-formed ids). Layer 1 tables, search, related markets and agent result links
 * all use this instead of spelling the path out.
 *
 * Does not validate — call `marketRefFrom` / `parseMarketKey` first when the input is untrusted. PoolManager
 * is intentionally absent from the path.
 */
export function discoveryMarketHref(ref: Pick<MarketRefInput, "chainId" | "venueId" | "poolId">): string {
  return `/discovery/markets/${encodeURIComponent(String(ref.chainId))}/${encodeURIComponent(ref.venueId)}/${encodeURIComponent(ref.poolId)}`;
}

/**
 * Validated Discovery href, or null when the input is not a well-formed Discovery (4663) market.
 * Prefer this over `discoveryMarketHref` at agent / handoff boundaries.
 */
export function discoveryMarketHrefFrom(input: MarketRefInput | string): string | null {
  const ref = typeof input === "string" ? parseMarketKey(input) : marketRefFrom(input);
  if (!ref || !isDiscoveryMarketRef(ref)) return null;
  return discoveryMarketHref(ref);
}

/** `/discovery/assets/{address}`: every indexed market of one token (4663 only). */
export function discoveryAssetHref(address: string): string {
  return `/discovery/assets/${encodeURIComponent(address)}`;
}

/** `/discovery/assets/{address}/graph`: the wallet/pair graph of one token. */
export function discoveryAssetGraphHref(address: string): string {
  return `${discoveryAssetHref(address)}/graph`;
}

/** The three links a market's agent attachment carries (`MarketAttachment` in components/terminal/market-command.tsx). */
export type MarketLinks = { marketHref: string; researchHref: string; walletsHref: string };

/** All links for a market whose base token is `baseAddress`, so pages never spell these paths out. */
export function marketLinks(ref: Pick<MarketRefInput, "chainId" | "venueId" | "poolId">, baseAddress: string): MarketLinks {
  return {
    marketHref: discoveryMarketHref(ref),
    researchHref: discoveryAssetHref(baseAddress),
    walletsHref: discoveryAssetGraphHref(baseAddress),
  };
}

/**
 * True when a path is a native-only route (pairs / tokens / launches / portfolio). Discovery (4663)
 * marketHref values must never match these.
 */
export function isNativeOnlyPath(href: string | null | undefined): boolean {
  if (typeof href !== "string" || !href.startsWith("/")) return false;
  return NATIVE_ONLY_PATH_PREFIXES.some((prefix) => href === prefix || href.startsWith(prefix));
}

/** True when href is exactly `/discovery/markets/{chainId}/{venueId}/{poolId}` for a valid Discovery ref. */
export function isDiscoveryMarketHref(href: string | null | undefined): boolean {
  if (typeof href !== "string") return false;
  const match = /^\/discovery\/markets\/([^/]+)\/([^/]+)\/([^/]+)\/?$/.exec(href);
  if (!match) return false;
  const ref = marketRefFrom({
    chainId: decodeURIComponent(match[1]),
    venueId: decodeURIComponent(match[2]),
    poolId: decodeURIComponent(match[3]),
  });
  return ref != null && isDiscoveryMarketRef(ref);
}

/**
 * Resolve a market page href from a stored pairId / marketKey (agent results, handoffs).
 *
 * - Discovery market key (`4663:venue:poolId`) → exact `/discovery/markets/...` (never `/pairs/` or `/tokens/`).
 * - Native market key (`46630:…:poolId`) → `/pairs/{poolId}`.
 * - Native pair id (MARKET_ID shape) → `/pairs/{id}`.
 * - Else → `/tokens/{base}` when a base address is known, otherwise null.
 */
export function marketHrefFromIdentity(input: {
  pairId?: string | null;
  marketKey?: string | null;
  baseToken?: string | null;
}): string | null {
  const candidates = [input.pairId, input.marketKey].filter((value): value is string => typeof value === "string" && value.length > 0);
  for (const candidate of candidates) {
    const ref = parseMarketKey(candidate);
    if (ref && isDiscoveryMarketRef(ref)) return discoveryMarketHref(ref);
    if (ref && ref.chainId === NATIVE_CHAIN_ID) return `/pairs/${ref.poolId}`;
  }
  const pairId = input.pairId;
  if (pairId && NATIVE_PAIR_ID.test(pairId) && !pairId.includes(":")) {
    // Never route a Discovery-shaped value through native pairs (colons already excluded; reject 4663 prefix).
    if (pairId.startsWith(`${DISCOVERY_CHAIN_ID}`)) return null;
    return `/pairs/${pairId}`;
  }
  const base = typeof input.baseToken === "string" && ADDRESS.test(input.baseToken.toLowerCase()) ? input.baseToken.toLowerCase() : null;
  return base ? `/tokens/${base}` : null;
}
