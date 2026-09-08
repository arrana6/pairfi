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

export function error(message: string, status = 400, details?: unknown) {
  return NextResponse.json({ error: message, details: toJsonSafe(details) }, { status });
}

export function intParam(value: string | null, fallback: number, max = 200): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

export const isAddress = (v: string) => /^0x[0-9a-fA-F]{40}$/.test(v);
export const isBytes32 = (v: string) => /^0x[0-9a-fA-F]{64}$/.test(v);
