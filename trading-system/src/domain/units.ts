const USD_SCALE = 1_000_000n;

export function parseUsd(input: string): bigint {
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value)) {
    throw new Error(`Invalid USD amount "${input}"`);
  }
  const [whole, frac = ""] = value.split(".");
  const fraction = (frac + "000000").slice(0, 6);
  return BigInt(whole) * USD_SCALE + BigInt(fraction);
}

export function formatUsd(micro: bigint): string {
  return formatUnits(micro, 6);
}

export function parseUnits(input: string, decimals: number): bigint {
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value)) {
    throw new Error(`Invalid amount "${input}"`);
  }
  const [whole, frac = ""] = value.split(".");
  if (frac.length > decimals) {
    throw new Error(`Amount "${input}" has more than ${decimals} decimal places`);
  }
  const fraction = frac.padEnd(decimals, "0");
  const scale = 10n ** BigInt(decimals);
  return BigInt(whole) * scale + (fraction ? BigInt(fraction) : 0n);
}

export function formatUnits(amount: bigint, decimals: number): string {
  const negative = amount < 0n;
  const value = negative ? -amount : amount;
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  const text = fraction ? `${whole.toString()}.${fraction}` : whole.toString();
  return negative ? `-${text}` : text;
}

export function usdToRaw(micro: bigint, decimals: number, tokenPriceUsdMicro: bigint): bigint {
  if (tokenPriceUsdMicro <= 0n) throw new Error("Token price must be positive");
  const scale = 10n ** BigInt(decimals);
  return (micro * scale) / tokenPriceUsdMicro;
}

/** Spot price of 1 base token in USD micro. */
export function spotPriceUsdMicro(input: {
  reserveBase: bigint;
  reserveQuote: bigint;
  baseDecimals: number;
  quoteDecimals: number;
  quotePriceUsdMicro: bigint;
}): bigint {
  if (input.reserveBase <= 0n) return 0n;
  const baseScale = 10n ** BigInt(input.baseDecimals);
  const quoteScale = 10n ** BigInt(input.quoteDecimals);
  return (input.reserveQuote * baseScale * input.quotePriceUsdMicro) / (input.reserveBase * quoteScale);
}

export function compare(op: "gte" | "lte", left: bigint, right: bigint): boolean {
  return op === "gte" ? left >= right : left <= right;
}
