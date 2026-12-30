/**
 * Discovery market comparison. Keys are MarketRef marketKeys (`chainId:venueId:poolId`) on chain 4663.
 * This is not the native `/compare` pair page.
 */
import { DISCOVERY_CHAIN_ID, parseMarketKey } from "@/lib/terminal/market-ref";

export const DISCOVERY_COMPARE_LIMIT = 4;

export function parseCompareKeys(raw: string | null | undefined, limit = DISCOVERY_COMPARE_LIMIT): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const ref = parseMarketKey(part.trim());
    if (!ref || ref.chainId !== DISCOVERY_CHAIN_ID) continue;
    if (out.includes(ref.marketKey)) continue;
    out.push(ref.marketKey);
    if (out.length >= limit) break;
  }
  return out;
}

export function discoveryCompareHref(keys: readonly string[]): string {
  const parsed = parseCompareKeys(keys.join(","));
  if (parsed.length === 0) return "/discovery/compare";
  return `/discovery/compare?keys=${encodeURIComponent(parsed.join(","))}`;
}

export function toggleCompareKey(current: readonly string[], marketKey: string): string[] {
  const keys = parseCompareKeys(current.join(","));
  if (keys.includes(marketKey)) return keys.filter((key) => key !== marketKey);
  if (keys.length >= DISCOVERY_COMPARE_LIMIT) return keys;
  const ref = parseMarketKey(marketKey);
  if (!ref || ref.chainId !== DISCOVERY_CHAIN_ID) return keys;
  return [...keys, ref.marketKey];
}
