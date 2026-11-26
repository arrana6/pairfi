import { formatUnits } from "viem";
import { addPlain, cmpAbs, formatPlain, parsePlain, type PlainDec } from "@/lib/decimal-plain";
import { PRICE_SCALE, USDG_ADDRESS, WETH_ADDRESS, NATIVE_ETH_ADDRESS } from "./constants";
import { isNativeAsset } from "./identity";

const Q192 = 1n << 192n;

export function isUsdPegQuote(address: string): boolean {
  return address.toLowerCase() === USDG_ADDRESS.toLowerCase();
}

export function isEthQuote(address: string): boolean {
  const v = address.toLowerCase();
  return v === WETH_ADDRESS.toLowerCase() || v === NATIVE_ETH_ADDRESS.toLowerCase() || isNativeAsset(address);
}

export function decimalFromRatio(numerator: bigint, denominator: bigint, scale = PRICE_SCALE): string | null {
  if (denominator === 0n) return null;
  const neg = numerator < 0n !== denominator < 0n;
  const num = numerator < 0n ? -numerator : numerator;
  const den = denominator < 0n ? -denominator : denominator;
  const scaled = (num * 10n ** BigInt(scale)) / den;
  const whole = scaled / 10n ** BigInt(scale);
  const frac = scaled % 10n ** BigInt(scale);
  const fracStr = frac.toString().padStart(scale, "0").replace(/0+$/, "");
  const body = fracStr.length ? `${whole.toString()}.${fracStr}` : whole.toString();
  return neg && body !== "0" ? `-${body}` : body;
}

export function humanAmount(raw: bigint, decimals: number | null | undefined): string | null {
  if (decimals == null || decimals < 0 || decimals > 36) return null;
  try {
    const abs = raw < 0n ? -raw : raw;
    const formatted = formatUnits(abs, decimals);
    return raw < 0n && formatted !== "0" ? `-${formatted}` : formatted;
  } catch {
    return null;
  }
}

/** Trade size for a candle. Buy and sell amounts must not cancel. */
export function unsignedHumanAmount(raw: bigint | string, decimals: number | null | undefined): string | null {
  const value = typeof raw === "bigint" ? raw : BigInt(raw);
  const human = humanAmount(value < 0n ? -value : value, decimals);
  return human?.startsWith("-") ? human.slice(1) : human ?? null;
}

/**
 * Uniswap V4/V3 sqrtPriceX96 is token1 per token0 in Q64.96.
 * Returns a decimal string, never a JS number.
 */
export function priceToken1PerToken0(sqrtPriceX96: bigint, decimals0: number, decimals1: number): string | null {
  if (sqrtPriceX96 <= 0n) return null;
  const num = sqrtPriceX96 * sqrtPriceX96 * 10n ** BigInt(decimals0);
  const den = Q192 * 10n ** BigInt(decimals1);
  return decimalFromRatio(num, den);
}

export function invertPrice(price: string | null): string | null {
  const parsed = parsePlain(price);
  if (!parsed || parsed.unscaled === 0n) return null;
  const one: PlainDec = { neg: false, unscaled: 1n, scale: 0 };
  return divPlain(one, parsed, PRICE_SCALE);
}

function divPlain(a: PlainDec, b: PlainDec, scale: number): string | null {
  if (b.unscaled === 0n) return null;
  const aScale = 10n ** BigInt(a.scale);
  const bScale = 10n ** BigInt(b.scale);
  const num = a.unscaled * bScale * 10n ** BigInt(scale);
  const den = b.unscaled * aScale;
  const raw = num / den;
  const neg = a.neg !== b.neg;
  const whole = raw / 10n ** BigInt(scale);
  const frac = raw % 10n ** BigInt(scale);
  const fracStr = frac.toString().padStart(scale, "0").replace(/0+$/, "");
  const body = fracStr.length ? `${whole.toString()}.${fracStr}` : whole.toString();
  return neg && body !== "0" ? `-${body}` : body;
}

export function quotePerBaseFromSqrt(input: {
  sqrtPriceX96: bigint;
  decimals0: number;
  decimals1: number;
  baseIsCurrency0: boolean;
}): string | null {
  const token1PerToken0 = priceToken1PerToken0(input.sqrtPriceX96, input.decimals0, input.decimals1);
  if (!token1PerToken0) return null;
  return input.baseIsCurrency0 ? token1PerToken0 : invertPrice(token1PerToken0);
}

export function quotePerBaseFromAmounts(input: {
  baseAmount: bigint;
  quoteAmount: bigint;
  baseDecimals: number;
  quoteDecimals: number;
}): string | null {
  const base = input.baseAmount < 0n ? -input.baseAmount : input.baseAmount;
  const quote = input.quoteAmount < 0n ? -input.quoteAmount : input.quoteAmount;
  if (base === 0n || quote === 0n) return null;
  const num = quote * 10n ** BigInt(input.baseDecimals);
  const den = base * 10n ** BigInt(input.quoteDecimals);
  return decimalFromRatio(num, den);
}

export function mulPrice(left: string | null, right: string | null): string | null {
  const a = parsePlain(left);
  const b = parsePlain(right);
  if (!a || !b) return null;
  const unscaled = a.unscaled * b.unscaled;
  const scale = a.scale + b.scale;
  const neg = a.neg !== b.neg;
  return formatPlain({ neg, unscaled, scale }, { maxFrac: PRICE_SCALE, minFrac: 0, grouping: false, stripTrailing: true });
}

/**
 * USD display price from native quote price. USDG is treated as a 1:1 USD peg.
 * WETH/native ETH requires an explicit ETH/USDG price. Unknown quotes stay null.
 */
export function usdFromQuotePrice(priceQuote: string | null, quoteUsd: string | null): string | null {
  if (!priceQuote || quoteUsd == null) return null;
  return mulPrice(priceQuote, quoteUsd);
}

export function canonicalQuoteUsd(quoteAddress: string, ethUsd: string | null): string | null {
  if (isUsdPegQuote(quoteAddress)) return "1";
  if (isEthQuote(quoteAddress)) return ethUsd;
  return null;
}

export function maxPlain(values: Array<string | null | undefined>): string | null {
  let best: PlainDec | null = null;
  for (const v of values) {
    const p = parsePlain(v);
    if (!p) continue;
    if (!best) {
      best = p;
      continue;
    }
    const cmp = p.neg === best.neg ? cmpAbs(p, best) : p.neg ? -1 : 1;
    const signed = p.neg ? -cmp : cmp;
    if (signed > 0) best = p;
  }
  return best
    ? formatPlain(best, { maxFrac: PRICE_SCALE, minFrac: 0, grouping: false, stripTrailing: true })
    : null;
}

export function addAmounts(a: string | null | undefined, b: string | null | undefined): string {
  const left = parsePlain(a) ?? { neg: false, unscaled: 0n, scale: 0 };
  const right = parsePlain(b) ?? { neg: false, unscaled: 0n, scale: 0 };
  return formatPlain(addPlain(left, right), { maxFrac: 18, minFrac: 0, grouping: false, stripTrailing: true });
}

export function cmpPrice(a: string, b: string): number {
  const left = parsePlain(a);
  const right = parsePlain(b);
  if (!left || !right) return 0;
  if (left.neg !== right.neg) return left.neg ? -1 : 1;
  const c = cmpAbs(left, right);
  return left.neg ? -c : c;
}
