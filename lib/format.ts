import { formatUnits, parseUnits } from "viem";

/**
 * All financial math stays in BigInt / decimal strings. These helpers only format for display.
 */

export function shortAddress(address: string, chars = 4): string {
  if (!address) return "";
  return `${address.slice(0, chars + 2)}...${address.slice(-chars)}`;
}

/**
 * Parse indexer/API numeric strings into bigint. Prisma Decimal.toString() may emit scientific
 * notation (e.g. 6.93e+25) or a decimal point, both of which native BigInt() rejects.
 */
export function toBigInt(raw: bigint | string | number | null | undefined): bigint {
  if (raw === null || raw === undefined) return 0n;
  if (typeof raw === "bigint") return raw;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return 0n;
    return BigInt(Math.trunc(raw));
  }
  const s = raw.trim();
  if (!s || s === "NaN" || s === "Infinity" || s === "-Infinity") return 0n;
  try {
    if (/[eE]/.test(s)) return scientificToBigInt(s);
    if (s.includes(".")) return BigInt(s.split(".")[0] || "0");
    return BigInt(s);
  } catch {
    return 0n;
  }
}

function scientificToBigInt(s: string): bigint {
  const m = s.match(/^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/);
  if (!m) {
    const n = Number(s);
    return Number.isFinite(n) ? BigInt(Math.trunc(n)) : 0n;
  }
  const sign = m[1] === "-" ? -1n : 1n;
  const digits = m[2] + (m[3] ?? "");
  const fracLen = (m[3] ?? "").length;
  const shift = Number(m[4]) - fracLen;
  const magnitude = shift >= 0 ? BigInt(digits) * 10n ** BigInt(shift) : BigInt(digits) / 10n ** BigInt(-shift);
  return sign * magnitude;
}

export function formatTokenAmount(raw: bigint | string | number, decimals: number, maxFraction = 4): string {
  const str = formatUnits(toBigInt(raw), decimals);
  return formatDecimalString(str, maxFraction);
}

export function formatDecimalString(str: string, maxFraction = 4): string {
  const num = Number(str);
  if (!Number.isFinite(num)) return str;
  if (num === 0) return "0";
  const abs = Math.abs(num);
  if (abs >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return num.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (abs >= 1) return num.toLocaleString("en-US", { maximumFractionDigits: maxFraction });
  if (abs >= 0.0001) return num.toLocaleString("en-US", { maximumFractionDigits: Math.max(maxFraction, 6) });
  return num.toExponential(3);
}

export function formatUsd(value: string | number | null | undefined, compact = true): string {
  if (value === null || value === undefined) return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return "—";
  const abs = Math.abs(num);
  if (compact) {
    if (abs >= 1_000_000_000) return `$${(num / 1_000_000_000).toFixed(2)}B`;
    if (abs >= 1_000_000) return `$${(num / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `$${(num / 1_000).toFixed(1)}K`;
  }
  if (abs >= 1) return `$${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (abs === 0) return "$0.00";
  if (abs >= 0.0001) return `$${num.toLocaleString("en-US", { maximumFractionDigits: 6 })}`;
  return `$${num.toExponential(3)}`;
}

export function formatPercent(value: string | number | null | undefined, digits = 2): string {
  if (value === null || value === undefined) return "—";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return "—";
  const sign = num > 0 ? "+" : "";
  return `${sign}${num.toFixed(digits)}%`;
}

export function formatCount(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return num.toLocaleString("en-US");
}

export function timeAgo(date: Date | string | number): string {
  const d = typeof date === "object" ? date : new Date(date);
  const ts = d.getTime();
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function safeParseUnits(input: string, decimals: number): bigint | null {
  const trimmed = input.trim();
  if (!trimmed || !/^\d*\.?\d*$/.test(trimmed) || trimmed === ".") return null;
  try {
    return parseUnits(trimmed, decimals);
  } catch {
    return null;
  }
}

/** bps → "1.00%" */
export function formatBps(bps: number | bigint): string {
  return `${(Number(bps) / 100).toFixed(2)}%`;
}

export function trendClass(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n === 0) return "text-muted-foreground";
  return n > 0 ? "text-emerald-400" : "text-rose-400";
}
