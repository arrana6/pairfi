import { DISCOVERY_STORED_INTERVALS } from "./storage-policy";
import { addAmounts, cmpPrice } from "./pricing";
import type { DiscoveryCandleRecord, DiscoverySwapRecord } from "./types";

const INTERVAL_SECONDS: Record<string, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800,
};

export function discoveryIntervals(): readonly string[] {
  return DISCOVERY_STORED_INTERVALS;
}

export function bucketStartUtc(ts: Date, interval: string): Date | null {
  const size = INTERVAL_SECONDS[interval];
  if (!size) return null;
  const s = Math.floor(ts.getTime() / 1000 / size) * size;
  return new Date(s * 1000);
}

function minPrice(a: string, b: string): string {
  return cmpPrice(a, b) <= 0 ? a : b;
}

function maxPrice(a: string, b: string): string {
  return cmpPrice(a, b) >= 0 ? a : b;
}

export function emptyCandle(marketId: string, interval: string, openTime: Date, swap: DiscoverySwapRecord): DiscoveryCandleRecord {
  const usd = swap.priceUsd;
  return {
    marketId,
    interval,
    openTime,
    open: swap.priceQuote,
    high: swap.priceQuote,
    low: swap.priceQuote,
    close: swap.priceQuote,
    openUsd: usd,
    highUsd: usd,
    lowUsd: usd,
    closeUsd: usd,
    volumeBase: humanOrZero(swap, "base"),
    volumeQuote: humanOrZero(swap, "quote"),
    volumeUsd: usdVolume(swap),
    txCount: 1,
    buyCount: swap.side === "BUY" ? 1 : 0,
    sellCount: swap.side === "SELL" ? 1 : 0,
  };
}

function humanOrZero(swap: DiscoverySwapRecord, which: "base" | "quote"): string {
  const raw = which === "base" ? swap.baseAmount : swap.quoteAmount;
  return raw.startsWith("-") ? raw.slice(1) : raw;
}

function usdVolume(swap: DiscoverySwapRecord): string | null {
  if (!swap.priceUsd) return null;
  return null;
}

export function applySwapToCandle(
  existing: DiscoveryCandleRecord | null,
  swap: DiscoverySwapRecord,
  interval: string,
  volumes: { base: string; quote: string; usd: string | null },
): DiscoveryCandleRecord | null {
  const start = bucketStartUtc(swap.timestamp, interval);
  if (!start) return existing;
  if (!existing) {
    const created = emptyCandle(swap.marketId, interval, start, swap);
    created.volumeBase = volumes.base;
    created.volumeQuote = volumes.quote;
    created.volumeUsd = volumes.usd;
    return created;
  }
  existing.high = maxPrice(existing.high, swap.priceQuote);
  existing.low = minPrice(existing.low, swap.priceQuote);
  existing.close = swap.priceQuote;
  if (swap.priceUsd) {
    existing.highUsd = existing.highUsd ? maxPrice(existing.highUsd, swap.priceUsd) : swap.priceUsd;
    existing.lowUsd = existing.lowUsd ? minPrice(existing.lowUsd, swap.priceUsd) : swap.priceUsd;
    existing.closeUsd = swap.priceUsd;
    if (!existing.openUsd) existing.openUsd = swap.priceUsd;
  }
  existing.volumeBase = addAmounts(existing.volumeBase, volumes.base);
  existing.volumeQuote = addAmounts(existing.volumeQuote, volumes.quote);
  existing.volumeUsd =
    existing.volumeUsd || volumes.usd ? addAmounts(existing.volumeUsd, volumes.usd) : null;
  existing.txCount += 1;
  if (swap.side === "BUY") existing.buyCount += 1;
  if (swap.side === "SELL") existing.sellCount += 1;
  return existing;
}

export function aggregateDiscoveryCandles(
  swaps: readonly DiscoverySwapRecord[],
  interval: string,
  volumeFor: (swap: DiscoverySwapRecord) => { base: string; quote: string; usd: string | null },
): DiscoveryCandleRecord[] {
  if (!INTERVAL_SECONDS[interval]) return [];
  const buckets = new Map<number, DiscoveryCandleRecord>();
  const order: number[] = [];
  for (const swap of swaps) {
    const start = bucketStartUtc(swap.timestamp, interval);
    if (!start) continue;
    const key = start.getTime();
    const next = applySwapToCandle(buckets.get(key) ?? null, swap, interval, volumeFor(swap));
    if (!next) continue;
    if (!buckets.has(key)) order.push(key);
    buckets.set(key, next);
  }
  order.sort((a, b) => a - b);
  return order.map((key) => buckets.get(key)!);
}

export function candleHasVolume(candle: DiscoveryCandleRecord): boolean {
  return candle.txCount > 0;
}
