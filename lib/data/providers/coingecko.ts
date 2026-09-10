import { cached, cacheKey } from "@/lib/data/cache";
import {
  CG_ASSET_PLATFORM,
  COINGECKO_API,
  COINGECKO_PRO_API,
  GECKOTERMINAL_API,
  GT_NETWORK,
  coingeckoApiKey,
} from "@/lib/data/config";
import { fetchJson, fetchJsonOrNull } from "@/lib/data/http";
import type { LivePool, LiveToken } from "@/lib/data/types";

type GtPool = {
  id: string;
  attributes?: Record<string, unknown>;
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
};

type GtToken = {
  id: string;
  type?: string;
  attributes?: Record<string, unknown>;
};

type GtDex = { id: string; attributes?: { name?: string } };

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length ? s : null;
}

function cgHeaders(): Record<string, string> {
  const key = coingeckoApiKey();
  if (!key) return {};
  return key.startsWith("CG-") ? { "x-cg-demo-api-key": key } : { "x-cg-pro-api-key": key };
}

function onchainBase(): string {
  const key = coingeckoApiKey();
  if (key && !key.startsWith("CG-")) return `${COINGECKO_PRO_API}/onchain`;
  if (key) return `${COINGECKO_API}/onchain`;
  return GECKOTERMINAL_API;
}

function tokenFromIncluded(raw: GtToken | undefined, fallbackId: string): LiveToken {
  const a = raw?.attributes ?? {};
  const addr = str(a.address) ?? fallbackId.replace(/^robinhood_/i, "");
  return {
    address: addr.toLowerCase(),
    symbol: str(a.symbol) ?? "UNKNOWN",
    name: str(a.name) ?? str(a.symbol) ?? "Unknown",
    decimals: num(a.decimals) ?? 18,
    imageUrl: str(a.image_url),
    coingeckoId: str(a.coingecko_coin_id),
    categories: [],
    description: null,
    website: null,
    twitter: null,
    telegram: null,
    discord: null,
    priceUsd: num(a.price_usd),
    change24h: null,
    totalSupply: str(a.normalized_total_supply) ?? str(a.total_supply),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
  };
}

function stubToken(id: string | undefined): LiveToken {
  const addr = (id ?? "").replace(/^robinhood_/i, "").toLowerCase() || "0x0000000000000000000000000000000000000000";
  return {
    address: addr,
    symbol: "UNKNOWN",
    name: "Unknown",
    decimals: 18,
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

function poolFromGt(p: GtPool, included: Map<string, GtToken>, dexes: Map<string, string>, source: string): LivePool | null {
  const a = p.attributes ?? {};
  const address = str(a.address);
  if (!address) return null;
  const baseId = p.relationships?.base_token?.data?.id;
  const quoteId = p.relationships?.quote_token?.data?.id;
  const dexId = p.relationships?.dex?.data?.id ?? null;
  const base = tokenFromIncluded(baseId ? included.get(baseId) : undefined, baseId ?? "");
  const quote = tokenFromIncluded(quoteId ? included.get(quoteId) : undefined, quoteId ?? "");
  if (!baseId) Object.assign(base, stubToken(undefined));
  const vol = a.volume_usd as Record<string, unknown> | undefined;
  const px = a.price_change_percentage as Record<string, unknown> | undefined;
  const tx = a.transactions as Record<string, { buys?: number; sells?: number; buyers?: number; sellers?: number }> | undefined;
  const h24 = tx?.h24;
  const name = str(a.name) ?? `${base.symbol} / ${quote.symbol}`;
  if (base.symbol === "UNKNOWN" && name.includes("/")) {
    const [bs, qs] = name.split("/").map((s) => s.trim().split(" ")[0]);
    if (bs) base.symbol = bs;
    if (qs) quote.symbol = qs;
  }
  const txCount = h24 ? (h24.buys ?? 0) + (h24.sells ?? 0) : null;
  return {
    pairId: address.toLowerCase(),
    address: address.toLowerCase(),
    dex: dexId ? dexes.get(dexId) ?? dexId : null,
    dexId,
    createdAt: str(a.pool_created_at),
    base,
    quote,
    priceQuote: num(a.base_token_price_quote_token),
    priceUsd: num(a.base_token_price_usd),
    quotePriceUsd: num(a.quote_token_price_usd),
    change24h: num(px?.h24),
    quoteChange24h: null,
    volume24hUsd: num(vol?.h24),
    liquidityUsd: num(a.reserve_in_usd),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    tx24h: txCount,
    buys24h: h24?.buys ?? null,
    sells24h: h24?.sells ?? null,
    buyers24h: h24?.buyers ?? null,
    sellers24h: h24?.sellers ?? null,
    lastTradeAt: null,
    source,
  };
}

function indexIncluded(included: unknown): { tokens: Map<string, GtToken>; dexes: Map<string, string> } {
  const tokens = new Map<string, GtToken>();
  const dexes = new Map<string, string>();
  if (!Array.isArray(included)) return { tokens, dexes };
  for (const row of included) {
    const r = row as GtToken & GtDex & { type?: string };
    if (r.type === "token" && r.id) tokens.set(r.id, r);
    if (r.type === "dex" && r.id) dexes.set(r.id, r.attributes?.name ?? r.id);
  }
  return { tokens, dexes };
}

async function gtGet<T>(path: string): Promise<T> {
  const url = `${onchainBase()}${path.startsWith("/") ? path : `/${path}`}`;
  return fetchJson<T>(url, { provider: "geckoterminal", headers: cgHeaders(), timeoutMs: 12_000 });
}

async function fetchPoolPage(kind: "pools" | "new_pools" | "trending_pools", page: number): Promise<LivePool[]> {
  const body = await gtGet<{ data?: GtPool[]; included?: unknown }>(
    `/networks/${GT_NETWORK}/${kind}?page=${page}&include=base_token,quote_token,dex`,
  );
  const { tokens, dexes } = indexIncluded(body.included);
  const out: LivePool[] = [];
  for (const p of body.data ?? []) {
    const mapped = poolFromGt(p, tokens, dexes, `geckoterminal:${kind}`);
    if (mapped) out.push(mapped);
  }
  return out;
}

export async function geckoListPools(): Promise<LivePool[]> {
  return cached(cacheKey(["gt", "catalog", onchainBase()]), 45_000, async () => {
    const batches = await Promise.allSettled([
      fetchPoolPage("pools", 1),
      fetchPoolPage("pools", 2),
      fetchPoolPage("pools", 3),
      fetchPoolPage("trending_pools", 1),
      fetchPoolPage("trending_pools", 2),
      fetchPoolPage("new_pools", 1),
      fetchPoolPage("new_pools", 2),
    ]);
    const byId = new Map<string, LivePool>();
    for (const b of batches) {
      if (b.status !== "fulfilled") continue;
      for (const p of b.value) {
        const prev = byId.get(p.pairId);
        if (!prev) {
          byId.set(p.pairId, p);
          continue;
        }
        // Prefer the row with volume/liquidity populated.
        if ((p.volume24hUsd ?? 0) > (prev.volume24hUsd ?? 0) || (p.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) {
          byId.set(p.pairId, { ...prev, ...p, source: `${prev.source}+${p.source}` });
        }
      }
    }
    if (byId.size === 0) {
      const failed = batches.filter((b) => b.status === "rejected") as PromiseRejectedResult[];
      if (failed.length === batches.length) {
        throw failed[0]?.reason ?? new Error("GeckoTerminal returned no Robinhood pools");
      }
    }
    return [...byId.values()];
  });
}

export async function geckoPool(address: string): Promise<LivePool | null> {
  const id = address.toLowerCase();
  return cached(cacheKey(["gt", "pool", id]), 20_000, async () => {
    const body = await fetchJsonOrNull<{ data?: GtPool; included?: unknown }>(
      `${onchainBase()}/networks/${GT_NETWORK}/pools/${id}?include=base_token,quote_token,dex`,
      { provider: "geckoterminal", headers: cgHeaders() },
    );
    if (!body?.data) return null;
    const { tokens, dexes } = indexIncluded(body.included);
    return poolFromGt(body.data, tokens, dexes, "geckoterminal:pool");
  });
}

export async function geckoSearchPools(q: string): Promise<LivePool[]> {
  const query = q.trim();
  if (!query) return [];
  return cached(cacheKey(["gt", "search", query.toLowerCase()]), 20_000, async () => {
    const body = await fetchJsonOrNull<{ data?: GtPool[]; included?: unknown }>(
      `${onchainBase()}/search/pools?query=${encodeURIComponent(query)}&network=${GT_NETWORK}&include=base_token,quote_token,dex`,
      { provider: "geckoterminal", headers: cgHeaders() },
    );
    if (!body?.data) return [];
    const { tokens, dexes } = indexIncluded(body.included);
    return body.data.map((p) => poolFromGt(p, tokens, dexes, "geckoterminal:search")).filter((p): p is LivePool => Boolean(p));
  });
}

export async function geckoToken(address: string): Promise<LiveToken | null> {
  const id = address.toLowerCase();
  return cached(cacheKey(["gt", "token", id]), 120_000, async () => {
    const [token, info] = await Promise.all([
      fetchJsonOrNull<{ data?: GtToken }>(`${onchainBase()}/networks/${GT_NETWORK}/tokens/${id}`, {
        provider: "geckoterminal",
        headers: cgHeaders(),
      }),
      fetchJsonOrNull<{ data?: GtToken }>(`${onchainBase()}/networks/${GT_NETWORK}/tokens/${id}/info`, {
        provider: "geckoterminal",
        headers: cgHeaders(),
      }),
    ]);
    if (!token?.data && !info?.data) return null;
    const t = tokenFromIncluded(token?.data ?? info?.data, id);
    const a = { ...(token?.data?.attributes ?? {}), ...(info?.data?.attributes ?? {}) };
    const websites = a.websites;
    t.description = str(a.description);
    t.website = Array.isArray(websites) ? str(websites[0]) : str(a.website);
    t.twitter = str(a.twitter_handle) ? `https://x.com/${a.twitter_handle}` : null;
    t.telegram = str(a.telegram_handle) ? `https://t.me/${a.telegram_handle}` : null;
    t.discord = str(a.discord_url);
    t.categories = Array.isArray(a.categories) ? a.categories.map(String) : [];
    t.priceUsd = num(a.price_usd) ?? t.priceUsd;
    t.totalSupply = str(a.normalized_total_supply) ?? t.totalSupply;
    t.fdvUsd = num(a.fdv_usd) ?? t.fdvUsd;
    t.marketCapUsd = num(a.market_cap_usd) ?? t.marketCapUsd;
    t.imageUrl = str(a.image_url) ?? t.imageUrl;
    t.coingeckoId = str(a.coingecko_coin_id) ?? t.coingeckoId;
    return t;
  });
}

export type GtOhlcv = { t: number; o: number; h: number; l: number; c: number; v: number };

export async function geckoOhlcv(address: string, timeframe: "minute" | "hour" | "day", aggregate: number, limit = 300): Promise<GtOhlcv[]> {
  const id = address.toLowerCase();
  return cached(cacheKey(["gt", "ohlcv", id, timeframe, aggregate, limit]), 60_000, async () => {
    const body = await fetchJsonOrNull<{ data?: { attributes?: { ohlcv_list?: unknown[] } } }>(
      `${onchainBase()}/networks/${GT_NETWORK}/pools/${id}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}&currency=usd`,
      { provider: "geckoterminal", headers: cgHeaders() },
    );
    const rows = body?.data?.attributes?.ohlcv_list;
    if (!Array.isArray(rows)) return [];
    const out: GtOhlcv[] = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const t = Number(row[0]);
      const o = Number(row[1]);
      const h = Number(row[2]);
      const l = Number(row[3]);
      const c = Number(row[4]);
      const v = Number(row[5]);
      if (![t, o, h, l, c, v].every(Number.isFinite)) continue;
      out.push({ t, o, h, l, c, v });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  });
}

export type GtTrade = {
  id: string;
  txHash: string;
  timestamp: string;
  blockNumber: string;
  wallet: string;
  kind: "buy" | "sell";
  fromAmount: string;
  toAmount: string;
  fromAddress: string;
  toAddress: string;
  priceUsd: number | null;
  valueUsd: number | null;
};

export async function geckoTrades(address: string): Promise<GtTrade[]> {
  const id = address.toLowerCase();
  return cached(cacheKey(["gt", "trades", id]), 15_000, async () => {
    const body = await fetchJsonOrNull<{ data?: { id: string; attributes?: Record<string, unknown> }[] }>(
      `${onchainBase()}/networks/${GT_NETWORK}/pools/${id}/trades`,
      { provider: "geckoterminal", headers: cgHeaders() },
    );
    return (body?.data ?? []).map((row) => {
      const a = row.attributes ?? {};
      return {
        id: row.id,
        txHash: str(a.tx_hash) ?? "",
        timestamp: str(a.block_timestamp) ?? new Date().toISOString(),
        blockNumber: String(a.block_number ?? ""),
        wallet: (str(a.tx_from_address) ?? "").toLowerCase(),
        kind: a.kind === "sell" ? "sell" : "buy",
        fromAmount: String(a.from_token_amount ?? "0"),
        toAmount: String(a.to_token_amount ?? "0"),
        fromAddress: (str(a.from_token_address) ?? "").toLowerCase(),
        toAddress: (str(a.to_token_address) ?? "").toLowerCase(),
        priceUsd: num(a.price_to_in_usd) ?? num(a.price_from_in_usd),
        valueUsd: num(a.volume_in_usd),
      };
    });
  });
}

export async function coingeckoSimplePrice(ids: string[]): Promise<Record<string, { usd: number; usd_24h_change?: number }>> {
  if (!ids.length) return {};
  return cached(cacheKey(["cg", "simple", ids.slice().sort().join(",")]), 30_000, async () => {
    const url = `${COINGECKO_API}/simple/price?ids=${encodeURIComponent(ids.join(","))}&vs_currencies=usd&include_24hr_change=true`;
    return (await fetchJsonOrNull(url, { provider: "coingecko", headers: cgHeaders() })) ?? {};
  });
}

export async function coingeckoTokenPrices(addresses: string[]): Promise<Record<string, { usd: number; usd_24h_change?: number }>> {
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))].filter(Boolean);
  if (!unique.length) return {};
  return cached(cacheKey(["cg", "token_price", unique.slice().sort().join(",")]), 30_000, async () => {
    const chunk = unique.slice(0, 30).join(",");
    const url = `${COINGECKO_API}/simple/token_price/${CG_ASSET_PLATFORM}?contract_addresses=${encodeURIComponent(chunk)}&vs_currencies=usd&include_24hr_change=true`;
    const body = await fetchJsonOrNull<Record<string, { usd?: number; usd_24h_change?: number }>>(url, {
      provider: "coingecko",
      headers: cgHeaders(),
    });
    if (!body) return {};
    const out: Record<string, { usd: number; usd_24h_change?: number }> = {};
    for (const [k, v] of Object.entries(body)) {
      if (typeof v?.usd === "number") out[k.toLowerCase()] = { usd: v.usd, usd_24h_change: v.usd_24h_change };
    }
    return out;
  });
}
