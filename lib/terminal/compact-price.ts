/**
 * Compact display of very small token prices: 0.000000000000000426 → 0.0₁₅4263.
 *
 * Pure and client-safe. Decimal strings are handled exactly; chart axis numbers go through
 * `toExponential`, so magnitudes below 1e-18 never collapse to zero or scientific notation.
 * Prices at or above the threshold use the shared formatters unchanged.
 */
import { formatQuotePrice, formatUsdPrice } from "@/lib/format";
import { parsePlain } from "@/lib/decimal-plain";

const SUBSCRIPT = ["₀", "₁", "₂", "₃", "₄", "₅", "₆", "₇", "₈", "₉"] as const;

/** Leading fractional zeros at which a price switches to subscript notation (0.0000x and smaller). */
export const COMPACT_MIN_ZEROS = 4;
export const COMPACT_SIGNIFICANT = 4;

export type CompactPriceParts = {
  /** Total leading zeros after the decimal point. */
  zeros: number;
  /** Significant digits after the zeros, rounded, trailing zeros stripped. */
  digits: string;
};

export function subscriptDigits(n: number): string {
  return String(Math.max(0, Math.trunc(n)))
    .split("")
    .map((d) => SUBSCRIPT[Number(d)] ?? d)
    .join("");
}

function partsFromFraction(fraction: string, significant: number): CompactPriceParts | null {
  const zeros = fraction.length - fraction.replace(/^0+/, "").length;
  const rest = fraction.slice(zeros);
  if (!rest) return null;
  const sig = Math.max(1, Math.min(12, Math.trunc(significant)));
  const head = rest.slice(0, sig).padEnd(sig, "0");
  const next = Number(rest[sig] ?? "0");
  let rounded = BigInt(head) + (next >= 5 ? 1n : 0n);
  let z = zeros;
  if (rounded.toString().length > sig) {
    rounded /= 10n;
    z -= 1;
  }
  const digits = rounded.toString().padStart(sig, "0").replace(/0+$/, "") || "0";
  return { zeros: z, digits };
}

/** Subscript parts for a positive price below 0.0001, or null when the normal formatter should be used. */
export function compactPriceParts(
  value: string | number | null | undefined,
  significant = COMPACT_SIGNIFICANT,
): CompactPriceParts | null {
  if (value == null || value === "") return null;
  let fraction: string | null = null;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0 || value >= 1) return null;
    const [mantissa, exp] = value.toExponential(Math.min(15, significant + 3)).split("e");
    const exponent = Number(exp);
    const mantissaDigits = mantissa.replace(".", "").replace("-", "");
    if (!Number.isInteger(exponent) || exponent >= 0) return null;
    fraction = "0".repeat(-exponent - 1) + mantissaDigits;
  } else {
    const d = parsePlain(value);
    if (!d || d.neg || d.unscaled === 0n) return null;
    const raw = d.unscaled.toString();
    if (raw.length > d.scale) return null;
    fraction = raw.padStart(d.scale, "0");
  }
  const parts = partsFromFraction(fraction, significant);
  if (!parts || parts.zeros < COMPACT_MIN_ZEROS) return null;
  return parts;
}

/** Plain-text form, safe for canvas axis labels and aria text: "0.0₁₅4263". */
export function compactPartsText(parts: CompactPriceParts): string {
  return `0.0${subscriptDigits(parts.zeros)}${parts.digits}`;
}

/** Price text for headers, tables and tooltips. Tiny prices use subscript zeros; others use the shared formatters. */
export function formatCompactPrice(
  value: string | null | undefined,
  unit: "usd" | "quote",
  symbol?: string,
): string {
  if (value == null || value === "") return "—";
  const parts = compactPriceParts(value);
  if (!parts) return unit === "usd" ? formatUsdPrice(value) : formatQuotePrice(value, symbol);
  const body = compactPartsText(parts);
  if (unit === "usd") return `$${body}`;
  return symbol ? `${body} ${symbol}` : body;
}

/**
 * Axis tick labels for a price scale whose values are all below 0.0001. Returns null when the
 * caller should keep its normal formatter. Significant digits grow until distinct ticks differ.
 */
export function formatCompactAxisTicks(prices: readonly number[], unit: "usd" | "quote"): { labels: string[]; significant: number } | null {
  const finite = prices.filter((p) => Number.isFinite(p));
  if (finite.length === 0) return null;
  const maxAbs = Math.max(...finite.map((p) => Math.abs(p)));
  if (!(maxAbs > 0) || maxAbs >= 0.0001) return null;
  for (let sig = 2; sig <= 8; sig += 1) {
    const labels = prices.map((p) => compactAxisLabel(p, unit, sig));
    const seen = new Map<string, number>();
    let collide = false;
    prices.forEach((p, i) => {
      const prev = seen.get(labels[i]!);
      if (prev !== undefined && prev !== p) collide = true;
      seen.set(labels[i]!, p);
    });
    if (!collide || sig === 8) return { labels, significant: sig };
  }
  return null;
}

/** One axis or crosshair label. Non-positive values (scale padding) read as 0, never a negative price. */
export function compactAxisLabel(price: number, unit: "usd" | "quote", significant = COMPACT_SIGNIFICANT): string {
  const prefix = unit === "usd" ? "$" : "";
  if (!Number.isFinite(price) || price <= 0) return `${prefix}0`;
  const parts = compactPriceParts(price, significant);
  if (parts) return `${prefix}${compactPartsText(parts)}`;
  const digits = Math.max(2, Math.min(8, significant + 2));
  return `${prefix}${price.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "")}`;
}
