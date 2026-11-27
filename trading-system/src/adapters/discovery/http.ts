import { TradingError } from "../../domain/errors.ts";
import type { DiscoveryCandle, DiscoveryClient, DiscoveryMarket, DiscoveryStatus } from "./types.ts";

/**
 * Read-only client for the documented PairFi Discovery routes:
 *   GET /api/markets
 *   GET /api/markets/:pairId          -> { market, meta, ... }
 *   GET /api/pairs/:pairId/chart      -> { candles, meta }
 *   GET /api/pairs/:pairId/trades     -> { trades, meta }
 *   GET /api/data/status
 * Missing fields stay null. This client never fills gaps with the local fixture book.
 */
export class HttpDiscoveryClient implements DiscoveryClient {
  readonly source = "http" as const;
  readonly fixtureLabel = null;
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async listMarkets(): Promise<DiscoveryMarket[]> {
    const body = await this.getJson("/api/markets");
    const markets = asRecord(body).markets;
    if (!Array.isArray(markets)) throw new TradingError("DISCOVERY_SHAPE", "GET /api/markets did not return markets[]");
    return markets.map((item) => mapMarket(item));
  }

  async getMarket(pairId: string): Promise<DiscoveryMarket | null> {
    const response = await this.request(`/api/markets/${encodeURIComponent(pairId)}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new TradingError("DISCOVERY_UNAVAILABLE", `Discovery market request failed (${response.status})`, 503);
    const body = await response.json();
    const record = asRecord(body);
    return mapMarket(record.market ?? body);
  }

  async getChart(pairId: string, bucket = "1h"): Promise<DiscoveryCandle[]> {
    const body = await this.getJson(`/api/pairs/${encodeURIComponent(pairId)}/chart?bucket=${encodeURIComponent(bucket)}`);
    const candles = asRecord(body).candles;
    if (!Array.isArray(candles)) return [];
    return candles.map((candle) => {
      const row = asRecord(candle);
      return {
        t: String(row.t ?? ""),
        c: String(row.cUsd ?? row.c ?? ""),
        v: String(row.v ?? ""),
        liq: String(row.liq ?? ""),
      };
    });
  }

  async getTrades(pairId: string): Promise<unknown[]> {
    const body = await this.getJson(`/api/pairs/${encodeURIComponent(pairId)}/trades`);
    const trades = asRecord(body).trades;
    return Array.isArray(trades) ? trades : [];
  }

  async status(): Promise<DiscoveryStatus> {
    const body = await this.getJson("/api/data/status");
    const record = asRecord(body);
    return {
      source: "http",
      mode: String(record.mode ?? "unknown"),
      chainId: Number(record.chainId ?? 0),
      fixtureLabel: null,
      warnings: Array.isArray(record.warnings) ? record.warnings.map(String) : [],
      raw: body,
    };
  }

  private async getJson(pathname: string): Promise<unknown> {
    const response = await this.request(pathname);
    if (!response.ok) {
      throw new TradingError("DISCOVERY_UNAVAILABLE", `Discovery request ${pathname} failed (${response.status})`, 503);
    }
    return response.json();
  }

  private request(pathname: string): Promise<Response> {
    const url = new URL(pathname, ensureSlash(this.baseUrl));
    return fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8_000) });
  }
}

function mapMarket(value: unknown): DiscoveryMarket {
  const market = asRecord(value);
  const base = asRecord(market.base);
  const quote = asRecord(market.quote);
  return {
    pairId: String(market.pairId ?? "").toLowerCase(),
    symbol: String(market.symbol ?? ""),
    chainId: Number(market.chainId ?? 4663),
    base: {
      address: String(base.address ?? "").toLowerCase(),
      symbol: String(base.symbol ?? ""),
      name: base.name ? String(base.name) : undefined,
      decimals: Number(base.decimals ?? 18),
    },
    quote: {
      address: String(quote.address ?? "").toLowerCase(),
      symbol: String(quote.symbol ?? ""),
      name: quote.name ? String(quote.name) : undefined,
      decimals: Number(quote.decimals ?? 18),
      priceUsd: quote.priceUsd == null ? null : String(quote.priceUsd),
      type: quote.type ? String(quote.type) : undefined,
    },
    priceUsd: market.priceUsd == null ? null : String(market.priceUsd),
    priceQuote: market.priceQuote == null ? null : String(market.priceQuote),
    volume24hUsd: market.volume24hUsd == null ? null : String(market.volume24hUsd),
    liquidityUsd: market.liquidityUsd == null ? null : String(market.liquidityUsd),
    change24h: market.change24h == null ? null : Number(market.change24h),
    volume15mUsd: null,
    volumePrev15mUsd: null,
    observedAt: null,
    status: String(market.status ?? ""),
    dataSource: market.dataSource === "indexer" || market.dataSource === "live" ? market.dataSource : "live",
    dex: market.dex == null ? null : String(market.dex),
    sourceLabel: "http:pairfi-discovery",
    fixtureLabel: null,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") return {};
  return value as Record<string, unknown>;
}

function ensureSlash(baseUrl: string): string {
  if (!baseUrl) throw new TradingError("DISCOVERY_NOT_CONFIGURED", "PAIRFI_TS_DISCOVERY_BASE_URL is empty", 500);
  return baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
}
