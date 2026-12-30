/**
 * Token-denominated quote math for 46630 testnet engineering.
 * Prices are tUSDG per WETH. USD conversion is not used.
 */

export function tusdgPerWethPrice(amountInWei: bigint, amountOutTusdg: bigint): string | null {
  if (amountInWei <= 0n || amountOutTusdg <= 0n) return null;
  const scaled = (amountOutTusdg * 10n ** 18n * 10n ** 18n) / (amountInWei * 10n ** 6n);
  const whole = scaled / 10n ** 18n;
  const frac = (scaled % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, "");
  return frac.length > 0 ? `${whole.toString()}.${frac}` : whole.toString();
}

export function formatTokenAmount(amount: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const whole = amount / base;
  const frac = (amount % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac.length > 0 ? `${whole.toString()}.${frac}` : whole.toString();
}
