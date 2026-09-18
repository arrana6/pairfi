import { addPlain, cmpAbs, formatPlain, parsePlain, type PlainDec } from "@/lib/decimal-plain";
import { formatQuotePrice, formatUsd, formatUsdPrice } from "@/lib/format";
import type { Candle } from "@/lib/api/types";

export type OhlcvTrade = {
  timestamp: Date | string | number;
  priceQuote: string | number | { toString(): string; toFixed?: (digits?: number) => string };
  priceUsd: string | number | { toString(): string; toFixed?: (digits?: number) => string };
  valueUsd?: string | number | { toString(): string; toFixed?: (digits?: number) => string } | null;
  /** Ignored for OHLC. Direction is close vs open, never buy vs sell. */
  side?: string;
};

export type OhlcvCandle = {
  t: string;
  o: string;
  h: string;
  l: string;
  c: string;
  oUsd: string;
  hUsd: string;
  lUsd: string;
  cUsd: string;
  v: string;
  n: number;
};

type Acc = {
  t: string;
  o: PlainDec;
  h: PlainDec;
  l: PlainDec;
  c: PlainDec;
  oUsd: PlainDec;
  hUsd: PlainDec;
  lUsd: PlainDec;
  cUsd: PlainDec;
  v: PlainDec;
  n: number;
};

function cmpPlain(a: PlainDec, b: PlainDec): number {
  if (a.neg !== b.neg) return a.neg ? -1 : 1;
  const c = cmpAbs(a, b);
  return a.neg ? -c : c;
}

function decString(d: PlainDec): string {
  return formatPlain(d, { maxFrac: Math.max(d.scale, 18), minFrac: 0, grouping: false, stripTrailing: true });
}

const INTERVAL_SECONDS: Record<string, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800,
};

function bucketStartUtc(ts: Date, interval: string): Date | null {
  const size = INTERVAL_SECONDS[interval];
  if (!size) return null;
  const s = Math.floor(ts.getTime() / 1000 / size) * size;
  return new Date(s * 1000);
}

function toDate(ts: Date | string | number): Date | null {
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts === "number") {
    if (!Number.isFinite(ts)) return null;
    const d = new Date(ts < 1e12 ? ts * 1000 : ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Aggregate real indexed trades into UTC OHLCV buckets.
 * Empty buckets are omitted. No interpolation, no synthetic volume.
 */
export function aggregateOhlcv(trades: readonly OhlcvTrade[], interval: string): OhlcvCandle[] {
  const buckets = new Map<number, Acc>();
  const order: number[] = [];

  for (const trade of trades) {
    const ts = toDate(trade.timestamp);
    if (!ts) continue;
    const quote = parsePlain(trade.priceQuote);
    const usd = parsePlain(trade.priceUsd);
    if (!quote || !usd) continue;
    const volume = parsePlain(trade.valueUsd) ?? { neg: false, unscaled: 0n, scale: 0 };
    const start = bucketStartUtc(ts, interval);
    if (!start) continue;
    const key = start.getTime();
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        t: start.toISOString(),
        o: quote,
        h: quote,
        l: quote,
        c: quote,
        oUsd: usd,
        hUsd: usd,
        lUsd: usd,
        cUsd: usd,
        v: volume,
        n: 1,
      });
      order.push(key);
      continue;
    }
    if (cmpPlain(quote, existing.h) > 0) existing.h = quote;
    if (cmpPlain(quote, existing.l) < 0) existing.l = quote;
    existing.c = quote;
    if (cmpPlain(usd, existing.hUsd) > 0) existing.hUsd = usd;
    if (cmpPlain(usd, existing.lUsd) < 0) existing.lUsd = usd;
    existing.cUsd = usd;
    existing.v = addPlain(existing.v, volume);
    existing.n += 1;
  }

  order.sort((a, b) => a - b);
  return order.map((key) => {
    const b = buckets.get(key)!;
    return {
      t: b.t,
      o: decString(b.o),
      h: decString(b.h),
      l: decString(b.l),
      c: decString(b.c),
      oUsd: decString(b.oUsd),
      hUsd: decString(b.hUsd),
      lUsd: decString(b.lUsd),
      cUsd: decString(b.cUsd),
      v: decString(b.v),
      n: b.n,
    };
  });
}

export function ohlcvToApiCandle(c: OhlcvCandle): Candle {
  return {
    t: c.t,
    o: c.o,
    h: c.h,
    l: c.l,
    c: c.c,
    oUsd: c.oUsd,
    hUsd: c.hUsd,
    lUsd: c.lUsd,
    cUsd: c.cUsd,
    quoteUsd: "0",
    v: c.v,
    mcap: "0",
    liq: "0",
    n: c.n,
  };
}

export function formatOhlcvPrice(value: string, unit: "usd" | "quote", quoteSymbol?: string): string {
  return unit === "usd" ? formatUsdPrice(value) : formatQuotePrice(value, quoteSymbol);
}

export function formatOhlcvVolume(value: string): string {
  return formatUsd(value);
}
