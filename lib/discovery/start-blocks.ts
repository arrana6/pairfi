import { ROBINHOOD_V2_VENUE, ROBINHOOD_V4_VENUE } from "./constants";

/**
 * Proven 4663 venue deployment blocks.
 *
 * Do not guess these. Evidence is the official Uniswap 4663 deployment list
 * plus the Blockscout transaction that created each contract.
 */
export const V4_POOL_MANAGER_START = {
  venueId: "uniswap-v4",
  address: ROBINHOOD_V4_VENUE.poolManager,
  startBlock: 9070n,
  txHash: "0x4fb28d4935866f462582c6c931c6f2705e55f5be5eb178c7d8d9329a95c44c41",
  timestamp: "2026-05-22T18:04:55.000Z",
  create2Deployer: "0x4e59b44847b379578588920cA78FbF26c0B4956C",
  sources: [
    "https://github.com/Uniswap/contracts/blob/main/deployments/4663.md#pool-manager",
    "https://robinhoodchain.blockscout.com/tx/0x4fb28d4935866f462582c6c931c6f2705e55f5be5eb178c7d8d9329a95c44c41",
  ],
} as const;

export const V2_FACTORY_START = {
  venueId: "uniswap-v2",
  address: ROBINHOOD_V2_VENUE.factory,
  startBlock: 8928n,
  txHash: "0x2fc08b6c72d5f2120cec9f3be8ed0b45c210d51adbc87f33b2135886681edaf7",
  timestamp: "2026-05-22T17:58:25.000Z",
  createdContract: ROBINHOOD_V2_VENUE.factory,
  sources: [
    "https://github.com/Uniswap/contracts/blob/main/deployments/4663.md#uniswap-v2-factory",
    "https://robinhoodchain.blockscout.com/tx/0x2fc08b6c72d5f2120cec9f3be8ed0b45c210d51adbc87f33b2135886681edaf7",
  ],
} as const;

/** Live indexer keeps venueIds `uniswap-v4` / `uniswap-v2`. History uses these so checkpoints never collide. */
export const HISTORY_CHECKPOINT_VENUE: Record<"uniswap-v4" | "uniswap-v2", string> = {
  "uniswap-v4": "uniswap-v4-history",
  "uniswap-v2": "uniswap-v2-history",
};

export function provenVenueStartBlock(venueId: "uniswap-v4" | "uniswap-v2"): bigint {
  return venueId === "uniswap-v4" ? V4_POOL_MANAGER_START.startBlock : V2_FACTORY_START.startBlock;
}

export function historyCheckpointVenueId(venueId: "uniswap-v4" | "uniswap-v2"): string {
  return HISTORY_CHECKPOINT_VENUE[venueId];
}

export function historyResumeFrom(
  checkpoint: { lastBlock: bigint; safeBlock?: bigint } | undefined,
  start: bigint,
): bigint {
  if (!checkpoint) return start;
  const resume = checkpoint.lastBlock + 1n;
  return resume < start ? start : resume;
}
