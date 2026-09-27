/**
 * Client-safe decimal helpers. PairFi financial values arrive as bigint, decimal strings,
 * or Prisma Decimal text — never rely on JS Number for tiny prices or cost basis.
 */

export type PlainDec = {
  neg: boolean;
  /** Absolute coefficient. value = unscaled / 10^scale */
  unscaled: bigint;
  scale: number;
};

export const PLAIN_ZERO: PlainDec = { neg: false, unscaled: 0n, scale: 0 };

/** Display floor for ordinary PairFi UI. Smaller nonzero values render as a threshold, not e-notation. */
export const TINY_THRESHOLD = "0.000000000001";

export function expandScientific(input: string): string {
  const s = input.trim();
  const m = s.match(/^([+-]?)(\d+(?:\.\d*)?|\.\d+)[eE]([+-]?\d+)$/);
  if (!m) return s;
  const sign = m[1] === "-" ? "-" : "";
  const raw = m[2];
  const dot = raw.indexOf(".");
  const intRaw = dot === -1 ? raw : raw.slice(0, dot);
  const fracRaw = dot === -1 ? "" : raw.slice(dot + 1);
  const digits = `${intRaw === "" ? "0" : intRaw}${fracRaw}`.replace(/^0+(?=\d)/, "") || "0";
  const exp = Number(m[3]);
  if (!Number.isFinite(exp)) return s;
  const pointFromRight = fracRaw.length - exp;
  if (pointFromRight <= 0) return `${sign}${digits}${"0".repeat(-pointFromRight)}`;
  if (digits.length <= pointFromRight) {
    return `${sign}0.${"0".repeat(pointFromRight - digits.length)}${digits}`;
  }
  const idx = digits.length - pointFromRight;
  return `${sign}${digits.slice(0, idx)}.${digits.slice(idx)}`;
}

function stringifyInput(
  value: string | number | bigint | { toFixed?: (digits?: number) => string; toString(): string } | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return String(value);
  }
  if (typeof value === "object") {
    if (typeof value.toFixed === "function") {
      try {
        const fixed = value.toFixed();
        if (typeof fixed === "string" && fixed.length > 0 && fixed !== "NaN") return fixed;
      } catch {
        /* fall through */
      }
    }
    return value.toString();
  }
  const s = value.trim();
  return s.length ? s : null;
}

export function parsePlain(
  value: string | number | bigint | { toFixed?: (digits?: number) => string; toString(): string } | null | undefined,
): PlainDec | null {
  const raw = stringifyInput(value);
  if (raw === null) return null;
  let s = raw.replace(/,/g, "").trim();
  if (!s || s === "NaN" || s === "Infinity" || s === "-Infinity") return null;
  s = expandScientific(s);
  const m = s.match(/^([+-])?(\d*)(?:\.(\d*))?$/);
  if (!m) return null;
  const neg = m[1] === "-";
  const intPart = m[2] ?? "";
  const fracPart = m[3] ?? "";
  if (!intPart && !fracPart) return null;
  const digits = `${intPart || "0"}${fracPart}`.replace(/^0+(?=\d)/, "") || "0";
  try {
    const unscaled = BigInt(digits);
    return { neg: neg && unscaled !== 0n, unscaled, scale: fracPart.length };
  } catch {
    return null;
  }
}

export function isZero(d: PlainDec): boolean {
  return d.unscaled === 0n;
}

function align(a: PlainDec, b: PlainDec): { a: bigint; b: bigint; scale: number } {
  const scale = Math.max(a.scale, b.scale);
  return {
    a: a.unscaled * 10n ** BigInt(scale - a.scale),
    b: b.unscaled * 10n ** BigInt(scale - b.scale),
    scale,
  };
}

export function cmpAbs(a: PlainDec, b: PlainDec): number {
  const x = align(a, b);
  if (x.a < x.b) return -1;
  if (x.a > x.b) return 1;
  return 0;
}

export function roundTo(d: PlainDec, maxFrac: number): PlainDec {
  const frac = Math.max(0, Math.min(40, Math.floor(maxFrac)));
  if (d.scale <= frac) {
    const pad = frac - d.scale;
    return { neg: d.neg, unscaled: d.unscaled * 10n ** BigInt(pad), scale: frac };
  }
  const drop = d.scale - frac;
  const div = 10n ** BigInt(drop);
  const half = div / 2n;
  let q = d.unscaled / div;
  if (d.unscaled % div >= half) q += 1n;
  return { neg: d.neg && q !== 0n, unscaled: q, scale: frac };
}

export function significantFractionDigits(d: PlainDec, significant = 4, cap = 18): number {
  if (isZero(d)) return 0;
  const full = formatPlain(d, { maxFrac: Math.max(d.scale, 18), minFrac: 0, grouping: false });
  const frac = full.replace(/^-/, "").split(".")[1] ?? "";
  const first = frac.search(/[1-9]/);
  if (first < 0) return 0;
  return Math.min(cap, first + significant);
}

function groupInt(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function formatPlain(
  d: PlainDec,
  opts: { maxFrac: number; minFrac?: number; grouping?: boolean; stripTrailing?: boolean } = { maxFrac: 18 },
): string {
  const minFrac = opts.minFrac ?? 0;
  const strip = opts.stripTrailing ?? true;
  const rounded = roundTo(d, Math.max(opts.maxFrac, minFrac));
  const scale = rounded.scale;
  const digits = rounded.unscaled.toString().padStart(scale + 1, "0");
  const intRaw = scale === 0 ? digits : digits.slice(0, digits.length - scale);
  const fracRaw = scale === 0 ? "" : digits.slice(digits.length - scale);
  let frac = fracRaw;
  if (strip && frac.length > minFrac) {
    frac = frac.replace(/0+$/, "");
    if (frac.length < minFrac) frac = frac.padEnd(minFrac, "0");
  } else if (!strip && frac.length < minFrac) {
    frac = frac.padEnd(minFrac, "0");
  }
  const intPart = (opts.grouping ? groupInt(intRaw.replace(/^0+(?=\d)/, "") || "0") : intRaw.replace(/^0+(?=\d)/, "") || "0");
  const sign = rounded.neg && rounded.unscaled !== 0n ? "-" : "";
  if (!frac) return `${sign}${intPart}`;
  return `${sign}${intPart}.${frac}`;
}

export function containsScientific(s: string): boolean {
  return /e[+-]/i.test(s);
}

/** Clamp a decimal string to PostgreSQL NUMERIC(precision, scale). Overflow returns null. */
export function fitSqlDecimal(
  value: string | number | bigint | { toFixed?: (digits?: number) => string; toString(): string } | null | undefined,
  precision: number,
  scale: number,
): string | null {
  const parsed = parsePlain(value);
  if (!parsed) return null;
  const maxInt = Math.max(1, precision - scale);
  const text = formatPlain(parsed, { maxFrac: Math.max(0, scale), minFrac: 0, grouping: false });
  const whole = text.replace(/^-/, "").split(".")[0] ?? "0";
  if (whole.length > maxInt) return null;
  return text;
}

export function toScaledInt(d: PlainDec, scale: number): bigint {
  const mag = d.unscaled;
  let out: bigint;
  if (d.scale === scale) out = mag;
  else if (d.scale < scale) out = mag * 10n ** BigInt(scale - d.scale);
  else {
    const div = 10n ** BigInt(d.scale - scale);
    const half = div / 2n;
    out = mag / div;
    if (mag % div >= half) out += 1n;
  }
  return d.neg ? -out : out;
}

export function fromScaledInt(n: bigint, scale: number): PlainDec {
  const neg = n < 0n;
  return { neg, unscaled: neg ? -n : n, scale };
}

export function mulPlain(a: PlainDec, b: PlainDec): PlainDec {
  const neg = a.neg !== b.neg && a.unscaled !== 0n && b.unscaled !== 0n;
  return { neg, unscaled: a.unscaled * b.unscaled, scale: a.scale + b.scale };
}

export function addPlain(a: PlainDec, b: PlainDec): PlainDec {
  const x = align(a, b);
  const av = a.neg ? -x.a : x.a;
  const bv = b.neg ? -x.b : x.b;
  const sum = av + bv;
  const neg = sum < 0n;
  return { neg, unscaled: neg ? -sum : sum, scale: x.scale };
}

export function subPlain(a: PlainDec, b: PlainDec): PlainDec {
  return addPlain(a, { neg: b.unscaled !== 0n ? !b.neg : false, unscaled: b.unscaled, scale: b.scale });
}

export function divPlain(a: PlainDec, b: PlainDec, outScale: number): PlainDec | null {
  if (isZero(b)) return null;
  const scale = Math.max(0, Math.min(40, outScale));
  const aSigned = a.neg ? -a.unscaled : a.unscaled;
  const bSigned = b.neg ? -b.unscaled : b.unscaled;
  const num = aSigned * 10n ** BigInt(scale + b.scale);
  const den = bSigned * 10n ** BigInt(a.scale);
  let q = num / den;
  const rem = num % den;
  const remAbs = rem < 0n ? -rem : rem;
  const denAbs = den < 0n ? -den : den;
  if (remAbs * 2n >= denAbs) q += q >= 0n ? 1n : -1n;
  return fromScaledInt(q, scale);
}

export const TINY_PLAIN = parsePlain(TINY_THRESHOLD)!;
