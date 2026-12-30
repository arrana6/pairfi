/**
 * Shared trading network configuration for Robinhood testnet and mainnet.
 * Changing a chain ID alone is never enough: addresses, venues, and artifacts
 * are chain-specific and fail closed on mismatch.
 */
import { getAddress, type Address } from "viem";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { UNISWAP_V2_FACTORY, UNISWAP_V2_ROUTER, WETH_ROBINHOOD } from "@/lib/data/config";
import { UNISWAP_V4_ROBINHOOD_4663 } from "@/lib/chain/uniswap";

export const TESTNET_TRADING_CHAIN_ID = ROBINHOOD_TESTNET_CHAIN_ID;
export const MAINNET_TRADING_CHAIN_ID = ROBINHOOD_CHAIN_ID;

export const SUPPORTED_TRADING_CHAIN_IDS = [TESTNET_TRADING_CHAIN_ID, MAINNET_TRADING_CHAIN_ID] as const;

export type TradingChainId = (typeof SUPPORTED_TRADING_CHAIN_IDS)[number];

export type TradingVenueId = "pairfi-native" | "pairfi-test-v2" | "uniswap-v2" | "uniswap-v3" | "uniswap-v4";

export type ChainAddressBook = {
  chainId: TradingChainId;
  network: "robinhood-testnet" | "robinhood-mainnet";
  pairfiFactory: Address | null;
  pairfiRouter: Address | null;
  pairfiFactoryKind: "PAIRFI_TESTNET" | "UNDEPLOYED";
  v2Factory: Address | null;
  v2Router: Address | null;
  v2Kind: "TEST_MOCK_AMM" | "OFFICIAL_UNISWAP_V2" | "UNAVAILABLE";
  v3Factory: Address | null;
  v3Quoter: Address | null;
  v3Router: Address | null;
  v3Weth: Address | null;
  v3Kind: "DOCUMENTED_TESTNET_V3" | "UNVERIFIED";
  v4: typeof UNISWAP_V4_ROBINHOOD_4663 | null;
  weth: Address | null;
};

/**
 * PairFi testnet addresses from contracts/deployments/46630.json.
 * These are mock AMM contracts and must never be used on 4663.
 */
export const TESTNET_PAIRFI_ADDRESSES = {
  factory: getAddress("0x16E0362187c31a35eed7D46c41c0B66aDC3EBf49"),
  uniswapFactory: getAddress("0xf7D5Dd48a1f45CCEbD72F3F334080F9b90b3A330"),
  uniswapRouter: getAddress("0xa2b0EC0D575c9be3E44f7B28aE689bfee3c5d3C5"),
  weth: getAddress("0x7943e237c7F95DA44E0301572D358911207852Fa"),
} as const;

/**
 * Documented Uniswap V3 venue from the dexomo-swap-testnet / trading-system
 * testnet swap page. Changing chain ID alone never activates this book on 4663.
 */
export const TESTNET_V3_VENUE = {
  factory: getAddress("0x09b6d850382787115969a2699f107f5a974c781b"),
  quoter: getAddress("0x3e3d78f0e8d0b0b227c2261f407b7cda97126b9a"),
  router: getAddress("0xf4edb91d541dd1bde41cebbe72bf2d44492adca4"),
  weth: getAddress("0x0dd1df4fdd55808c9d530c9599bea5107f6b9b4e"),
  pool: getAddress("0x5964D6621389BfB443E16A26908117F58fbcfcA7"),
  token: getAddress("0xEef96f5d57F414b2fD73505fE777Af73137Ec7b1"),
  fee: 500,
  source: "cursor/swap-fork-preview-755c:trading-system/testnet",
} as const;

export const MAINNET_OFFICIAL_V2 = {
  factory: getAddress(UNISWAP_V2_FACTORY),
  router: getAddress(UNISWAP_V2_ROUTER),
  weth: getAddress(WETH_ROBINHOOD),
} as const;

const TESTNET_BOOK: ChainAddressBook = {
  chainId: TESTNET_TRADING_CHAIN_ID,
  network: "robinhood-testnet",
  pairfiFactory: TESTNET_PAIRFI_ADDRESSES.factory,
  pairfiRouter: TESTNET_PAIRFI_ADDRESSES.uniswapRouter,
  pairfiFactoryKind: "PAIRFI_TESTNET",
  v2Factory: TESTNET_PAIRFI_ADDRESSES.uniswapFactory,
  v2Router: TESTNET_PAIRFI_ADDRESSES.uniswapRouter,
  v2Kind: "TEST_MOCK_AMM",
  v3Factory: TESTNET_V3_VENUE.factory,
  v3Quoter: TESTNET_V3_VENUE.quoter,
  v3Router: TESTNET_V3_VENUE.router,
  v3Weth: TESTNET_V3_VENUE.weth,
  v3Kind: "DOCUMENTED_TESTNET_V3",
  v4: null,
  weth: TESTNET_PAIRFI_ADDRESSES.weth,
};

const MAINNET_BOOK: ChainAddressBook = {
  chainId: MAINNET_TRADING_CHAIN_ID,
  network: "robinhood-mainnet",
  pairfiFactory: null,
  pairfiRouter: null,
  pairfiFactoryKind: "UNDEPLOYED",
  v2Factory: MAINNET_OFFICIAL_V2.factory,
  v2Router: MAINNET_OFFICIAL_V2.router,
  v2Kind: "OFFICIAL_UNISWAP_V2",
  v3Factory: null,
  v3Quoter: null,
  v3Router: null,
  v3Weth: null,
  v3Kind: "UNVERIFIED",
  v4: UNISWAP_V4_ROBINHOOD_4663,
  weth: MAINNET_OFFICIAL_V2.weth,
};

export function isSupportedTradingChain(chainId: number): chainId is TradingChainId {
  return chainId === TESTNET_TRADING_CHAIN_ID || chainId === MAINNET_TRADING_CHAIN_ID;
}

export function chainTradingConfig(chainId: number): ChainAddressBook | null {
  if (chainId === TESTNET_TRADING_CHAIN_ID) return TESTNET_BOOK;
  if (chainId === MAINNET_TRADING_CHAIN_ID) return MAINNET_BOOK;
  return null;
}

export function supportedTradingVenues(chainId: number): readonly TradingVenueId[] {
  if (chainId === TESTNET_TRADING_CHAIN_ID) return ["pairfi-native", "pairfi-test-v2", "uniswap-v3"];
  if (chainId === MAINNET_TRADING_CHAIN_ID) return ["uniswap-v2", "uniswap-v4"];
  return [];
}

export function marketIdBelongsToChain(marketId: string, chainId: number): boolean {
  return marketId.startsWith(`${chainId}:`);
}

export function marketIdBelongsToVenue(marketId: string, chainId: number, venueId: string): boolean {
  return marketId.startsWith(`${chainId}:${venueId}:`);
}

export function knownTestnetTradingAddresses(): readonly string[] {
  return [
    TESTNET_PAIRFI_ADDRESSES.factory,
    TESTNET_PAIRFI_ADDRESSES.uniswapFactory,
    TESTNET_PAIRFI_ADDRESSES.uniswapRouter,
    TESTNET_PAIRFI_ADDRESSES.weth,
    TESTNET_V3_VENUE.factory,
    TESTNET_V3_VENUE.quoter,
    TESTNET_V3_VENUE.router,
    TESTNET_V3_VENUE.weth,
    TESTNET_V3_VENUE.pool,
    TESTNET_V3_VENUE.token,
  ].map((value) => value.toLowerCase());
}

export function knownMainnetTradingAddresses(): readonly string[] {
  const addresses = [
    MAINNET_OFFICIAL_V2.factory,
    MAINNET_OFFICIAL_V2.router,
    MAINNET_OFFICIAL_V2.weth,
  ];
  if (UNISWAP_V4_ROBINHOOD_4663) {
    addresses.push(
      UNISWAP_V4_ROBINHOOD_4663.universalRouter,
      UNISWAP_V4_ROBINHOOD_4663.poolManager,
      UNISWAP_V4_ROBINHOOD_4663.quoter,
      UNISWAP_V4_ROBINHOOD_4663.stateView,
      UNISWAP_V4_ROBINHOOD_4663.weth,
    );
  }
  return addresses.map((value) => value.toLowerCase());
}

export function addressListedIn(marketId: string, addresses: readonly string[]): boolean {
  const lower = marketId.toLowerCase();
  return addresses.some((address) => lower.includes(address));
}

export function addressesAreChainIsolated(): boolean {
  return (
    TESTNET_PAIRFI_ADDRESSES.uniswapRouter !== MAINNET_OFFICIAL_V2.router &&
    TESTNET_PAIRFI_ADDRESSES.uniswapFactory !== MAINNET_OFFICIAL_V2.factory &&
    TESTNET_PAIRFI_ADDRESSES.weth !== MAINNET_OFFICIAL_V2.weth &&
    TESTNET_V3_VENUE.router !== MAINNET_OFFICIAL_V2.router &&
    TESTNET_V3_VENUE.weth !== MAINNET_OFFICIAL_V2.weth &&
    TESTNET_V3_VENUE.weth !== TESTNET_PAIRFI_ADDRESSES.weth
  );
}

export function venueWeth(chainId: number, venueId: TradingVenueId): Address | null {
  const config = chainTradingConfig(chainId);
  if (!config) return null;
  if (venueId === "uniswap-v3") return config.v3Weth;
  if (venueId === "uniswap-v4") return config.v4?.weth ?? null;
  return config.weth;
}

export function venueRouter(chainId: number, venueId: TradingVenueId): Address | null {
  const config = chainTradingConfig(chainId);
  if (!config) return null;
  if (venueId === "pairfi-test-v2") return config.v2Router;
  if (venueId === "uniswap-v2") return config.v2Router;
  if (venueId === "uniswap-v3") return config.v3Router;
  if (venueId === "uniswap-v4") return config.v4?.universalRouter ?? null;
  return null;
}

export function otherVenueWeth(chainId: number, venueId: TradingVenueId): Address | null {
  if (chainId !== TESTNET_TRADING_CHAIN_ID) return null;
  if (venueId === "uniswap-v3") return TESTNET_PAIRFI_ADDRESSES.weth;
  if (venueId === "pairfi-native" || venueId === "pairfi-test-v2") return TESTNET_V3_VENUE.weth;
  return null;
}
