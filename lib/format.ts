import { formatUnits, parseUnits } from "viem";
import {
  TINY_PLAIN,
  TINY_THRESHOLD,
  cmpAbs,
  containsScientific,
  formatPlain,
  isZero,
  parsePlain,
  roundTo,
  significantFractionDigits,
  type PlainDec,
} from "@/lib/decimal-plain";

/**
 * All financial math stays in BigInt / decimal strings. These helpers only format for display.
 * Ordinary PairFi price UI must never emit JavaScript scientific notation (`e-` / `e+`).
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

function usdMaxFrac(abs: PlainDec): number {
  const one = parsePlain("1")!;
  const cent = parsePlain("0.01")!;
  const four = parsePlain("0.0001")!;
  const six = parsePlain("0.000001")!;
  if (cmpAbs(abs, one) >= 0) return 2;
  if (cmpAbs(abs, cent) >= 0) return 4;
  if (cmpAbs(abs, four) >= 0) return 6;
  if (cmpAbs(abs, six) >= 0) return 8;
  return Math.max(8, significantFractionDigits(abs, 4, 18));
}

/** Keep the adaptive window so $0.000024 does not collapse to a 6-decimal look. */
function usdMinFrac(abs: PlainDec, maxFrac: number): number {
  const one = parsePlain("1")!;
  if (cmpAbs(abs, one) >= 0) return 2;
  const four = parsePlain("0.0001")!;
  if (cmpAbs(abs, four) < 0) return maxFrac;
  return 0;
}

function quoteMaxFrac(abs: PlainDec): number {
  const one = parsePlain("1")!;
  if (cmpAbs(abs, one) >= 0) return 6;
  return Math.max(6, significantFractionDigits(abs, 4, 18));
}

function assertNoSci(s: string): string {
  if (containsScientific(s)) return s.replace(/e[+-]/gi, "");
  return s;
}

function formatTinyThreshold(usd: boolean): string {
  return usd ? `$<${TINY_THRESHOLD}` : `<${TINY_THRESHOLD}`;
}

/**
 * Shared USD formatter. Compact K/M/B only for large magnitudes. Tiny prices keep
 * significant digits and never collapse to `$0.00` or scientific notation.
 */
function formatUsdAmount(
  value: string | number | bigint | { toFixed?: (digits?: number) => string; toString(): string } | null | undefined,
  compact: boolean,
  floor: boolean,
): string {
  if (value === null || value === undefined) return "—";
  const d = parsePlain(value);
  if (!d) return "—";
  if (isZero(d)) return "$0.00";
  const abs = { ...d, neg: false };
  if (floor && cmpAbs(abs, TINY_PLAIN) < 0) return formatTinyThreshold(true);

  if (compact) {
    const trillion = parsePlain("1000000000000")!;
    const billion = parsePlain("1000000000")!;
    const million = parsePlain("1000000")!;
    const tenK = parsePlain("10000")!;
    const compactNum = Number(formatPlain(abs, { maxFrac: 12, grouping: false }));
    if (Number.isFinite(compactNum)) {
      const sign = d.neg ? "-" : "";
      if (cmpAbs(abs, trillion) >= 0) return assertNoSci(`${sign}$${(compactNum / 1_000_000_000_000).toFixed(2)}T`);
      if (cmpAbs(abs, billion) >= 0) return assertNoSci(`${sign}$${(compactNum / 1_000_000_000).toFixed(2)}B`);
      if (cmpAbs(abs, million) >= 0) return assertNoSci(`${sign}$${(compactNum / 1_000_000).toFixed(2)}M`);
      if (cmpAbs(abs, tenK) >= 0) return assertNoSci(`${sign}$${(compactNum / 1_000).toFixed(1)}K`);
    }
  }

  const one = parsePlain("1")!;
  const maxFrac = usdMaxFrac(abs);
  const minFrac = usdMinFrac(abs, maxFrac);
  const body = formatPlain(abs, { maxFrac, minFrac, grouping: cmpAbs(abs, one) >= 0 });
  return assertNoSci(`${d.neg ? "-" : ""}$${body}`);
}

/** Shared USD formatter. Compact K/M/B only for large magnitudes. Sub-pico amounts stay below the display floor. */
export function formatUsd(value: string | number | bigint | { toFixed?: (digits?: number) => string; toString(): string } | null | undefined, compact = true): string {
  return formatUsdAmount(value, compact, true);
}

/** USD price path: never compact to K/M/B, and keep a stored sub-pico price instead of replacing it with a floor. */
export function formatUsdPrice(value: string | number | bigint | { toFixed?: (digits?: number) => string; toString(): string } | null | undefined): string {
  return formatUsdAmount(value, false, false);
}

export function formatSignedUsd(value: string | number | bigint | { toFixed?: (digits?: number) => string; toString(): string } | null | undefined): string {
  const formatted = formatUsd(value, false);
  if (formatted === "—" || formatted === "$0.00") return formatted;
  if (formatted.startsWith("-") || formatted.startsWith("$-") || formatted.startsWith("-$")) return formatted.startsWith("-") ? formatted : `-${formatted.replace("$-", "$")}`;
  return `+${formatted}`;
}

/**
 * Quote-asset price (WETH, USDG, …). Keeps meaningful digits for sub-wei-looking spots
 * without scientific notation or trailing zeros.
 */
export function formatQuotePrice(
  value: string | number | bigint | { toFixed?: (digits?: number) => string; toString(): string } | null | undefined,
  symbol?: string,
): string {
  if (value === null || value === undefined) return "—";
  const d = parsePlain(value);
  if (!d) return "—";
  if (isZero(d)) {
    const zero = "0";
    return symbol ? `${zero} ${symbol}` : zero;
  }
  const abs = { ...d, neg: false };
  const printable = parsePlain("0.000000000000000001");
  if (printable && cmpAbs(abs, printable) < 0) {
    const t = formatTinyThreshold(false);
    return symbol ? `${t} ${symbol}` : t;
  }
  const maxFrac = quoteMaxFrac(abs);
  const thousandth = parsePlain("0.001")!;
  const minFrac = cmpAbs(abs, thousandth) < 0 ? maxFrac : 0;
  const body = formatPlain(d, { maxFrac, minFrac, grouping: false });
  const out = assertNoSci(body);
  return symbol ? `${out} ${symbol}` : out;
}

export function formatTokenAmount(raw: bigint | string | number, decimals: number, maxFraction = 4): string {
  const str = formatUnits(toBigInt(raw), decimals);
  return formatDecimalString(str, maxFraction);
}

export function formatDecimalString(str: string, maxFraction = 4): string {
  const d = parsePlain(str);
  if (!d) return str;
  if (isZero(d)) return "0";
  const abs = { ...d, neg: false };
  if (cmpAbs(abs, TINY_PLAIN) < 0) return formatTinyThreshold(false);

  const billion = parsePlain("1000000000")!;
  const million = parsePlain("1000000")!;
  const thousand = parsePlain("1000")!;
  if (cmpAbs(abs, billion) >= 0) {
    const n = Number(formatPlain(abs, { maxFrac: 8, grouping: false }));
    if (Number.isFinite(n)) return assertNoSci(`${d.neg ? "-" : ""}${(n / 1_000_000_000).toFixed(2)}B`);
  }
  if (cmpAbs(abs, million) >= 0) {
    const n = Number(formatPlain(abs, { maxFrac: 8, grouping: false }));
    if (Number.isFinite(n)) return assertNoSci(`${d.neg ? "-" : ""}${(n / 1_000_000).toFixed(2)}M`);
  }
  if (cmpAbs(abs, thousand) >= 0) {
    return assertNoSci(formatPlain(d, { maxFrac: Math.min(2, maxFraction), minFrac: 0, grouping: true }));
  }

  const requested = Math.max(0, maxFraction);
  const rounded = roundTo(d, requested);
  if (isZero(rounded) && !isZero(d)) {
    return assertNoSci(formatPlain(d, { maxFrac: Math.max(requested, significantFractionDigits(abs, 4, 18)), minFrac: 0 }));
  }
  const one = parsePlain("1")!;
  const extra = cmpAbs(abs, one) < 0 ? Math.max(requested, Math.min(6, significantFractionDigits(abs, 4, 18))) : requested;
  return assertNoSci(formatPlain(d, { maxFrac: extra, minFrac: 0, grouping: false }));
}

/**
 * Bonding-curve graduation progress as a percent string.
 * Tiny nonzero progress stays visible (0.0047% must not become 0.00%).
 * Dust that still rounds to 0 at 6 decimal places is shown as 0%.
 */
export function formatGraduationPct(progress: number): string {
  const pct = progress * 100;
  if (!Number.isFinite(pct) || pct <= 0) return "0%";
  if (pct >= 100) return "100%";
  if (pct < 1) {
    let digits = 2;
    if (pct < 0.01) {
      const mag = Math.ceil(-Math.log10(pct)) + 1;
      digits = Math.min(6, Math.max(2, mag));
    }
    const body = pct.toFixed(digits);
    if (containsScientific(body) || Number(body) === 0) return "0%";
    return `${body.replace(/(\.\d*?[1-9])0+$/, "$1")}%`;
  }
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

export function formatPercent(value: string | number | null | undefined, digits = 2): string {
  if (value === null || value === undefined) return "—";
  const d = parsePlain(value);
  if (!d) return "—";
  const body = formatPlain(d, { maxFrac: digits, minFrac: digits, stripTrailing: false });
  const sign = d.neg || isZero(d) ? "" : "+";
  return `${sign}${body}%`;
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

export { TINY_THRESHOLD, containsScientific };
