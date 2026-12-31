/**
 * Screener search helpers for token contract addresses.
 * Pure: no React, no fetching. Pool ids stay pool searches.
 */
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";
import { discoveryAssetHref } from "@/lib/terminal/market-ref";

export function screenerTokenAddress(query: string | null | undefined): string | null {
  return normalizeDiscoveryAddress(query);
}

export function screenerTokenHref(query: string | null | undefined): string | null {
  const address = screenerTokenAddress(query);
  return address ? discoveryAssetHref(address) : null;
}

export function screenerRowTokenHref(address: string | null | undefined): string | null {
  const normalized = normalizeDiscoveryAddress(address);
  return normalized ? discoveryAssetHref(normalized) : null;
}
