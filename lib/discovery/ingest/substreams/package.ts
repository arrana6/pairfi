/**
 * Shared provider-independent Substreams extraction package.
 *
 * One filtered pass emits canonical headers plus registered V2/V3/V4
 * discovery logs. Graph and Pinax reuse this package. Business decoding
 * stays in the existing writer path. Deployment addresses and start blocks
 * come only from the existing venue registry.
 */
import { parseAbiItem, toEventSelector } from "viem";
import {
  ROBINHOOD_V2_VENUE,
  ROBINHOOD_V3_FACTORY_DOCUMENTED,
  ROBINHOOD_V4_VENUE,
} from "../../constants";
import {
  V2_PAIR_CREATED_TOPIC,
  V2_SWAP_EVENT,
  V2_SYNC_EVENT,
  V3_BURN_EVENT,
  V3_MINT_EVENT,
  V3_POOL_CREATED_EVENT,
  V3_SWAP_EVENT,
  V4_INITIALIZE_EVENT,
  V4_MODIFY_LIQUIDITY_EVENT,
  V4_SWAP_EVENT,
} from "../../events";
import { discoveryVenueRegistry } from "../../venue-registry";
import { DISCOVERY_INGEST_CHAIN_ID, DiscoveryIngestError } from "../types";

export const SHARED_SUBSTREAMS_PACKAGE_ID = "dexomo-discovery-filtered-v1";

export const V2_MINT_EVENT = parseAbiItem("event Mint(address indexed sender, uint256 amount0, uint256 amount1)");
export const V2_BURN_EVENT = parseAbiItem(
  "event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)",
);

export const SHARED_SUBSTREAMS_TOPICS = {
  v2PairCreated: V2_PAIR_CREATED_TOPIC.toLowerCase(),
  v2Swap: toEventSelector(V2_SWAP_EVENT).toLowerCase(),
  v2Sync: toEventSelector(V2_SYNC_EVENT).toLowerCase(),
  v2Mint: toEventSelector(V2_MINT_EVENT).toLowerCase(),
  v2Burn: toEventSelector(V2_BURN_EVENT).toLowerCase(),
  v3PoolCreated: toEventSelector(V3_POOL_CREATED_EVENT).toLowerCase(),
  v3Swap: toEventSelector(V3_SWAP_EVENT).toLowerCase(),
  v3Mint: toEventSelector(V3_MINT_EVENT).toLowerCase(),
  v3Burn: toEventSelector(V3_BURN_EVENT).toLowerCase(),
  v4Initialize: toEventSelector(V4_INITIALIZE_EVENT).toLowerCase(),
  v4Swap: toEventSelector(V4_SWAP_EVENT).toLowerCase(),
  v4ModifyLiquidity: toEventSelector(V4_MODIFY_LIQUIDITY_EVENT).toLowerCase(),
} as const;

const V2_FACTORY = ROBINHOOD_V2_VENUE.factory.toLowerCase();
const V3_FACTORY = ROBINHOOD_V3_FACTORY_DOCUMENTED.toLowerCase();
const V4_POOL_MANAGER = ROBINHOOD_V4_VENUE.poolManager.toLowerCase();

const V2_POOL_TOPICS = new Set<string>([
  SHARED_SUBSTREAMS_TOPICS.v2Swap,
  SHARED_SUBSTREAMS_TOPICS.v2Sync,
  SHARED_SUBSTREAMS_TOPICS.v2Mint,
  SHARED_SUBSTREAMS_TOPICS.v2Burn,
]);
const V3_POOL_TOPICS = new Set<string>([
  SHARED_SUBSTREAMS_TOPICS.v3Swap,
  SHARED_SUBSTREAMS_TOPICS.v3Mint,
  SHARED_SUBSTREAMS_TOPICS.v3Burn,
]);
const V4_MANAGER_TOPICS = new Set<string>([
  SHARED_SUBSTREAMS_TOPICS.v4Initialize,
  SHARED_SUBSTREAMS_TOPICS.v4Swap,
  SHARED_SUBSTREAMS_TOPICS.v4ModifyLiquidity,
]);

export type SharedSubstreamsVenueBinding = {
  venueId: "uniswap-v2" | "uniswap-v3" | "uniswap-v4";
  factory: string;
  startBlock: bigint | null;
  startBlockEvidence: string | null;
  historicalStartProven: boolean;
};

export function sharedSubstreamsVenueBindings(): readonly SharedSubstreamsVenueBinding[] {
  return discoveryVenueRegistry().map((entry) => ({
    venueId: entry.venueId,
    factory: (entry.factory ?? "").toLowerCase(),
    startBlock: entry.startBlock,
    startBlockEvidence: entry.startBlockEvidence,
    historicalStartProven: entry.startBlock != null && entry.startBlockEvidence != null,
  }));
}

/**
 * Historical extraction may start only at a proven venue start.
 * V3 remains unbound until an approved start block exists.
 */
export function provenSharedHistoricalStartBlock(): bigint {
  const proven = sharedSubstreamsVenueBindings()
    .map((entry) => entry.startBlock)
    .filter((start): start is bigint => start != null);
  if (proven.length === 0) {
    throw new DiscoveryIngestError("start-block-unproven", "No proven venue start block is registered.");
  }
  return proven.reduce((min, start) => (start < min ? start : min));
}

export function assertNoInventedStartBlock(venueId: "uniswap-v2" | "uniswap-v3" | "uniswap-v4", proposed: bigint | null): void {
  const registered = sharedSubstreamsVenueBindings().find((entry) => entry.venueId === venueId);
  if (!registered) {
    throw new DiscoveryIngestError("unknown-venue", `Venue ${venueId} is not registered.`);
  }
  if (registered.startBlock == null) {
    if (proposed != null) {
      throw new DiscoveryIngestError(
        "start-block-unproven",
        `${venueId} has no proven start block. Substreams extraction cannot invent one.`,
      );
    }
    return;
  }
  if (proposed !== registered.startBlock) {
    throw new DiscoveryIngestError(
      "start-block-mismatch",
      `${venueId} start block must remain the registered proven value.`,
    );
  }
}

export function isDiscoveryLog(log: { address?: string | null; topics?: readonly string[] | null }): boolean {
  const address = log.address?.trim().toLowerCase() ?? "";
  const topic0 = log.topics?.[0]?.trim().toLowerCase() ?? "";
  if (!address || !topic0) return false;
  if (address === V2_FACTORY && topic0 === SHARED_SUBSTREAMS_TOPICS.v2PairCreated) return true;
  if (address === V3_FACTORY && topic0 === SHARED_SUBSTREAMS_TOPICS.v3PoolCreated) return true;
  if (address === V4_POOL_MANAGER && V4_MANAGER_TOPICS.has(topic0)) return true;
  if (V2_POOL_TOPICS.has(topic0) || V3_POOL_TOPICS.has(topic0)) return true;
  return false;
}

export function sharedPackageManifest() {
  return {
    packageId: SHARED_SUBSTREAMS_PACKAGE_ID,
    chainId: DISCOVERY_INGEST_CHAIN_ID,
    module: "map_discovery_blocks",
    input: "sf.ethereum.type.v2.Block",
    output: "filtered headers plus discovery logs",
    providers: ["graph-substreams", "pinax-substreams"] as const,
    venues: sharedSubstreamsVenueBindings(),
    historicalStartBlock: provenSharedHistoricalStartBlock(),
    v3HistoricalStart: null,
    receipts: "unproven unless covering receipt evidence is present",
    canonicalWrites: false,
  };
}
