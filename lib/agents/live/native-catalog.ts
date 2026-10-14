import { loopbackHttpGet } from "@/lib/agents/live/loopback-http";
import type { NativePairSignal, QuoteCandidate } from "@/lib/agents/live/scout/signals";

export type NativeMarketFact = NativePairSignal & {
  priceQuote?: string | null;
  createdAt: string | null;
  txHash: string | null;
  liquidityUsd: string | null;
};

export type NativeCatalog = {
  available: boolean;
  reason: string | null;
  pairs: NativeMarketFact[];
  quotes: QuoteCandidate[];
};

let catalogOverride: (() => Promise<NativeCatalog>) | null = null;

export function setNativeCatalogForTests(loader: (() => Promise<NativeCatalog>) | null) {
  if (process.env.NODE_ENV === "production") throw new Error("Native catalog test override is refused in production.");
  catalogOverride = loader;
}

export function nativeApiBase(env: Record<string, string | undefined> = process.env): URL | null {
  const raw = env.PAIRFI_NATIVE_API_URL?.trim();
  const token = env.PAIRFI_NATIVE_API_TOKEN ?? "";
  if (!raw || token.length < 32) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") return url;
    if (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost")) return url;
    return null;
  } catch {
    return null;
  }
}

export async function loadNativeCatalog(previewHost: string, env: Record<string, string | undefined> = process.env): Promise<NativeCatalog> {
  if (catalogOverride) return catalogOverride();
  const base = nativeApiBase(env);
  if (!base) {
    return { available: false, reason: "PairFi native API is not configured.", pairs: [], quotes: [] };
  }
  try {
    const [markets, assets] = await Promise.all([
      nativeGet(base, "/api/markets?limit=200", previewHost, env),
      nativeGet(base, "/api/assets?status=ACTIVE", previewHost, env),
    ]);
    const pairs = readPairs(markets);
    if (!pairs) return { available: false, reason: "PairFi native API returned an unexpected market payload.", pairs: [], quotes: [] };
    const quotes = readQuotes(assets, pairs);
    return { available: true, reason: null, pairs, quotes };
  } catch {
    return { available: false, reason: "PairFi native API is unavailable.", pairs: [], quotes: [] };
  }
}

export class NativeReadError extends Error {
  constructor(public readonly status: number) { super("Native API read failed"); }
}

export async function nativeGet(base: URL, pathname: string, previewHost: string, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<unknown> {
  const url = new URL(pathname, base);
  if (url.origin !== base.origin || url.username || url.password) throw new Error("Invalid native API origin");
  const headers = {
    authorization: `Bearer ${env.PAIRFI_NATIVE_API_TOKEN}`,
    "x-pairfi-preview-host": previewHost,
  };
  if (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost")) {
    const response = await loopbackHttpGet(url, headers, 3500);
    if (response.status < 200 || response.status >= 300) throw new NativeReadError(response.status);
    return response.body;
  }
  const response = await fetch(url, {
    headers,
    cache: "no-store",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3500)]) : AbortSignal.timeout(3500),
  });
  if (!response.ok) throw new NativeReadError(response.status);
  return response.json();
}

/** Exact read through the same authenticated transport; avoids catalog pagination limits. */
export async function loadNativeMarket(pairId: string, previewHost: string): Promise<NativeMarketFact | null> {
  const base = nativeApiBase();
  if (!base) return null;
  const payload = record(await nativeGet(base, `/api/markets/${encodeURIComponent(pairId)}`, previewHost, process.env));
  return readPair(payload?.market);
}

function readPairs(payload: unknown): NativeMarketFact[] | null {
  if (!payload || typeof payload !== "object" || !("markets" in payload) || !Array.isArray(payload.markets)) return null;
  const pairs: NativeMarketFact[] = [];
  for (const market of payload.markets) {
    const parsed = readPair(market);
    if (parsed) pairs.push(parsed);
  }
  return pairs;
}

function readPair(market: unknown): NativeMarketFact | null {
  if (!market || typeof market !== "object") return null;
  const row = market as Record<string, unknown>;
  const base = record(row.base);
  const quote = record(row.quote);
  const pairId = text(row.pairId);
  const baseToken = text(base?.address);
  const quoteAsset = text(quote?.address);
  if (!pairId || !baseToken || !quoteAsset) return null;
  return {
    pairId,
    baseToken,
    baseSymbol: text(base?.symbol) ?? "",
    quoteAsset,
    quoteSymbol: text(quote?.symbol) ?? "",
    status: text(row.status) ?? "",
    isPrimary: row.isPrimary === true,
    volume24hUsd: text(row.volume24hUsd),
    tradeCount: numberOrNull(row.tradeCount),
    buyCount: numberOrNull(row.buyCount),
    sellCount: numberOrNull(row.sellCount),
    priceUsd: text(row.priceUsd),
    priceQuote: text(row.priceQuote),
    launchPriceUsd: text(row.launchPriceUsd),
    lastTradeAt: text(row.lastTradeAt),
    creator: text(row.creator) ?? text(base?.creator) ?? "",
    createdAt: text(row.createdAt),
    txHash: text(row.txHash),
    liquidityUsd: text(row.liquidityUsd),
  };
}

function readQuotes(payload: unknown, pairs: NativeMarketFact[]): QuoteCandidate[] {
  const fromAssets = payload && typeof payload === "object" && "assets" in payload && Array.isArray(payload.assets)
    ? payload.assets.flatMap((asset) => {
        const row = record(asset);
        const address = text(row?.address);
        if (!row || !address) return [];
        return [{
          address,
          symbol: text(row.symbol) ?? "",
          status: text(row.status) ?? "",
          oracleStatus: text(row.oracleStatus) ?? "",
          type: text(row.type) ?? "OTHER",
        } satisfies QuoteCandidate];
      })
    : [];
  if (fromAssets.length) return fromAssets.slice(0, 50);
  const seen = new Set<string>();
  const quotes: QuoteCandidate[] = [];
  for (const pair of pairs) {
    const address = pair.quoteAsset.toLowerCase();
    if (seen.has(address)) continue;
    seen.add(address);
    quotes.push({ address: pair.quoteAsset, symbol: pair.quoteSymbol, status: "ACTIVE", oracleStatus: "", type: "OTHER" });
  }
  return quotes.slice(0, 50);
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
