/**
 * Committed 46630 oracle artifacts. These feeds are test mocks for PairFi
 * quote assets. They are not an independent USD source for the identified
 * V3 WETH/tUSDG market, and they never grant eligibility.
 */
import { getAddress } from "viem";
import { TESTNET_PAIRFI_ADDRESSES, TESTNET_V3_VENUE } from "@/lib/trading/chains";

export const TESTNET_ORACLE_ADAPTER = getAddress("0x5Aa099B78ca8944c5D02Ed579063828D4Eb4E4db");
export const TESTNET_ASSET_REGISTRY = getAddress("0x3c2aEE7B8ea56De6a8a321CcCeBe6A36e551cb3e");
export const TESTNET_ORACLE_KIND = "TEST_MOCK_AGGREGATOR" as const;
export const TESTNET_FEED_ORACLE_KIND = "TEST_MOCK" as const;

export const TESTNET_PAIRFI_QUOTE_FEEDS = {
  weth: {
    symbol: "WETH",
    token: TESTNET_PAIRFI_ADDRESSES.weth,
    feed: getAddress("0x529cb12dC235D862D276911846911455c1E1ec73"),
    oracleKind: TESTNET_FEED_ORACLE_KIND,
  },
  usdg: {
    symbol: "USDG",
    token: getAddress("0x7E955252E15c84f5768B83c41a71F9eba181802F"),
    feed: getAddress("0xB23A5CdF198C3539C9233a47788B788df2c2C678"),
    oracleKind: TESTNET_FEED_ORACLE_KIND,
  },
} as const;

export function committedTestnetOraclesAreMocks(): boolean {
  return (
    TESTNET_ORACLE_KIND === "TEST_MOCK_AGGREGATOR" &&
    TESTNET_PAIRFI_QUOTE_FEEDS.weth.oracleKind === "TEST_MOCK" &&
    TESTNET_PAIRFI_QUOTE_FEEDS.usdg.oracleKind === "TEST_MOCK"
  );
}

export function identifiedV3TokensMatchPairFiQuoteAssets(): boolean {
  return (
    TESTNET_V3_VENUE.weth.toLowerCase() === TESTNET_PAIRFI_QUOTE_FEEDS.weth.token.toLowerCase() ||
    TESTNET_V3_VENUE.token.toLowerCase() === TESTNET_PAIRFI_QUOTE_FEEDS.usdg.token.toLowerCase()
  );
}

/** Mock PairFi feeds cannot independently verify USD liquidity. */
export function mockOracleGrantsIndependentUsdLiquidity(): false {
  return false;
}

export function mockOraclePriceToLiquidityUsd(_priceUsd: string | null): null {
  return null;
}
