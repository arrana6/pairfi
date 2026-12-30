import { getAddress, isAddress, type Address, type Hex } from "viem";
import {
  CLASSIFICATION,
  DISCOVERY_CHAIN_ID,
  NATIVE_ETH_ADDRESS,
  PAIRFI_NATIVE_VENUE_ID,
  ROBINHOOD_V2_VENUE,
  ROBINHOOD_V4_VENUE,
} from "./constants";
import type { DiscoveryClassification, QuoteDecision } from "./types";
import { CANONICAL_QUOTE_RANK } from "./constants";

export function invalidHexMarketQuery(value: string): boolean {
  const trimmed = value.trim();
  if (!/^0x/i.test(trimmed)) return false;
  return !/^0x[0-9a-fA-F]{40}$/.test(trimmed) && !/^0x[0-9a-fA-F]{64}$/.test(trimmed);
}

export function normalizeDiscoveryAddress(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function checksumOrRaw(value: string): string {
  try {
    return getAddress(value);
  } catch {
    return value.toLowerCase();
  }
}

export function isNativeAsset(value: string | null | undefined): boolean {
  return Boolean(value && value.toLowerCase() === NATIVE_ETH_ADDRESS.toLowerCase());
}

export function assetId(chainId: number, address: string): string {
  const normalized = normalizeDiscoveryAddress(address) ?? address.toLowerCase();
  return `${chainId}:${normalized}`;
}

export function venueRowId(chainId: number, venueId: string): string {
  return `${chainId}:${venueId}`;
}

export function marketKey(chainId: number, venueId: string, poolId: string): string {
  return `${chainId}:${venueId}:${poolId.toLowerCase()}`;
}

export function parseMarketKey(key: string): { chainId: number; venueId: string; poolId: string } | null {
  const parts = key.split(":");
  if (parts.length < 3) return null;
  const chainId = Number(parts[0]);
  if (!Number.isInteger(chainId) || chainId <= 0) return null;
  const venueId = parts[1];
  const poolId = parts.slice(2).join(":").toLowerCase();
  if (!venueId || !poolId) return null;
  return { chainId, venueId, poolId };
}

/** Chain-scoped raw swap id. Matches DiscoverySwapReceipt identity. */
export function swapId(chainId: number, txHash: string, logIndex: number): string {
  return `${chainId}:${txHash.toLowerCase()}:${logIndex}`;
}

/** Id written before chain-scoped identity. Lookup only. Do not create new rows with it. */
export function legacySwapId(txHash: string, logIndex: number): string {
  return `${txHash.toLowerCase()}:${logIndex}`;
}

export function checkpointId(chainId: number, venueId: string): string {
  return `${chainId}:${venueId}`;
}

export function classificationForVenue(venueId: string): DiscoveryClassification {
  if (venueId === ROBINHOOD_V4_VENUE.venueId) return CLASSIFICATION.UNISWAP_V4;
  if (venueId === PAIRFI_NATIVE_VENUE_ID) return CLASSIFICATION.PAIRFI_NATIVE;
  return CLASSIFICATION.OTHER_SUPPORTED_DEX;
}

export function quoteRank(address: string): number | null {
  const key = address.toLowerCase();
  return key in CANONICAL_QUOTE_RANK ? CANONICAL_QUOTE_RANK[key] : null;
}

/**
 * Prefer canonical quote assets (USDG, then WETH/native ETH).
 * If neither token is a known quote, use Uniswap address sort (currency0 = base).
 * Never treats an unknown token as USD.
 */
export function decideBaseQuote(currency0: Address, currency1: Address): QuoteDecision {
  const c0 = (isNativeAsset(currency0) ? NATIVE_ETH_ADDRESS : getAddress(currency0)) as Address;
  const c1 = (isNativeAsset(currency1) ? NATIVE_ETH_ADDRESS : getAddress(currency1)) as Address;
  const r0 = quoteRank(c0);
  const r1 = quoteRank(c1);
  if (r0 != null && r1 != null) {
    if (r0 < r1) {
      return { base: c1, quote: c0, baseIsCurrency0: false, quoteRank: r0, reason: "canonical_quote" };
    }
    if (r1 < r0) {
      return { base: c0, quote: c1, baseIsCurrency0: true, quoteRank: r1, reason: "canonical_quote" };
    }
  } else if (r0 != null && r1 == null) {
    return { base: c1, quote: c0, baseIsCurrency0: false, quoteRank: r0, reason: "canonical_quote" };
  } else if (r1 != null && r0 == null) {
    return { base: c0, quote: c1, baseIsCurrency0: true, quoteRank: r1, reason: "canonical_quote" };
  }
  return c0.toLowerCase() < c1.toLowerCase()
    ? { base: c0, quote: c1, baseIsCurrency0: true, quoteRank: null, reason: "address_sort" }
    : { base: c1, quote: c0, baseIsCurrency0: false, quoteRank: null, reason: "address_sort" };
}

export function isPoolId(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value);
}

export function isLikelyAddressQuery(value: string): boolean {
  return isAddress(value);
}

export function isLikelyPoolQuery(value: string): boolean {
  return isPoolId(value) || isAddress(value);
}

export function defaultDiscoveryChainId(): number {
  return DISCOVERY_CHAIN_ID;
}

export function v2VenueId(): string {
  return ROBINHOOD_V2_VENUE.venueId;
}

export function asHexPoolId(value: string): Hex {
  return value.toLowerCase() as Hex;
}
