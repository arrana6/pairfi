const SCALED = /^(0|[1-9]\d*)(\.\d+)?$/;
const INTEGER = /^\d+(\.0+)?$/;

export function parseNonNegativeInteger(value: string): bigint | null {
  const trimmed = value.trim();
  if (!INTEGER.test(trimmed)) return null;
  const whole = trimmed.split(".")[0] ?? "";
  if (whole.length > 78) return null;
  const parsed = BigInt(whole);
  if (parsed > 2n ** 256n - 1n) return null;
  return parsed;
}

export function parseScaled(value: string, scale: number): bigint | null {
  if (!Number.isSafeInteger(scale) || scale < 0 || scale > 78) return null;
  const trimmed = value.trim();
  if (!SCALED.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > scale) return null;
  return BigInt(whole ?? "0") * 10n ** BigInt(scale) + BigInt(fraction.padEnd(scale, "0") || "0");
}

export function formatScaled(value: bigint, scale: number): string {
  if (value < 0n || !Number.isSafeInteger(scale) || scale < 0) throw new Error("Invalid scaled value");
  if (scale === 0) return value.toString();
  const text = value.toString().padStart(scale + 1, "0");
  const whole = text.slice(0, -scale);
  const fraction = text.slice(-scale).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export function changeBps(current: bigint, previous: bigint): bigint | null {
  if (previous <= 0n) return null;
  return ((current - previous) * 10_000n) / previous;
}
