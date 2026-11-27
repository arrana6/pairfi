import { formatUsd } from "../../domain/units.ts";
import type { Store } from "../../db/store.ts";
import type { DiscoveryCandle, DiscoveryClient, DiscoveryMarket, DiscoveryStatus } from "./types.ts";

/** Reads the local test book. Rows keep the fixture label from discovery-markets.json. */
export class FixtureDiscoveryClient implements DiscoveryClient {
  readonly source = "fixture" as const;
  readonly fixtureLabel = "discovery.robinhood-testnet.v1";
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  async listMarkets(): Promise<DiscoveryMarket[]> {
    return this.store.listMarkets().map((market) => this.toMarket(market.pairId)).filter((market): market is DiscoveryMarket => market !== null);
  }

  async getMarket(pairId: string): Promise<DiscoveryMarket | null> {
    return this.toMarket(pairId);
  }

  async getChart(pairId: string): Promise<DiscoveryCandle[]> {
    const market = this.store.getMarket(pairId);
    if (!market) return [];
    const candles = this.store.listCandles(market.pairId).map((candle) => ({
      t: candle.t,
      c: formatUsd(BigInt(candle.closeUsdMicro)),
      v: formatUsd(BigInt(candle.volumeUsdMicro)),
      liq: formatUsd(BigInt(candle.liquidityUsdMicro)),
    }));
    candles.push({
      t: market.updatedAt,
      c: formatUsd(BigInt(market.priceUsdMicro)),
      v: formatUsd(BigInt(market.volume24hUsdMicro)),
      liq: formatUsd(BigInt(market.liquidityUsdMicro)),
    });
    return candles;
  }

  async getTrades(): Promise<unknown[]> {
    return [];
  }

  async status(): Promise<DiscoveryStatus> {
    return {
      source: "fixture",
      mode: "fixture",
      chainId: 46630,
      fixtureLabel: this.fixtureLabel,
      warnings: ["Discovery is serving the labeled local test book, not the main DApp data layer."],
    };
  }

  private toMarket(pairId: string): DiscoveryMarket | null {
    const market = this.store.getMarket(pairId);
    if (!market) return null;
    const price = formatUsd(BigInt(market.priceUsdMicro));
    return {
      pairId: market.pairId,
      symbol: market.symbol,
      chainId: market.chainId,
      base: { address: market.baseAddress, symbol: market.baseSymbol, decimals: market.baseDecimals },
      quote: {
        address: market.quoteAddress,
        symbol: market.quoteSymbol,
        decimals: market.quoteDecimals,
        priceUsd: formatUsd(BigInt(market.quotePriceUsdMicro)),
        type: market.quoteSymbol === "USDG" ? "STABLECOIN" : "CRYPTO",
      },
      priceUsd: price,
      priceQuote: price,
      volume24hUsd: formatUsd(BigInt(market.volume24hUsdMicro)),
      liquidityUsd: formatUsd(BigInt(market.liquidityUsdMicro)),
      change24h: market.change24hBps / 100,
      volume15mUsd: formatUsd(BigInt(market.volume15mUsdMicro)),
      volumePrev15mUsd: formatUsd(BigInt(market.volumePrev15mUsdMicro)),
      observedAt: market.updatedAt,
      status: market.status,
      dataSource: "fixture",
      dex: market.dex,
      sourceLabel: market.sourceLabel,
      fixtureLabel: market.fixtureLabel,
    };
  }
}
