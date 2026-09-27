export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const ZERO_BYTES32 = `0x${"0".repeat(64)}`;

export type GraduationKind = "NONE" | "V2" | "V4";

export type V4Graduation = {
  /** bytes32 hex. Never a 20-byte address. */
  poolId: string;
  /** uint256 decimal string */
  positionId: string;
  hook: string;
  locker: string;
  /** uint24 — safe JSON number */
  fee: number;
  /** int24 — safe JSON number */
  tickSpacing: number;
  currency0: string | null;
  currency1: string | null;
  /** uint160 decimal string */
  sqrtPriceX96: string | null;
  tickLower: number | null;
  tickUpper: number | null;
  /** uint128 decimal string */
  liquidity: string | null;
  /** uint256 decimal string */
  dustBase: string | null;
  /** uint256 decimal string */
  dustQuote: string | null;
};

export type V4GraduationRecord = {
  poolId: string;
  positionId: string | number | bigint;
  hook: string;
  locker: string;
  fee: number | bigint;
  tickSpacing: number | bigint;
  currency0?: string | null;
  currency1?: string | null;
  sqrtPriceX96?: string | bigint | null;
  tickLower?: number | bigint | null;
  tickUpper?: number | bigint | null;
  liquidity?: string | bigint | null;
  baseAmount?: string | bigint | { toString(): string } | null;
  quoteAmount?: string | bigint | { toString(): string } | null;
  dustBase?: string | bigint | { toString(): string } | null;
  dustQuote?: string | bigint | { toString(): string } | null;
};

export function isZeroAddress(value: string | null | undefined): boolean {
  return !value || value.toLowerCase() === ZERO_ADDRESS;
}

export function isNonZeroBytes32(value: string | null | undefined): boolean {
  return Boolean(value && value.toLowerCase() !== ZERO_BYTES32 && /^0x[0-9a-fA-F]{64}$/.test(value));
}

export function normalizeAddress(value: string | null | undefined): string | null {
  if (isZeroAddress(value)) return null;
  return value!.toLowerCase();
}

export function normalizeBytes32(value: string | null | undefined): string | null {
  if (!value || !isNonZeroBytes32(value)) return null;
  return value.toLowerCase();
}

export function normalizeAmmPool(value: string | null | undefined): string | null {
  return normalizeAddress(value);
}

export function sortedCurrencies(tokenA: string, tokenB: string): { currency0: string; currency1: string } {
  const a = tokenA.toLowerCase();
  const b = tokenB.toLowerCase();
  return a < b ? { currency0: a, currency1: b } : { currency0: b, currency1: a };
}

export function classifyGraduationKind(input: {
  ammPool?: string | null;
  v4?: { poolId?: string | null } | null;
}): GraduationKind {
  if (input.v4 && isNonZeroBytes32(input.v4.poolId)) return "V4";
  if (normalizeAmmPool(input.ammPool)) return "V2";
  return "NONE";
}

export function toMarketV4(row: V4GraduationRecord | null | undefined): V4Graduation | null {
  if (!row || !isNonZeroBytes32(row.poolId)) return null;
  return {
    poolId: row.poolId.toLowerCase(),
    positionId: row.positionId.toString(),
    hook: row.hook.toLowerCase(),
    locker: row.locker.toLowerCase(),
    fee: Number(row.fee),
    tickSpacing: Number(row.tickSpacing),
    currency0: normalizeAddress(row.currency0 ?? null),
    currency1: normalizeAddress(row.currency1 ?? null),
    sqrtPriceX96: row.sqrtPriceX96 == null ? null : row.sqrtPriceX96.toString(),
    tickLower: row.tickLower == null ? null : Number(row.tickLower),
    tickUpper: row.tickUpper == null ? null : Number(row.tickUpper),
    liquidity: row.liquidity == null ? null : row.liquidity.toString(),
    dustBase: row.dustBase == null ? null : row.dustBase.toString(),
    dustQuote: row.dustQuote == null ? null : row.dustQuote.toString(),
  };
}

/**
 * V2 stores the Uniswap V2 pair on-chain in `ammPool`.
 * V4 leaves `ammPool` at address(0) and records the sidecar; `MarketGraduated.ammPool` is the locker.
 * Never persist the event's locker argument as `ammPool`.
 */
export function resolveIndexedAmmPool(input: {
  onChainAmmPool?: string | null;
  onChainV4PoolId?: string | null;
  existingV4?: boolean;
  readFailed?: boolean;
}): string | null | undefined {
  if (input.readFailed) {
    return input.existingV4 ? null : undefined;
  }
  if (input.existingV4 || isNonZeroBytes32(input.onChainV4PoolId)) return null;
  return normalizeAmmPool(input.onChainAmmPool);
}

export function protocolExcludedWallets(input: {
  bondingCurve?: string | null;
  ammPool?: string | null;
  locker?: string | null;
}): string[] {
  return [input.bondingCurve, normalizeAmmPool(input.ammPool), normalizeAddress(input.locker)].filter(
    (value): value is string => Boolean(value),
  );
}

export function holderProtocolLabel(wallet: string, input: {
  bondingCurve?: string | null;
  ammPool?: string | null;
  locker?: string | null;
}): string | null {
  const w = wallet.toLowerCase();
  if (input.bondingCurve && w === input.bondingCurve.toLowerCase()) return "Bonding curve";
  if (normalizeAmmPool(input.ammPool) === w) return "AMM pool";
  if (normalizeAddress(input.locker) === w) return "Graduation locker";
  return null;
}
