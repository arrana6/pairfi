import type { SearchPayload } from "@/lib/data/types";
import { searchDiscoveryApi } from "@/lib/discovery/queries";
import { venueChipLabel } from "@/lib/discovery/graph-model";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";

type MarketHit = SearchPayload["markets"][number];
type TokenHit = NonNullable<SearchPayload["tokens"]>[number];

function num(v: string | number | null | undefined): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function markPrimary(markets: MarketHit[]): MarketHit[] {
  if (markets.length < 2) return markets;
  const ranked = [...markets].sort((a, b) => num(b.liquidityUsd) - num(a.liquidityUsd) || num(b.volume24hUsd) - num(a.volume24hUsd));
  const top = ranked[0];
  const second = ranked[1];
  if (!top) return markets;
  const topLiq = num(top.liquidityUsd);
  const secondLiq = num(second?.liquidityUsd);
  const clear = topLiq > 0 && (secondLiq === 0 || topLiq >= secondLiq * 2);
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

export async function mergeDiscoverySearch(base: SearchPayload, q: string): Promise<SearchPayload> {
  let discovered: Awaited<ReturnType<typeof searchDiscoveryApi>>;
  try {
    discovered = await searchDiscoveryApi(q);
  } catch {
    return base;
  }

  const pairFiMarkets: MarketHit[] = (base.markets ?? []).map((m) => ({
    ...m,
    href: m.href ?? `/pairs/${m.pairId}`,
    venueLabel: m.venueLabel ?? "PairFi",
    source: m.source ?? "pairfi",
  }));
  const discoveryMarkets: MarketHit[] = (discovered.markets ?? []).map((m) => ({
    pairId: m.marketKey,
    symbol: m.pair.replace("/", " / "),
    name: m.base.name ?? m.base.symbol ?? m.pair,
    status: m.status,
    priceUsd: m.priceUsd,
    volume24hUsd: m.volume24hUsd,
    href: `/discovery/markets/${m.chainId}/${m.venueId}/${encodeURIComponent(m.poolId)}`,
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
    tokenMap.set(addr, {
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
    const existing = tokenMap.get(addr);
    if (existing) {
      existing.markets = markPrimary(uniqMarkets([...(existing.markets ?? []), ...related]));
      existing.marketCount = existing.markets.length || existing.marketCount;
    } else {
      tokenMap.set(addr, {
        address: a.address,
        symbol: a.symbol ?? `${a.address.slice(0, 6)}…`,
        name: a.name ?? a.symbol ?? "Unknown",
        creator: "",
        marketCount: related.length,
        source: "discovery",
        href: `/tokens/${a.address}`,
        markets: markPrimary(related),
      });
    }
  }

  const addr = normalizeDiscoveryAddress(q);
  if (addr) {
    const extra = markets.filter(
      (m) => m.baseAddress?.toLowerCase() === addr || m.quoteAddress?.toLowerCase() === addr,
    );
    const token = tokenMap.get(addr);
    if (token) {
      token.markets = markPrimary(uniqMarkets([...(token.markets ?? []), ...extra]));
      token.marketCount = token.markets.length;
    }
  }

  return {
    ...base,
    markets,
    tokens: [...tokenMap.values()].slice(0, 10),
  };
}
