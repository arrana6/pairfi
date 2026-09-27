import { formatUnits } from 'viem';

export function tokenAmount(raw: string | null | undefined, decimals: number | null | undefined): string | null {
  if (raw == null || decimals == null || !Number.isInteger(decimals) || decimals < 0 || decimals > 36 || !/^-?\d+$/.test(raw)) return null;
  return formatUnits(BigInt(raw), decimals);
}
export function feeLabel(fee: number | null | undefined, venue = "uniswap-v4"): string {
  if (fee == null) return '—';
  if (venue === 'uniswap-v2') return `${fee / 100}%`; // V2 cache uses basis points; V4 uses pips.
  return fee === 0x800000 ? 'Dynamic' : `${fee / 10000}%`;
}
export function pairIdentity(m: {chainId: number; base: {address: string}; quote: {address: string}}): string {
  return [m.chainId, ...[m.base.address.toLowerCase(), m.quote.address.toLowerCase()].sort()].join(':');
}
type Pool = {marketKey: string; chainId: number; base: {address: string}; quote: {address: string}; liquidityUsd: string | null; volume24hUsd: string | null; trades24h: number | null; lastSwapAt?: string | null};
const numeric = (v: string | number | null | undefined) => v == null || !Number.isFinite(Number(v)) ? -1 : Number(v);
export function comparePools(a: Pool, b: Pool): number {
  return numeric(b.liquidityUsd)-numeric(a.liquidityUsd) || numeric(b.volume24hUsd)-numeric(a.volume24hUsd) || numeric(b.trades24h)-numeric(a.trades24h) || (b.lastSwapAt ?? '').localeCompare(a.lastSwapAt ?? '') || a.marketKey.localeCompare(b.marketKey);
}
/** For bounded search results only. Homepage grouping happens before SQL pagination. */
export function groupPools<T extends Pool>(markets: T[]): (T & {poolCount: number})[] {
  const groups = new Map<string, Map<string,T>>();
  for (const m of markets) {
    const key = pairIdentity(m), pools = groups.get(key) ?? new Map<string,T>();
    pools.set(m.marketKey.toLowerCase(),m); groups.set(key,pools);
  }
  return [...groups.values()].map(pools=>({...[...pools.values()].sort(comparePools)[0],poolCount:pools.size}));
}
