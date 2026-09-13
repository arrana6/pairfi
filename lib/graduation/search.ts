import { isNonZeroBytes32, normalizeAddress, normalizeAmmPool, normalizeBytes32 } from "./model";

export function isAddressQuery(q: string): boolean {
  return /^0x[0-9a-f]{40}$/.test(q.toLowerCase());
}

export function isPoolIdQuery(q: string): boolean {
  return isNonZeroBytes32(q);
}

export function matchesGraduationSearch(
  q: string,
  market: {
    pairId: string;
    ammPool?: string | null;
    bondingCurve?: string | null;
    v4?: { poolId?: string | null; locker?: string | null; hook?: string | null } | null;
  },
): boolean {
  const query = q.trim().toLowerCase();
  if (!query) return false;
  if (market.pairId.toLowerCase() === query) return true;
  if (normalizeAmmPool(market.ammPool) === query) return true;
  if (market.bondingCurve && market.bondingCurve.toLowerCase() === query) return true;
  if (isPoolIdQuery(query) && normalizeBytes32(market.v4?.poolId) === query) return true;
  if (isAddressQuery(query)) {
    if (normalizeAddress(market.v4?.locker) === query) return true;
    if (normalizeAddress(market.v4?.hook) === query) return true;
  }
  return false;
}
