import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";

/** Decimal and BigInt values are serialized as strings so the client never loses precision. */
export function toJsonSafe<T>(value: T): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  // toString() can emit scientific notation (1e+27). toFixed() is always a plain decimal string.
  if (value instanceof Prisma.Decimal) return value.toFixed();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = toJsonSafe(v);
    return out;
  }
  return value;
}

export function json(data: unknown, init?: ResponseInit) {
  return NextResponse.json(toJsonSafe(data), init);
}

export function error(message: string, status = 400, details?: unknown, code?: string) {
  return NextResponse.json({ error: message, code, details: toJsonSafe(details) }, { status });
}

export function intParam(value: string | null, fallback: number, max = 200): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

export const isAddress = (v: string) => /^0x[0-9a-fA-F]{40}$/.test(v);
export const isBytes32 = (v: string) => /^0x[0-9a-fA-F]{64}$/.test(v);

type TradeLike = {
  id: string;
  pairId: string;
  txHash: string;
  logIndex: number;
  blockNumber: bigint | string | { toString(): string };
  timestamp: Date | string;
  wallet: string;
  side: "BUY" | "SELL";
  venue: "CURVE" | "AMM" | "V4";
  amountIn: { toString(): string } | string;
  amountOut: { toString(): string } | string;
  fee: { toString(): string } | string;
  priceQuote: { toString(): string } | string;
  priceUsd: { toString(): string } | string;
  valueUsd: { toString(): string } | string;
  poolId?: string | null;
  poolFeePips?: number | null;
};

function decimalString(value: { toString(): string; toFixed?: (digits?: number) => string } | string): string {
  if (typeof value === "string") return value;
  if (typeof value.toFixed === "function") return value.toFixed();
  return value.toString();
}

export function serializeTrade(t: TradeLike) {
  return {
    id: t.id,
    pairId: t.pairId,
    txHash: t.txHash,
    logIndex: t.logIndex,
    blockNumber: typeof t.blockNumber === "string" ? t.blockNumber : t.blockNumber.toString(),
    timestamp: t.timestamp instanceof Date ? t.timestamp.toISOString() : t.timestamp,
    wallet: t.wallet,
    side: t.side,
    venue: t.venue,
    amountIn: decimalString(t.amountIn),
    amountOut: decimalString(t.amountOut),
    fee: decimalString(t.fee),
    priceQuote: decimalString(t.priceQuote),
    priceUsd: decimalString(t.priceUsd),
    valueUsd: decimalString(t.valueUsd),
    poolId: t.poolId ?? null,
    poolFeePips: t.poolFeePips ?? null,
  };
}
