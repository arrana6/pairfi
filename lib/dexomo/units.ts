/** Integer scales. Settlement must not pass through JavaScript Number. */

export const USD_MICRO = 6;
export const PRICE_SCALE = 18;
const MICRO = 1_000_000n;
/** Difference between a 1e18 USD price and a 1e6 USD micro amount. */
const PRICE_TO_MICRO = 10n ** BigInt(PRICE_SCALE - USD_MICRO);

export function parseIntegerDecimal(input: string, scaleDigits: number): bigint | null {
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  if (value.length > 80) return null;
  const [whole, frac = ""] = value.split(".");
  if (!whole || whole.length > 40) return null;
  const fraction = (frac + "0".repeat(scaleDigits)).slice(0, scaleDigits);
  try {
    return BigInt(whole) * 10n ** BigInt(scaleDigits) + BigInt(fraction || "0");
  } catch {
    return null;
  }
}

/** User-entered USD. More than 6 fractional digits is rejected (no silent rounding). */
export function parseUsdMicro(input: string): bigint | null {
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  const frac = value.split(".")[1] ?? "";
  if (frac.length > USD_MICRO) return null;
  return parseIntegerDecimal(value, USD_MICRO);
}

/**
 * Observed USD price → integer at 1e18. Extra fractional digits beyond 18 are truncated
 * (no rounding). Invalid strings return null. This does not invent a price.
 */
export function parseUsdPrice1e18(input: string): bigint | null {
  return parseIntegerDecimal(input.trim(), PRICE_SCALE);
}

export function formatUsdMicro(micro: bigint): string {
  const negative = micro < 0n;
  const value = negative ? -micro : micro;
  const whole = value / MICRO;
  const fraction = (value % MICRO).toString().padStart(USD_MICRO, "0").replace(/0+$/, "");
  const text = fraction ? `${whole.toString()}.${fraction}` : whole.toString();
  return negative ? `-${text}` : text;
}

export function bpsOf(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps)) / 10_000n;
}

export function lossBps(basis: bigint, current: bigint): bigint {
  if (basis <= 0n || current >= basis) return 0n;
  return ((basis - current) * 10_000n) / basis;
}

/** Tokens credited for a paper buy at an observed price, after a slippage haircut. */
export function tokensForBuy(notionalUsdMicro: bigint, price1e18: bigint, baseDecimals: number, slippageBps: number): bigint {
  if (price1e18 <= 0n) return 0n;
  if (baseDecimals < 0 || baseDecimals > 36) return 0n;
  const scale = 10n ** BigInt(baseDecimals);
  const gross = (notionalUsdMicro * PRICE_TO_MICRO * scale) / price1e18;
  const haircut = (gross * BigInt(slippageBps)) / 10_000n;
  return gross - haircut;
}

/** Paper proceeds in USD micro for selling a raw token quantity at an observed price. */
export function proceedsForSell(quantityRaw: bigint, price1e18: bigint, baseDecimals: number, slippageBps: number): bigint {
  if (price1e18 <= 0n || quantityRaw <= 0n) return 0n;
  if (baseDecimals < 0 || baseDecimals > 36) return 0n;
  const scale = 10n ** BigInt(baseDecimals);
  const gross = (quantityRaw * price1e18) / (scale * PRICE_TO_MICRO);
  const haircut = (gross * BigInt(slippageBps)) / 10_000n;
  return gross - haircut;
}

export function isAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

export function isBytes32(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value);
}

export function isPairId(value: string): boolean {
  return isAddress(value) || isBytes32(value);
}

export function utcDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}
