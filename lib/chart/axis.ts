import { containsScientific, formatPlain, parsePlain } from "@/lib/decimal-plain";

function clampDigits(n: number): number {
  if (!Number.isFinite(n)) return 4;
  return Math.max(2, Math.min(18, Math.floor(n)));
}

/**
 * Fraction digits needed so adjacent price-axis ticks stay visually distinct.
 * Derived from the minimum positive spacing among the tick values — not a fixed
 * decimal count for every asset.
 */
export function axisFractionDigits(prices: readonly number[]): number {
  const finite = prices.filter((p) => Number.isFinite(p));
  if (finite.length === 0) return 4;
  const sorted = [...finite].sort((a, b) => a - b);
  let minStep = Number.POSITIVE_INFINITY;
  for (let i = 1; i < sorted.length; i++) {
    const step = sorted[i]! - sorted[i - 1]!;
    if (step > 0 && step < minStep) minStep = step;
  }
  if (!Number.isFinite(minStep)) {
    const mag = Math.max(...sorted.map((p) => Math.abs(p)), 0);
    if (mag === 0) return 2;
    return clampDigits(Math.ceil(-Math.log10(mag)) + 3);
  }
  return clampDigits(Math.ceil(-Math.log10(minStep)));
}

function numberToPlainString(price: number): string {
  if (!Number.isFinite(price)) return "0";
  return price.toFixed(18);
}

/**
 * Format a chart Y-axis / price-line label. Never scientific notation.
 * `fractionDigits` is typically `axisFractionDigits` for the visible ticks.
 */
/** Smallest chart step that can still show the smallest non-zero price. */
export function chartPriceMinMove(prices: readonly number[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const price of prices) {
    const abs = Math.abs(price);
    if (abs > 0 && abs < min) min = abs;
  }
  if (!Number.isFinite(min)) return 1e-12;
  // 1/minMove must be an exact power of ten. 1e15 is the last base that stays exact in IEEE-754.
  const exp = Math.floor(Math.log10(min)) - 4;
  const move = 10 ** Math.min(Math.max(exp, -15), 8);
  return Number.isFinite(move) && move > 0 ? move : 1e-15;
}

export function formatChartAxisPrice(
  price: number,
  unit: "usd" | "quote",
  fractionDigits: number,
): string {
  const digits = clampDigits(fractionDigits);
  const d = parsePlain(numberToPlainString(price));
  if (!d) return unit === "usd" ? "$0.00" : "0";
  const body = formatPlain(d, { maxFrac: digits, minFrac: digits, grouping: false, stripTrailing: false });
  const out = unit === "usd" ? `$${body}` : body;
  if (containsScientific(out)) {
    const fallback = unit === "usd" ? `$${price.toFixed(digits)}` : price.toFixed(digits);
    return containsScientific(fallback) ? (unit === "usd" ? "$0.00" : "0") : fallback;
  }
  return out;
}

function labelsCollide(labels: string[], prices: readonly number[]): boolean {
  const seen = new Map<string, number>();
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i]!;
    const prev = seen.get(label);
    if (prev !== undefined && prices[i] !== prices[prev]) return true;
    seen.set(label, i);
  }
  return false;
}

/** Format a full tick set, bumping precision until adjacent distinct prices differ as text. */
export function formatAxisTickPrices(prices: readonly number[], unit: "usd" | "quote"): { labels: string[]; digits: number } {
  let digits = axisFractionDigits(prices);
  let labels = prices.map((p) => formatChartAxisPrice(p, unit, digits));
  while (digits < 18 && labelsCollide(labels, prices)) {
    digits += 1;
    labels = prices.map((p) => formatChartAxisPrice(p, unit, digits));
  }
  return { labels, digits };
}
