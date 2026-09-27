/**
 * Deterministic PairFi preview/demo fixtures.
 *
 * PREVIEW DEMO ONLY — NOT ON-CHAIN DEPLOYMENTS.
 * These rows are not blockchain history and must never be presented as live
 * Robinhood 4663 PairFi deployment data.
 *
 * Addresses use the 0xF1EED0… namespace so they are valid EVM strings and
 * cannot collide with 46630 PairFi, PFTL, or official 4663 Uniswap infrastructure.
 */
import { encodePacked, getAddress, isAddress, keccak256, toBytes, type Address, type Hex } from "viem";
import { classifyGraduationKind, sortedCurrencies } from "@/lib/graduation";
import { marketStatusLabel, tradingVenue } from "@/lib/product/graduation";
import { derivePoolId, reconstructPoolKey, type V4PoolKey } from "@/lib/trading/v4/pool-key";

export const PREVIEW_DEMO_NOTICE = "PREVIEW DEMO ONLY — NOT ON-CHAIN DEPLOYMENTS";
export const PREVIEW_DEMO_ADDRESS_POLICY =
  "DEMO / NON-PRODUCTION — valid EVM address strings for UI formatting only. Not public PairFi deployments.";

/** Fixture metadata only. Not a claim that preview markets are deployed on this chain. */
export const PREVIEW_SEED_CHAIN_ID = 31337;

export const PREVIEW_SEED_CREATED_AT = "2026-09-13T00:00:00.000Z";

const DEMO = {
  quote: "0xf1eed00000000000000000000000000000000e18",
  pvc: "0xf1eed00000000000000000000000000000000c01",
  pv2: "0xf1eed00000000000000000000000000000000c02",
  pv4: "0xf1eed00000000000000000000000000000000c03",
  curvePvc: "0xf1eed00000000000000000000000000000000b01",
  curvePv2: "0xf1eed00000000000000000000000000000000b02",
  curvePv4: "0xf1eed00000000000000000000000000000000b03",
  v2Pool: "0xf1eed00000000000000000000000000000000a02",
  hook: "0xf1eed00000000000000000000000000000000f04",
  locker: "0xf1eed00000000000000000000000000000000c04",
  creator: "0xf1eed00000000000000000000000000000000d00",
} as const;

function demoAddress(value: string): Address {
  if (!isAddress(value)) {
    throw new Error(`Invalid preview demo address: ${value}`);
  }
  return getAddress(value);
}

function demoLower(value: string): string {
  return demoAddress(value).toLowerCase();
}

function fixtureTxHash(label: string): Hex {
  return keccak256(toBytes(`pairfi-preview-seed:tx:${label}`));
}

/** Same semantics as PairRegistry.computePairId: keccak256(abi.encodePacked(base, quote)). */
export function computePreviewPairId(baseToken: string, quoteAsset: string): Hex {
  return keccak256(encodePacked(["address", "address"], [demoAddress(baseToken), demoAddress(quoteAsset)]));
}

export const PREVIEW_QUOTE = {
  address: demoLower(DEMO.quote),
  symbol: "WETH",
  name: "Wrapped Ether (Preview Demo)",
  decimals: 18,
  type: "CRYPTO" as const,
  status: "ACTIVE" as const,
  verificationLevel: "EXPERIMENTAL" as const,
  oracleStatus: "UNKNOWN" as const,
} as const;

export const PREVIEW_CREATOR = demoLower(DEMO.creator);
export const PREVIEW_HOOK = demoLower(DEMO.hook);
export const PREVIEW_LOCKER = demoLower(DEMO.locker);
export const PREVIEW_V2_POOL = demoLower(DEMO.v2Pool);

export const PREVIEW_V4_FEE = 3000;
export const PREVIEW_V4_TICK_SPACING = 60;
export const PREVIEW_V4_POSITION_ID = "1";

const v4Token = demoLower(DEMO.pv4);
const v4Quote = PREVIEW_QUOTE.address;
const v4Sorted = sortedCurrencies(v4Token, v4Quote);

export const PREVIEW_V4_POOL_KEY: V4PoolKey = {
  currency0: getAddress(v4Sorted.currency0),
  currency1: getAddress(v4Sorted.currency1),
  fee: PREVIEW_V4_FEE,
  tickSpacing: PREVIEW_V4_TICK_SPACING,
  hooks: demoAddress(DEMO.hook),
};

export const PREVIEW_V4_POOL_ID = derivePoolId(PREVIEW_V4_POOL_KEY).toLowerCase() as Hex;

export const PREVIEW_CURVE_PARAMS = {
  totalSupply: "1000000000000000000000000000",
  curveSupply: "800000000000000000000000000",
  virtualQuote0: "1000000000000000000",
  virtualToken0: "800000000000000000000000000",
  graduationTarget: "10000000000000000000",
  realQuoteReserve: "0",
  tokensSold: "0",
} as const;

export const PREVIEW_NEUTRAL_METRICS = {
  priceQuote: "0",
  priceUsd: "0",
  marketCapUsd: "0",
  liquidityUsd: "0",
  volume24hUsd: "0",
  volumeTotalUsd: "0",
  tradeCount: 0,
  buyCount: 0,
  sellCount: 0,
  holderCount: 0,
  uniqueTraders: 0,
} as const;

export type PreviewSeedMarketKey = "curve" | "v2" | "v4";

export type PreviewSeedMarket = {
  key: PreviewSeedMarketKey;
  name: string;
  symbol: string;
  token: string;
  bondingCurve: string;
  pairId: string;
  status: "ACTIVE_CURVE" | "GRADUATED";
  ammPool: string | null;
  graduatedAt: string | null;
  metadataId: string;
  tokenTxHash: string;
  pairTxHash: string;
  sidecarTxHash: string | null;
  v4: {
    poolId: string;
    positionId: string;
    hook: string;
    locker: string;
    fee: number;
    tickSpacing: number;
    currency0: string;
    currency1: string;
  } | null;
};

function market(input: {
  key: PreviewSeedMarketKey;
  name: string;
  symbol: string;
  token: string;
  bondingCurve: string;
  status: "ACTIVE_CURVE" | "GRADUATED";
  ammPool: string | null;
  graduatedAt: string | null;
  v4: PreviewSeedMarket["v4"];
}): PreviewSeedMarket {
  const token = demoLower(input.token);
  const quote = PREVIEW_QUOTE.address;
  return {
    key: input.key,
    name: input.name,
    symbol: input.symbol,
    token,
    bondingCurve: demoLower(input.bondingCurve),
    pairId: computePreviewPairId(token, quote).toLowerCase(),
    status: input.status,
    ammPool: input.ammPool ? demoLower(input.ammPool) : null,
    graduatedAt: input.graduatedAt,
    metadataId: `preview-meta-${input.symbol.toLowerCase()}`,
    tokenTxHash: fixtureTxHash(`token:${input.symbol.toLowerCase()}`),
    pairTxHash: fixtureTxHash(`pair:${input.symbol.toLowerCase()}`),
    sidecarTxHash: input.v4 ? fixtureTxHash(`v4:${input.symbol.toLowerCase()}`) : null,
    v4: input.v4,
  };
}

export const PREVIEW_MARKETS: Record<PreviewSeedMarketKey, PreviewSeedMarket> = {
  curve: market({
    key: "curve",
    name: "PairFi Preview Curve",
    symbol: "PVC",
    token: DEMO.pvc,
    bondingCurve: DEMO.curvePvc,
    status: "ACTIVE_CURVE",
    ammPool: null,
    graduatedAt: null,
    v4: null,
  }),
  v2: market({
    key: "v2",
    name: "PairFi Preview V2",
    symbol: "PV2",
    token: DEMO.pv2,
    bondingCurve: DEMO.curvePv2,
    status: "GRADUATED",
    ammPool: DEMO.v2Pool,
    graduatedAt: PREVIEW_SEED_CREATED_AT,
    v4: null,
  }),
  v4: market({
    key: "v4",
    name: "PairFi Preview V4",
    symbol: "PV4",
    token: DEMO.pv4,
    bondingCurve: DEMO.curvePv4,
    status: "GRADUATED",
    ammPool: null,
    graduatedAt: PREVIEW_SEED_CREATED_AT,
    v4: {
      poolId: PREVIEW_V4_POOL_ID,
      positionId: PREVIEW_V4_POSITION_ID,
      hook: PREVIEW_HOOK,
      locker: PREVIEW_LOCKER,
      fee: PREVIEW_V4_FEE,
      tickSpacing: PREVIEW_V4_TICK_SPACING,
      currency0: v4Sorted.currency0,
      currency1: v4Sorted.currency1,
    },
  }),
};

export const PREVIEW_MARKET_LIST: PreviewSeedMarket[] = [
  PREVIEW_MARKETS.curve,
  PREVIEW_MARKETS.v2,
  PREVIEW_MARKETS.v4,
];

export function previewSeedAddresses(): string[] {
  return [
    PREVIEW_QUOTE.address,
    PREVIEW_CREATOR,
    PREVIEW_HOOK,
    PREVIEW_LOCKER,
    PREVIEW_V2_POOL,
    ...PREVIEW_MARKET_LIST.flatMap((m) => [m.token, m.bondingCurve]),
  ].map((value) => value.toLowerCase());
}

export function previewSeedUpsertKeys() {
  return {
    assets: [PREVIEW_QUOTE.address],
    tokens: PREVIEW_MARKET_LIST.map((m) => m.token),
    metadata: PREVIEW_MARKET_LIST.map((m) => m.metadataId),
    pairs: PREVIEW_MARKET_LIST.map((m) => m.pairId),
    sidecars: [PREVIEW_MARKETS.v4.pairId],
    trades: [] as string[],
    holders: [] as string[],
    positions: [] as string[],
    snapshots: [] as string[],
  };
}

export function previewMarketClassification(market: PreviewSeedMarket) {
  const graduationKind = classifyGraduationKind({ ammPool: market.ammPool, v4: market.v4 });
  return {
    status: market.status,
    graduationKind,
    venue: tradingVenue({ status: market.status, graduationKind, ammPool: market.ammPool, v4: market.v4 }),
    label: marketStatusLabel(market.status, graduationKind),
    ammPool: market.ammPool,
  };
}

export function previewV4RoutingInput() {
  const market = PREVIEW_MARKETS.v4;
  return {
    baseToken: market.token,
    quoteToken: PREVIEW_QUOTE.address,
    baseDecimals: 18,
    quoteDecimals: PREVIEW_QUOTE.decimals,
    v4: market.v4,
  };
}

export function previewV4RoutingResult() {
  return reconstructPoolKey(previewV4RoutingInput());
}

export function previewSearchNeedles(): string[] {
  return PREVIEW_MARKET_LIST.flatMap((m) => [m.symbol, m.name, m.pairId]);
}

export function demoTokenDescription(name: string): string {
  return `${PREVIEW_DEMO_NOTICE}. ${name} is preview fixture data for UI inspection, not a publicly deployed PairFi market.`;
}
