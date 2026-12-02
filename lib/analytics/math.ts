import { Prisma } from "@/lib/generated/prisma/client";

// DEXOMO raw token amounts are 18-decimal integers (up to ~78 digits). decimal.js
// defaults to 20 significant digits, which silently rounds curve fills like PFTL.
Prisma.Decimal.set({ precision: 80, toExpNeg: -40, toExpPos: 80 });

export type Dec = Prisma.Decimal;
export const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
export const ZERO = D(0);

export const BASE_DECIMALS = 18;

/** raw integer units → decimal token amount */
export function rawToDecimal(raw: bigint | string | Prisma.Decimal, decimals: number): Dec {
  const value = typeof raw === "bigint" ? raw.toString() : raw.toString();
  return D(value).div(D(10).pow(decimals));
}

/** Bonding-curve spot price: quote per 1 base token (both normalized to decimal units). */
export function curvePriceQuote(
  virtualQuote0: bigint,
  realQuoteReserve: bigint,
  virtualToken0: bigint,
  tokensSold: bigint,
  quoteDecimals: number,
): Dec {
  const vT = virtualToken0 - tokensSold;
  if (vT <= 0n) return ZERO;
  const vQ = virtualQuote0 + realQuoteReserve;
  // price_raw = vQ / vT (quote raw per base raw). Normalize: * 10^18 / 10^quoteDecimals
  return D(vQ.toString())
    .div(D(vT.toString()))
    .mul(D(10).pow(BASE_DECIMALS - quoteDecimals));
}

/** AMM spot price from reserves: quote per 1 base token. */
export function ammPriceQuote(reserveBase: bigint, reserveQuote: bigint, quoteDecimals: number): Dec {
  if (reserveBase <= 0n) return ZERO;
  return D(reserveQuote.toString())
    .div(D(reserveBase.toString()))
    .mul(D(10).pow(BASE_DECIMALS - quoteDecimals));
}

/** Last-trade execution price from exact V4 settlement amounts: quote per 1 base token. */
export function v4TradePriceQuote(baseAmount: bigint, quoteAmount: bigint, quoteDecimals: number): Dec {
  return ammPriceQuote(baseAmount, quoteAmount, quoteDecimals);
}

export function pct(from: Dec | null | undefined, to: Dec | null | undefined): Dec | null {
  if (!from || !to || from.isZero()) return null;
  return to.div(from).minus(1).mul(100);
}

export function toNumber(d: Dec | null | undefined, fallback = 0): number {
  if (!d) return fallback;
  const n = d.toNumber();
  return Number.isFinite(n) ? n : fallback;
}

export const BUCKETS: Record<string, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800,
};

export function bucketStart(ts: Date, bucket: string): Date {
  const size = BUCKETS[bucket];
  const s = Math.floor(ts.getTime() / 1000 / size) * size;
  return new Date(s * 1000);
}

export const PERIOD_SECONDS: Record<string, number> = {
  "1h": 3600,
  "4h": 14400,
  "24h": 86400,
  "7d": 604800,
  "30d": 2592000,
};
