import type { Address } from "viem";
import { DISCOVERY_CHAIN_ID, ROBINHOOD_V2_VENUE, ROBINHOOD_V3_FACTORY_DOCUMENTED, ROBINHOOD_V4_VENUE } from "./constants";
import { V2_FACTORY_START, V4_POOL_MANAGER_START } from "./start-blocks";

export type DiscoveryDecoder = "v2" | "v3" | "v4";

export type DiscoveryVenueRegistration = {
  chainId: typeof DISCOVERY_CHAIN_ID;
  venueId: "uniswap-v2" | "uniswap-v3" | "uniswap-v4";
  factory: Address | null;
  startBlock: bigint | null;
  startBlockEvidence: string | null;
  events: readonly string[];
  decoder: DiscoveryDecoder;
  /** Live poller inclusion. A null start block keeps this false. */
  livePoller: boolean;
  marketRoute: string;
};

const V3_REGISTRATION: DiscoveryVenueRegistration = {
  chainId: DISCOVERY_CHAIN_ID,
  venueId: "uniswap-v3",
  factory: ROBINHOOD_V3_FACTORY_DOCUMENTED,
  startBlock: null,
  startBlockEvidence: null,
  events: [
    "PoolCreated(address,address,uint24,int24,address)",
    "Swap(address,address,int256,int256,uint160,uint128,int24)",
    "Mint(address,address,int24,int24,uint128,uint256,uint256)",
    "Burn(address,int24,int24,uint128,uint256,uint256)",
  ],
  decoder: "v3",
  livePoller: false,
  marketRoute: "/api/discovery/markets/4663/uniswap-v3/{pool}",
};

/** Offline writer inclusion. Live polling stays off while startBlock is null. */
export function offlineWriterEnabled(entry: DiscoveryVenueRegistration): boolean {
  return entry.decoder === "v3" && entry.factory != null && entry.startBlock == null && entry.livePoller === false;
}

export function discoveryVenueRegistry(): readonly DiscoveryVenueRegistration[] {
  return [
    {
      chainId: DISCOVERY_CHAIN_ID,
      venueId: "uniswap-v2",
      factory: ROBINHOOD_V2_VENUE.factory,
      startBlock: V2_FACTORY_START.startBlock,
      startBlockEvidence: V2_FACTORY_START.txHash,
      events: [
        "PairCreated(address,address,address,uint256)",
        "Swap(address,uint256,uint256,uint256,uint256,address)",
        "Sync(uint112,uint112)",
        "Mint(address,uint256,uint256)",
        "Burn(address,uint256,uint256,address)",
      ],
      decoder: "v2",
      livePoller: true,
      marketRoute: "/api/discovery/markets/4663/uniswap-v2/{pool}",
    },
    V3_REGISTRATION,
    {
      chainId: DISCOVERY_CHAIN_ID,
      venueId: "uniswap-v4",
      factory: ROBINHOOD_V4_VENUE.factory,
      startBlock: V4_POOL_MANAGER_START.startBlock,
      startBlockEvidence: V4_POOL_MANAGER_START.txHash,
      events: [
        "Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)",
        "Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)",
        "ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)",
      ],
      decoder: "v4",
      livePoller: true,
      marketRoute: "/api/discovery/markets/4663/uniswap-v4/{poolId}",
    },
  ];
}

export function registeredVenue(venueId: string): DiscoveryVenueRegistration | null {
  return discoveryVenueRegistry().find((entry) => entry.venueId === venueId) ?? null;
}

/** V3 fetching is on the poller path. Live polling stays off until an approved start block exists. */
export function livePollerEnabled(entry: DiscoveryVenueRegistration): boolean {
  return entry.livePoller && entry.factory != null && entry.startBlock != null;
}

export type MarketRouteCheck =
  | { ok: true; chainId: number; venueId: DiscoveryVenueRegistration["venueId"]; poolId: string }
  | { ok: false; reason: "wrong-chain" | "unknown-venue" | "malformed-pool" };

export function resolveDiscoveryMarketRoute(input: {
  chainId: number;
  venueId: string;
  poolId: string;
}): MarketRouteCheck {
  if (input.chainId !== DISCOVERY_CHAIN_ID) return { ok: false, reason: "wrong-chain" };
  const venue = registeredVenue(input.venueId);
  if (!venue) return { ok: false, reason: "unknown-venue" };
  const poolId = input.poolId.trim().toLowerCase();
  const address = /^0x[0-9a-f]{40}$/.test(poolId);
  const poolKey = /^0x[0-9a-f]{64}$/.test(poolId);
  if (venue.decoder === "v4" ? !poolKey : !address) return { ok: false, reason: "malformed-pool" };
  return { ok: true, chainId: input.chainId, venueId: venue.venueId, poolId };
}

/** A valid identity with no stored market is missing data, not a failed request. */
export function discoveryMarketStatus(check: MarketRouteCheck, found: boolean): number {
  if (!check.ok) return 400;
  return found ? 200 : 404;
}
