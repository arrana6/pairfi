/** Integer scales. Paper settlement does not use JavaScript Number. */

const MICRO = 1_000_000n;
const PRICE_TO_MICRO = 10n ** 12n;

export function parseUsdMicro(input: string): bigint | null {
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value)) return null;
  const fraction = value.split(".")[1] ?? "";
  if (fraction.length > 6) return null;
  const [whole, frac = ""] = value.split(".");
  if (!whole || whole.length > 40) return null;
  return BigInt(whole) * MICRO + BigInt((frac + "000000").slice(0, 6));
}

export function parsePrice1e18(input: string): bigint | null {
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value) || value.length > 80) return null;
  const [whole, frac = ""] = value.split(".");
  if (!whole || whole.length > 40) return null;
  return BigInt(whole) * 10n ** 18n + BigInt((frac + "0".repeat(18)).slice(0, 18) || "0");
}

export function formatUsdMicro(micro: bigint): string {
  const negative = micro < 0n;
  const value = negative ? -micro : micro;
  const whole = value / MICRO;
  const fraction = (value % MICRO).toString().padStart(6, "0").replace(/0+$/, "");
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

export function tokensForBuy(notionalUsdMicro: bigint, price1e18: bigint, baseDecimals: number, slippageBps: number): bigint {
  if (price1e18 <= 0n || baseDecimals < 0 || baseDecimals > 36) return 0n;
  const scale = 10n ** BigInt(baseDecimals);
  const gross = (notionalUsdMicro * PRICE_TO_MICRO * scale) / price1e18;
  return gross - (gross * BigInt(slippageBps)) / 10_000n;
}

export function proceedsForSell(quantityRaw: bigint, price1e18: bigint, baseDecimals: number, slippageBps: number): bigint {
  if (price1e18 <= 0n || quantityRaw <= 0n || baseDecimals < 0 || baseDecimals > 36) return 0n;
  const scale = 10n ** BigInt(baseDecimals);
  const gross = (quantityRaw * price1e18) / (scale * PRICE_TO_MICRO);
  return gross - (gross * BigInt(slippageBps)) / 10_000n;
}

export function isAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

export const OWNER_ID = /^usr_[a-f0-9]{64}$/;
