import { getAddress, type Address } from "viem";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { UNISWAP_V2_FACTORY, UNISWAP_V2_ROUTER, USDG_ROBINHOOD, WETH_ROBINHOOD } from "@/lib/data/config";
import { UNISWAP_V4_ROBINHOOD_4663 } from "@/lib/chain/uniswap";
import { CHART_INTERVALS } from "@/lib/chart/config";

export const DISCOVERY_CHAIN_ID = ROBINHOOD_CHAIN_ID;
export const DISCOVERY_INTERVALS = CHART_INTERVALS;
export const DISCOVERY_DEFAULT_LIMIT = 50;
export const DISCOVERY_MAX_LIMIT = 100;
export const DISCOVERY_CONFIRMATIONS = 8;
export const DISCOVERY_DEFAULT_LOOKBACK_BLOCKS = 5_000;
export const DISCOVERY_DEFAULT_BATCH_SIZE = 200;
export const DISCOVERY_MAX_BATCH_SIZE = 2_000;
export const DISCOVERY_METADATA_MAX_CHARS = 64;
export const DISCOVERY_MAX_DECIMALS = 36;
export const PRICE_SCALE = 30;

export const NATIVE_ETH_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

/** Official Uniswap V4 + canonical quotes on Robinhood 4663. Independently verified 2026-09-18. */
export const ROBINHOOD_V4_VENUE = {
  chainId: DISCOVERY_CHAIN_ID,
  venueId: "uniswap-v4",
  name: "Uniswap V4",
  protocol: "UNISWAP_V4",
  version: "4",
  classification: "UNISWAP_V4",
  factory: getAddress(UNISWAP_V4_ROBINHOOD_4663.poolManager),
  poolManager: getAddress(UNISWAP_V4_ROBINHOOD_4663.poolManager),
  stateView: getAddress(UNISWAP_V4_ROBINHOOD_4663.stateView),
  quoter: getAddress(UNISWAP_V4_ROBINHOOD_4663.quoter),
  positionManager: getAddress("0x58daec3116aae6D93017bAAea7749052E8a04fA7"),
  permit2: getAddress(UNISWAP_V4_ROBINHOOD_4663.permit2),
  universalRouter: getAddress(UNISWAP_V4_ROBINHOOD_4663.universalRouter),
  weth: getAddress(UNISWAP_V4_ROBINHOOD_4663.weth),
  usdg: getAddress(USDG_ROBINHOOD),
  reservesLens: getAddress("0x0000001b173C3bbF3984D417d8614E3eed34865B"),
  sources: [
    "https://developers.uniswap.org/docs/protocols/v4/deployments",
    "https://github.com/Uniswap/contracts/blob/main/deployments/4663.md",
    "lib/chain/uniswap.ts",
    "contracts/fork/Robinhood4663ForkBase.sol",
  ],
} as const;

/** Official Uniswap V2 factory on Robinhood 4663 (developers.uniswap.org + Uniswap/contracts deployments/4663.md). */
export const ROBINHOOD_V2_VENUE = {
  chainId: DISCOVERY_CHAIN_ID,
  venueId: "uniswap-v2",
  name: "Uniswap V2",
  protocol: "UNISWAP_V2",
  version: "2",
  classification: "OTHER_SUPPORTED_DEX",
  factory: getAddress(UNISWAP_V2_FACTORY),
  router: getAddress(UNISWAP_V2_ROUTER),
  weth: getAddress(WETH_ROBINHOOD),
  usdg: getAddress(USDG_ROBINHOOD),
  sources: [
    "https://github.com/Uniswap/contracts/blob/main/deployments/4663.md",
    "lib/data/config.ts",
  ],
} as const;

/** Official Uniswap V3 factory on Robinhood 4663 (Uniswap/contracts deployments/4663.md). */
export const ROBINHOOD_V3_FACTORY_DOCUMENTED = getAddress("0x1f7d7550B1b028f7571E69A784071F0205FD2EfA");

export const ROBINHOOD_V3_VENUE = {
  chainId: DISCOVERY_CHAIN_ID,
  venueId: "uniswap-v3",
  name: "Uniswap V3",
  protocol: "UNISWAP_V3",
  version: "3",
  classification: "OTHER_SUPPORTED_DEX",
  factory: ROBINHOOD_V3_FACTORY_DOCUMENTED,
  sources: ["https://github.com/Uniswap/contracts/blob/main/deployments/4663.md"],
} as const;

export const PAIRFI_NATIVE_VENUE_ID = "pairfi-native";

export const CANONICAL_QUOTE_RANK: Record<string, number> = {
  [getAddress(USDG_ROBINHOOD).toLowerCase()]: 0,
  [getAddress(WETH_ROBINHOOD).toLowerCase()]: 1,
  [NATIVE_ETH_ADDRESS.toLowerCase()]: 1,
};

export const USDG_ADDRESS = getAddress(USDG_ROBINHOOD);
export const WETH_ADDRESS = getAddress(WETH_ROBINHOOD);

export const METADATA_STATUS = {
  RESOLVED: "RESOLVED",
  PARTIAL: "PARTIAL",
  FAILED: "FAILED",
  UNSAFE: "UNSAFE",
} as const;

export const MARKET_STATUS = {
  ACTIVE: "ACTIVE",
  NO_LIQUIDITY: "NO_LIQUIDITY",
  UNRESOLVED: "UNRESOLVED",
} as const;

export const CLASSIFICATION = {
  PAIRFI_NATIVE: "PAIRFI_NATIVE",
  UNISWAP_V4: "UNISWAP_V4",
  OTHER_SUPPORTED_DEX: "OTHER_SUPPORTED_DEX",
} as const;

export const SWAP_SIDE = {
  BUY: "BUY",
  SELL: "SELL",
  UNKNOWN: "UNKNOWN",
} as const;
