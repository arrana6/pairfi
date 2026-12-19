import { getAddress, type Address } from "viem";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { PUBLIC_RH_RPC } from "@/lib/data/config";
import {
  DISCOVERY_CHAIN_ID,
  DISCOVERY_CONFIRMATIONS,
  DISCOVERY_DEFAULT_BATCH_SIZE,
  DISCOVERY_DEFAULT_LOOKBACK_BLOCKS,
  DISCOVERY_MAX_BATCH_SIZE,
  PAIRFI_NATIVE_VENUE_ID,
  ROBINHOOD_V2_VENUE,
  ROBINHOOD_V3_VENUE,
  ROBINHOOD_V4_VENUE,
} from "./constants";
import { checkpointId, venueRowId } from "./identity";
import type { DiscoveryVenueRecord } from "./types";

export type DiscoveryVenueSpec = {
  venueId: string;
  name: string;
  protocol: string;
  version: string;
  classification: string;
  factory: Address;
  enabled: boolean;
  poolCreationEvent: string;
  swapEvent: string;
  liquidityEvent: string;
  quoteBaseMethod: string;
  pricingMethod: string;
  notes: string;
};

export function robinhoodMainnetRpcUrl(): string {
  return (
    process.env.ROBINHOOD_MAINNET_RPC_URL?.trim() ||
    process.env.PAIRFI_LIVE_RPC_URL?.trim() ||
    PUBLIC_RH_RPC
  );
}

/** Optional extra read-only URL. Empty unless an operator later sets ROBINHOOD_MAINNET_RPC_FALLBACK_URL. */
export function robinhoodMainnetRpcFallbackUrl(): string | null {
  const extra = process.env.ROBINHOOD_MAINNET_RPC_FALLBACK_URL?.trim();
  if (!extra) return null;
  const primary = robinhoodMainnetRpcUrl();
  return extra === primary ? null : extra;
}

/**
 * Optional catalog-only RPC. Never mixed into the live indexer transport.
 * Live keeps ROBINHOOD_MAINNET_RPC_URL / ROBINHOOD_MAINNET_RPC_FALLBACK_URL.
 */
export function robinhoodBackfillRpcUrl(): string | null {
  const extra = process.env.ROBINHOOD_MAINNET_BACKFILL_RPC_URL?.trim();
  return extra || null;
}

export function robinhoodMainnetRpcUrls(): string[] {
  const urls = [robinhoodMainnetRpcUrl()];
  const extra = robinhoodMainnetRpcFallbackUrl();
  if (extra) urls.push(extra);
  return urls;
}

function rpcHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** The official public Robinhood endpoint. A configured private provider must not slide onto it. */
export function isPublicRobinhoodRpc(url: string): boolean {
  return rpcHost(url) === rpcHost(PUBLIC_RH_RPC);
}

/**
 * Transport list for Discovery contract-search readers.
 * An explicit URL is used alone. A configured primary never gains the public
 * endpoint as an automatic second transport. The public URL is used only when
 * no provider is configured and DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED is
 * exactly "1". Otherwise an empty list means the reader must not open a socket.
 * Live indexer transport stays on robinhoodMainnetRpcUrl / robinhoodMainnetRpcUrls.
 */
export function approvedDiscoveryTransportUrls(
  env: Record<string, string | undefined> = process.env,
  explicit?: string,
): string[] {
  const direct = explicit?.trim();
  if (direct) return [direct];
  const primary = env.ROBINHOOD_MAINNET_RPC_URL?.trim() || env.PAIRFI_LIVE_RPC_URL?.trim() || "";
  if (!primary) return env.DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED === "1" ? [PUBLIC_RH_RPC] : [];
  const fallback = env.ROBINHOOD_MAINNET_RPC_FALLBACK_URL?.trim() || "";
  if (!fallback || fallback === primary) return [primary];
  const publicFallback = isPublicRobinhoodRpc(fallback) && !isPublicRobinhoodRpc(primary);
  if (publicFallback && env.DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED !== "1") return [primary];
  return [primary, fallback];
}

export function robinhoodMainnetWsUrl(): string | null {
  const ws = process.env.ROBINHOOD_MAINNET_WS_URL?.trim();
  return ws || null;
}

export function discoveryChainId(): number {
  const raw = Number(process.env.ROBINHOOD_CHAIN_ID ?? DISCOVERY_CHAIN_ID);
  return raw === ROBINHOOD_CHAIN_ID ? raw : DISCOVERY_CHAIN_ID;
}

export function discoveryLookbackBlocks(): bigint {
  const raw = Number(process.env.DISCOVERY_LOOKBACK_BLOCKS ?? DISCOVERY_DEFAULT_LOOKBACK_BLOCKS);
  if (!Number.isFinite(raw) || raw <= 0) return BigInt(DISCOVERY_DEFAULT_LOOKBACK_BLOCKS);
  return BigInt(Math.min(Math.floor(raw), 50_000));
}

export function discoveryStartBlock(): bigint | null {
  const raw = process.env.DISCOVERY_START_BLOCK?.trim();
  if (!raw) return null;
  try {
    return BigInt(raw);
  } catch {
    return null;
  }
}

export function discoveryEndBlock(): bigint | null {
  const raw = process.env.DISCOVERY_END_BLOCK?.trim();
  if (!raw) return null;
  try {
    return BigInt(raw);
  } catch {
    return null;
  }
}

export function discoveryBatchSize(): bigint {
  const raw = Number(process.env.DISCOVERY_BATCH_SIZE ?? DISCOVERY_DEFAULT_BATCH_SIZE);
  if (!Number.isFinite(raw) || raw <= 0) return BigInt(DISCOVERY_DEFAULT_BATCH_SIZE);
  return BigInt(Math.min(Math.floor(raw), DISCOVERY_MAX_BATCH_SIZE));
}

export function discoveryPollMs(): number {
  const raw = Number(process.env.DISCOVERY_POLL_MS ?? 4_000);
  return Number.isFinite(raw) && raw >= 500 ? Math.floor(raw) : 4_000;
}

export function discoveryConfirmations(): bigint {
  const raw = Number(process.env.DISCOVERY_CONFIRMATIONS ?? DISCOVERY_CONFIRMATIONS);
  if (!Number.isFinite(raw) || raw < 1) return BigInt(DISCOVERY_CONFIRMATIONS);
  return BigInt(Math.min(Math.floor(raw), 64));
}

export function venueSpecs(chainId = discoveryChainId()): DiscoveryVenueSpec[] {
  if (chainId !== ROBINHOOD_CHAIN_ID) return [];
  return [
    {
      venueId: ROBINHOOD_V4_VENUE.venueId,
      name: ROBINHOOD_V4_VENUE.name,
      protocol: ROBINHOOD_V4_VENUE.protocol,
      version: ROBINHOOD_V4_VENUE.version,
      classification: ROBINHOOD_V4_VENUE.classification,
      factory: ROBINHOOD_V4_VENUE.factory,
      enabled: true,
      poolCreationEvent: "Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)",
      swapEvent: "Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)",
      liquidityEvent: "ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)",
      quoteBaseMethod: "Initialize currency0/currency1 + canonical USDG/WETH rank",
      pricingMethod: "post-swap sqrtPriceX96, fallback swap amount ratio. USD only via USDG or WETH/USDG",
      notes: "Singleton PoolManager. Pool identity is PoolId, not a pair contract.",
    },
    {
      venueId: ROBINHOOD_V2_VENUE.venueId,
      name: ROBINHOOD_V2_VENUE.name,
      protocol: ROBINHOOD_V2_VENUE.protocol,
      version: ROBINHOOD_V2_VENUE.version,
      classification: ROBINHOOD_V2_VENUE.classification,
      factory: ROBINHOOD_V2_VENUE.factory,
      enabled: true,
      poolCreationEvent: "PairCreated(address,address,address,uint256)",
      swapEvent: "Swap(address,uint256,uint256,uint256,uint256,address)",
      liquidityEvent: "Sync(uint112,uint112)",
      quoteBaseMethod: "token0/token1 + canonical USDG/WETH rank",
      pricingMethod: "swap amount ratio and Sync reserves. USD only via USDG or WETH/USDG",
      notes: "Live tail follows recent PairCreated + swaps. Historical PairCreated is ingested by pnpm discovery:backfill from the proven factory deploy block.",
    },
    {
      venueId: ROBINHOOD_V3_VENUE.venueId,
      name: ROBINHOOD_V3_VENUE.name,
      protocol: ROBINHOOD_V3_VENUE.protocol,
      version: ROBINHOOD_V3_VENUE.version,
      classification: ROBINHOOD_V3_VENUE.classification,
      factory: ROBINHOOD_V3_VENUE.factory,
      enabled: true,
      poolCreationEvent: "PoolCreated(address,address,uint24,int24,address)",
      swapEvent: "Swap(address,address,int256,int256,uint160,uint128,int24)",
      liquidityEvent: "Swap liquidity (in-range). Mint, Burn, and Collect are not indexed.",
      quoteBaseMethod: "token0/token1 + canonical USDG/WETH rank",
      pricingMethod: "post-swap sqrtPriceX96, fallback swap amount ratio. USD only via USDG or WETH/USDG. No reserve price.",
      notes: "Local PoolCreated and Swap adapter. Live polling stays off until a proven factory start block exists. In-range Swap.liquidity is not a V2 reserve.",
    },
    {
      venueId: PAIRFI_NATIVE_VENUE_ID,
      name: "DEXOMO",
      protocol: "PAIRFI_NATIVE",
      version: "1",
      classification: "PAIRFI_NATIVE",
      factory: "0x0000000000000000000000000000000000000000" as Address,
      enabled: false,
      poolCreationEvent: "PairCreated (PairFiFactory) — not present on 4663",
      swapEvent: "BondingCurve Trade + optional V4 Swap after graduation",
      liquidityEvent: "curve reserves / V4 sidecar",
      quoteBaseMethod: "DEXOMO quote asset registry",
      pricingMethod: "existing DEXOMO indexer (separate process)",
      notes: "DEXOMO is not deployed on 4663. Do not invent a factory. 46630 stays on the existing indexer.",
    },
  ];
}

/** Venues with a known deployment that this process still does not index. V3 is registered separately and is not in this list. */
export function documentedButDisabledVenues(): Array<{
  venueId: string;
  name: string;
  factory: Address;
  status: string;
  poolCreationEvent: string;
  reason: string;
  source: string;
}> {
  return [];
}

/** Identity of the local V3 adapter. The live poller does not include this venue. */
export const V3_DISCOVERY_REGISTRATION = {
  venueId: ROBINHOOD_V3_VENUE.venueId,
  chainId: ROBINHOOD_V3_VENUE.chainId,
  factory: ROBINHOOD_V3_VENUE.factory,
  checkpointId: checkpointId(ROBINHOOD_V3_VENUE.chainId, ROBINHOOD_V3_VENUE.venueId),
  enabledInPoller: false,
  reason: "No proven factory start block. Live polling stays on uniswap-v4 and uniswap-v2.",
} as const;

export function seedVenueRecords(chainId = discoveryChainId()): DiscoveryVenueRecord[] {
  return venueSpecs(chainId)
    .filter((v) => v.enabled)
    .map((v) => ({
      id: venueRowId(chainId, v.venueId),
      venueId: v.venueId,
      name: v.name,
      protocol: v.protocol,
      chainId,
      factory: getAddress(v.factory),
      version: v.version,
      enabled: v.enabled,
    }));
}
