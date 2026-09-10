import { cached, cacheKey } from "@/lib/data/cache";
import { CMC_PRO_API, CMC_PUBLIC_API, CMC_PLATFORM_CHAIN_ID, cmcApiKey } from "@/lib/data/config";
import { fetchJsonOrNull } from "@/lib/data/http";
import type { LivePool, LiveToken } from "@/lib/data/types";

type CmcPlatform = { id?: number; n?: string; chId?: number; dn?: string };

function headers(): Record<string, string> {
  const key = cmcApiKey();
  return key ? { "X-CMC_PRO_API_KEY": key } : {};
}

function stub(address: string, symbol: string, name: string, decimals = 18): LiveToken {
  return {
    address: address.toLowerCase(),
    symbol,
    name,
    decimals,
    imageUrl: null,
    coingeckoId: null,
    categories: [],
    description: null,
    website: null,
    twitter: null,
    telegram: null,
    discord: null,
    priceUsd: null,
    change24h: null,
    totalSupply: null,
    fdvUsd: null,
    marketCapUsd: null,
  };
}

export async function cmcRobinhoodSupported(): Promise<{ id: number | null; name: string | null }> {
  return cached(cacheKey(["cmc", "platform"]), 6 * 60 * 60_000, async () => {
    const body = await fetchJsonOrNull<{ data?: CmcPlatform[] }>(`${CMC_PUBLIC_API}/v1/dex/platform/list`, {
      provider: "cmc",
    });
    const hit = (body?.data ?? []).find((p) => p.chId === CMC_PLATFORM_CHAIN_ID || /robinhood/i.test(p.n ?? ""));
    return { id: hit?.id ?? null, name: hit?.n ?? null };
  });
}

function mapPair(row: Record<string, unknown>): LivePool | null {
  const pool =
    (typeof row.contract_address === "string" && row.contract_address) ||
    (typeof row.pair_contract_address === "string" && row.pair_contract_address) ||
    (typeof row.address === "string" && row.address);
  if (!pool || !/^0x[0-9a-fA-F]{40,}$/.test(pool)) return null;
  const baseAddr = String(row.base_asset_contract_address ?? row.base_token_address ?? "").toLowerCase();
  const quoteAddr = String(row.quote_asset_contract_address ?? row.quote_token_address ?? "").toLowerCase();
  const baseSym = String(row.base_asset_symbol ?? row.base_symbol ?? "UNKNOWN");
  const quoteSym = String(row.quote_asset_symbol ?? row.quote_symbol ?? "UNKNOWN");
  const priceUsd = Number(row.price_usd ?? row.price ?? NaN);
  const vol = Number(row.volume_24h ?? row.volume_24h_usd ?? NaN);
  const liq = Number(row.liquidity ?? row.liquidity_usd ?? NaN);
  const chg = Number(row.percent_change_24h ?? row.price_change_24h ?? NaN);
  return {
    pairId: pool.toLowerCase(),
    address: pool.toLowerCase(),
    dex: typeof row.dex_name === "string" ? row.dex_name : "CMC",
    dexId: typeof row.dex_slug === "string" ? row.dex_slug : null,
    createdAt: typeof row.pool_created === "string" ? row.pool_created : null,
    base: stub(baseAddr || pool, baseSym, String(row.base_asset_name ?? baseSym)),
    quote: stub(quoteAddr || "0x0000000000000000000000000000000000000000", quoteSym, String(row.quote_asset_name ?? quoteSym)),
    priceQuote: Number.isFinite(Number(row.price)) ? Number(row.price) : null,
    priceUsd: Number.isFinite(priceUsd) ? priceUsd : null,
    quotePriceUsd: null,
    change24h: Number.isFinite(chg) ? chg : null,
    quoteChange24h: null,
    volume24hUsd: Number.isFinite(vol) ? vol : null,
    liquidityUsd: Number.isFinite(liq) ? liq : null,
    fdvUsd: null,
    marketCapUsd: Number.isFinite(Number(row.fdv)) ? Number(row.fdv) : null,
    tx24h: Number.isFinite(Number(row.num_transactions_24h)) ? Number(row.num_transactions_24h) : null,
    buys24h: null,
    sells24h: null,
    buyers24h: null,
    sellers24h: null,
    lastTradeAt: null,
    source: "cmc",
  };
}

/**
 * CMC DEX listings for Robinhood Chain. Requires CMC_API_KEY for pair quotes.
 * If the key is missing or the endpoint does not return Robinhood rows, returns [].
 */
export async function cmcSpotPairs(): Promise<LivePool[]> {
  const key = cmcApiKey();
  if (!key) return [];
  return cached(cacheKey(["cmc", "spot"]), 60_000, async () => {
    const platform = await cmcRobinhoodSupported();
    if (!platform.id) return [];
    const url = `${CMC_PRO_API}/v4/dex/spot-pairs/latest?network_id=${platform.id}&limit=50`;
    const body = await fetchJsonOrNull<{ data?: unknown }>(url, { provider: "cmc", headers: headers() });
    const rows = Array.isArray(body?.data) ? body.data : [];
    const out: LivePool[] = [];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const mapped = mapPair(row as Record<string, unknown>);
      if (mapped) out.push(mapped);
    }
    return out;
  });
}
