import type { SearchPayload } from "@/lib/data/types";
import { searchDiscoveryApi } from "@/lib/discovery/queries";
import { venueChipLabel } from "@/lib/discovery/graph-model";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";
import { discoveryAssetHref, discoveryMarketHref, marketRefFrom } from "@/lib/terminal/market-ref";
import { presentContractSearch } from "@/lib/home/search-identity";

type MarketHit = SearchPayload["markets"][number];
type TokenHit = NonNullable<SearchPayload["tokens"]>[number];

function knownNumber(v: string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function compareKnownDesc(a: number | null, b: number | null): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return b - a;
}

function markPrimary(markets: MarketHit[]): MarketHit[] {
  if (markets.length < 2) return markets;
  const ranked = [...markets].sort((a, b) => {
    const byLiquidity = compareKnownDesc(knownNumber(a.liquidityUsd), knownNumber(b.liquidityUsd));
    if (byLiquidity !== 0) return byLiquidity;
    return compareKnownDesc(knownNumber(a.volume24hUsd), knownNumber(b.volume24hUsd));
  });
  const top = ranked[0];
  const second = ranked[1];
  if (!top || !second) return markets;
  const topLiq = knownNumber(top.liquidityUsd);
  const secondLiq = knownNumber(second.liquidityUsd);
  // Missing liquidity is unknown. It does not count as zero and cannot win "primary".
  const clear = topLiq != null && secondLiq != null && topLiq > 0 && (secondLiq === 0 || topLiq >= secondLiq * 2);
  return markets.map((m) => ({
    ...m,
    primary: Boolean(clear && m.pairId === top.pairId),
  }));
}

function uniqMarkets(markets: MarketHit[]): MarketHit[] {
  const seen = new Set<string>();
  const out: MarketHit[] = [];
  for (const m of markets) {
    if (seen.has(m.pairId)) continue;
    seen.add(m.pairId);
    out.push(m);
  }
  return out;
}

/** True for a 20-byte address or 32-byte V4 PoolId (checksummed or lowercase). */
export function isDiscoveryPoolOrAddressQuery(q: string): boolean {
  const trimmed = q.trim();
  return /^0x[0-9a-fA-F]{40}$/.test(trimmed) || /^0x[0-9a-fA-F]{64}$/.test(trimmed);
}

function discoveryMarketHitHref(m: {
  chainId: number;
  venueId: string;
  poolId: string;
}): string {
  const ref = marketRefFrom({ chainId: m.chainId, venueId: m.venueId, poolId: m.poolId });
  if (ref) return discoveryMarketHref(ref);
  // Fallback only if identity validation rejects (should not happen for indexed rows).
  return `/discovery/markets/${encodeURIComponent(String(m.chainId))}/${encodeURIComponent(m.venueId)}/${encodeURIComponent(m.poolId)}`;
}

/**
 * Merge Robinhood Discovery (4663) hits into a DEXOMO search payload.
 * Discovery rows use canonical `discoveryMarketHref` / `discoveryAssetHref` links.
 * Address and V4 PoolId queries match checksummed and lowercase forms via the Discovery search API.
 */
export async function mergeDiscoverySearch(
  base: SearchPayload,
  q: string,
  options: { requireDiscovery?: boolean; discovery?: Parameters<typeof searchDiscoveryApi>[2] } = {},
): Promise<SearchPayload> {
  let discovered: Awaited<ReturnType<typeof searchDiscoveryApi>>;
  try {
    discovered = await searchDiscoveryApi(q, undefined, options.discovery);
  } catch (error) {
    if (options.requireDiscovery) throw error;
    return base;
  }

  const pairFiMarkets: MarketHit[] = (base.markets ?? []).map((m) => ({
    ...m,
    href: m.href ?? `/pairs/${m.pairId}`,
    venueLabel: m.venueLabel ?? "DEXOMO",
    source: m.source ?? "pairfi",
  }));
  const exactPool = isDiscoveryPoolOrAddressQuery(q) && /^0x[0-9a-fA-F]{64}$/.test(q.trim())
    || discovered.markets.some((m) => m.poolId.toLowerCase() === q.trim().toLowerCase());
  const discoveryMarkets: MarketHit[] = (discovered.markets ?? []).map((m) => ({
    resultKind: exactPool ? "pool" : "pair",
    poolCount: 1,
    poolCountLowerBound: discovered.markets.length >= 50,
    pairId: m.marketKey,
    symbol: m.pair.replace("/", " / "),
    name: m.base.name ?? m.base.symbol ?? m.pair,
    status: m.status,
    priceUsd: m.priceUsd,
    volume24hUsd: m.volume24hUsd,
    href: discoveryMarketHitHref(m),
    venueLabel: venueChipLabel({ classification: m.classification, venueName: m.venueName, venueId: m.venueId }),
    source: "discovery",
    liquidityUsd: m.liquidityUsd,
    baseAddress: m.base.address,
    quoteAddress: m.quote.address,
  }));
  const markets = uniqMarkets([...pairFiMarkets, ...discoveryMarkets]).slice(0, 24);

  const tokenMap = new Map<string, TokenHit>();
  for (const t of base.tokens ?? []) {
    const addr = t.address.toLowerCase();
    tokenMap.set(`native:${addr}`, {
      ...t,
      source: t.source ?? "pairfi",
      href: t.href ?? `/tokens/${t.address}`,
      markets: markPrimary(pairFiMarkets.filter((m) => m.baseAddress?.toLowerCase() === addr)),
    });
  }
  for (const a of discovered.assets ?? []) {
    const addr = a.address.toLowerCase();
    const related = discoveryMarkets.filter(
      (m) => m.baseAddress?.toLowerCase() === addr || m.quoteAddress?.toLowerCase() === addr,
    );
    const existing = tokenMap.get(`4663:${addr}`);
    if (existing) {
      existing.markets = markPrimary(uniqMarkets([...(existing.markets ?? []), ...related]));
      existing.marketCount = existing.markets.length || existing.marketCount;
    } else {
      tokenMap.set(`4663:${addr}`, {
        address: a.address,
        symbol: a.symbol ?? `${a.address.slice(0, 6)}…`,
        name: a.name ?? a.symbol ?? "Unknown",
        creator: "",
        marketCount: related.length,
        source: "discovery",
        href: discoveryAssetHref(a.address),
        markets: markPrimary(related),
      });
    }
  }

  const addr = normalizeDiscoveryAddress(q);
  if (addr) {
    const extra = markets.filter(
      (m) => m.baseAddress?.toLowerCase() === addr || m.quoteAddress?.toLowerCase() === addr,
    );
    const token = tokenMap.get(`4663:${addr}`);
    if (token) {
      token.markets = markPrimary(uniqMarkets([...(token.markets ?? []), ...extra]));
      token.marketCount = token.markets.length;
    }
  }

  const identity = "identity" in discovered ? discovered.identity ?? null : null;
  const presented = presentContractSearch(identity, q, markets);
  if (
    addr &&
    presented &&
    identity?.contractExists === true &&
    (identity.resolution === "erc20_compatible" || identity.resolution === "partial_metadata") &&
    !tokenMap.has(`4663:${addr}`)
  ) {
    const related = markets.filter(
      (m) => m.baseAddress?.toLowerCase() === addr || m.quoteAddress?.toLowerCase() === addr,
    );
    tokenMap.set(`4663:${addr}`, {
      address: addr,
      symbol: presented.symbol ?? `${addr.slice(0, 6)}…`,
      name: presented.name ?? presented.heading,
      creator: "",
      marketCount: related.length,
      source: "discovery",
      href: discovered.assets?.some((asset) => asset.address.toLowerCase() === addr) ? discoveryAssetHref(addr) : undefined,
      markets: markPrimary(related),
    });
  }

  return {
    ...base,
    markets,
    tokens: [...tokenMap.values()].slice(0, 10),
    ...("queryStatus" in discovered && discovered.queryStatus ? { queryStatus: discovered.queryStatus } : {}),
    identity,
  };
}

/**
 * Discovery-only search payload for the 4663 terminal surface.
 * Never includes native DEXOMO (46630) rows.
 */
export async function discoveryOnlySearch(
  q: string,
  options: { discovery?: Parameters<typeof searchDiscoveryApi>[2] } = {},
): Promise<SearchPayload> {
  const empty = {
    markets: [],
    assets: [],
    tokens: [],
    narratives: [],
    creators: [],
  } as unknown as SearchPayload;
  return mergeDiscoverySearch(empty, q, { requireDiscovery: true, discovery: options.discovery });
}
