/**
 * Value rules shared by ChangeCell, MetricValue and StatStrip. Pure: no React, no fetching.
 *
 * The one rule behind all of them: UNAVAILABLE IS NEVER ZERO.
 *   - null / undefined / NaN / Infinity / "" / "—" / "NaN" / "undefined" / "null"  -> unavailable (dash + reason)
 *   - a measured 0 (number 0, "0", "0.00")                                         -> shown as a real zero
 */
import type { ReactNode } from "react";
import { cmpAbs, formatPlain, isZero, parsePlain, roundTo, subPlain, type PlainDec } from "@/lib/decimal-plain";

export const UNAVAILABLE_GLYPH = "—";
/** Generic, honest fallback. Callers should pass a specific reason ("Needs 24h of history"). */
export const DEFAULT_UNAVAILABLE_REASON = "Not reported by the data source.";

/** True when a primitive value must render as an unavailable dash instead of text. React nodes are the caller's call. */
export function isUnavailable(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "boolean") return true;
  if (typeof value === "number") return !Number.isFinite(value);
  if (typeof value === "bigint") return false;
  if (typeof value === "string") {
    const text = value.trim();
    if (text === "" || text === UNAVAILABLE_GLYPH || text === "–" || text === "-") return true;
    return /^(nan|null|undefined|infinity|-infinity)$/i.test(text);
  }
  return false;
}

/**
 * Optional text slots (sub-labels, descriptions, details): a missing or stringified-missing primitive
 * (null, undefined, NaN, booleans, "NaN", "undefined", "—") renders nothing instead of the literal text.
 * Elements and arrays are the caller's responsibility and pass through.
 */
export function presentNode(node: ReactNode): ReactNode {
  if (node === null || node === undefined) return null;
  if (typeof node === "object") return node;
  return isUnavailable(node) ? null : node;
}

/** Non-empty reason, always. A reason that is itself blank or a stringified missing value ("NaN", "undefined") falls back to the default. */
export function reasonOrDefault(reason: string | null | undefined): string {
  if (typeof reason !== "string" || isUnavailable(reason)) return DEFAULT_UNAVAILABLE_REASON;
  return reason.trim();
}

export type ChangeDirection = "up" | "down" | "flat";
export type FormattedChange = { text: string; direction: ChangeDirection };

const ONE_THOUSAND = parsePlain("1000") as PlainDec;
const ONE_MILLION = parsePlain("1000000") as PlainDec;
const CAP = parsePlain("1000000000000000") as PlainDec; // 1e15

function toPlain(value: unknown): PlainDec | null {
  if (typeof value === "number" || typeof value === "string" || typeof value === "bigint") return parsePlain(value);
  return null;
}

function compactMagnitude(abs: PlainDec): string {
  const n = Number(formatPlain(abs, { maxFrac: 6, grouping: false }));
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  return `${(n / 1e6).toFixed(2)}M`;
}

/**
 * Format a percent-point change ("12.5" means 12.5%) with sign. Returns null when unavailable.
 *  - below 1,000%  : `digits` decimals ("+12.34%", "-5.20%")
 *  - 1,000% to <1M%: whole percent with grouping ("+12,346%")
 *  - 1M% and above : compact ("+1.23M%", "+4.50B%"); at 1e15 and above ">999T%"
 *  - a value that rounds to zero at the shown precision, and an exact zero, are flat ("0.00%", no sign)
 */
export function formatChange(value: unknown, digits = 2): FormattedChange | null {
  const dec = toPlain(value);
  if (!dec) return null;
  const places = Number.isFinite(digits) ? Math.max(0, Math.min(6, Math.floor(digits))) : 2;
  const abs: PlainDec = { ...dec, neg: false };

  if (cmpAbs(abs, CAP) >= 0) {
    return dec.neg ? { text: "<-999T%", direction: "down" } : { text: ">999T%", direction: "up" };
  }

  let body: string;
  let zero = false;
  if (cmpAbs(abs, ONE_MILLION) >= 0) {
    body = compactMagnitude(abs);
  } else if (cmpAbs(abs, ONE_THOUSAND) >= 0) {
    body = formatPlain(abs, { maxFrac: 0, minFrac: 0, grouping: true });
  } else {
    zero = isZero(roundTo(abs, places));
    body = formatPlain(abs, { maxFrac: places, minFrac: places, grouping: false, stripTrailing: false });
  }

  if (zero) return { text: `${body}%`, direction: "flat" };
  return dec.neg ? { text: `-${body}%`, direction: "down" } : { text: `+${body}%`, direction: "up" };
}

/** Direction of a value update, for the opt-in update flash. null when either side is unavailable or nothing changed. */
export function flashDirection(previous: unknown, next: unknown): "up" | "down" | null {
  const a = toPlain(previous);
  const b = toPlain(next);
  if (!a || !b) return null;
  const diff = subPlain(b, a);
  if (isZero(diff)) return null;
  return diff.neg ? "down" : "up";
}
