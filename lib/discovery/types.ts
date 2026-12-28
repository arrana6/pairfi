import type { Address, Hex } from "viem";
import type { CLASSIFICATION, MARKET_STATUS, METADATA_STATUS, SWAP_SIDE } from "./constants";

export type DiscoveryClassification = (typeof CLASSIFICATION)[keyof typeof CLASSIFICATION];
export type DiscoveryMarketStatus = (typeof MARKET_STATUS)[keyof typeof MARKET_STATUS];
export type DiscoveryMetadataStatus = (typeof METADATA_STATUS)[keyof typeof METADATA_STATUS];
export type DiscoverySwapSide = (typeof SWAP_SIDE)[keyof typeof SWAP_SIDE];

export type DiscoveryAssetRecord = {
  id: string;
  chainId: number;
  address: string;
  normalizedAddress: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: string | null;
  firstSeenBlock: bigint;
  firstSeenAt: Date;
  source: string;
  metadataStatus: DiscoveryMetadataStatus;
  metadataError: string | null;
};

export type DiscoveryVenueRecord = {
  id: string;
  venueId: string;
  name: string;
  protocol: string;
  chainId: number;
  factory: string;
  version: string;
  enabled: boolean;
};

export type DiscoveryMarketRecord = {
  id: string;
  chainId: number;
  marketKey: string;
  venueRowId: string;
  venueId: string;
  poolId: string;
  poolAddress: string | null;
  baseAssetId: string;
  quoteAssetId: string;
  currency0: string;
  currency1: string;
  feeTier: number | null;
  hooks: string | null;
  tickSpacing: number | null;
  createdBlock: bigint;
  createdAt: Date;
  discoveredAt: Date;
  status: DiscoveryMarketStatus;
  classification: DiscoveryClassification;
  sqrtPriceX96: string | null;
  tick: number | null;
  liquidity: string | null;
  priceQuote: string | null;
  priceUsd: string | null;
  liquidityUsd: string | null;
  tradeCount: number;
  buyCount: number;
  sellCount: number;
  lastSwapAt: Date | null;
  lastSwapBlock: bigint | null;
  createdTxHash: string | null;
  createdLogIndex: number | null;
};

export type DiscoverySwapRecord = {
  id: string;
  marketId: string;
  txHash: string;
  logIndex: number;
  blockNumber: bigint;
  timestamp: Date;
  trader: string | null;
  sender: string | null;
  amount0: string;
  amount1: string;
  baseAmount: string;
  quoteAmount: string;
  priceQuote: string;
  priceUsd: string | null;
  side: DiscoverySwapSide;
  sqrtPriceX96: string | null;
  liquidity: string | null;
};

export type LiquiditySnapshotRecord = {
  id?: string;
  marketId: string;
  blockNumber: bigint;
  timestamp: Date;
  liquidity: string | null;
  reserveBase: string | null;
  reserveQuote: string | null;
  token0Amount: string | null;
  token1Amount: string | null;
  liquidityUsd: string | null;
  sqrtPriceX96: string | null;
  source: string;
};

export type DiscoveryCandleRecord = {
  marketId: string;
  interval: string;
  openTime: Date;
  open: string;
  high: string;
  low: string;
  close: string;
  openUsd: string | null;
  highUsd: string | null;
  lowUsd: string | null;
  closeUsd: string | null;
  volumeBase: string;
  volumeQuote: string;
  volumeUsd: string | null;
  txCount: number;
  buyCount: number;
  sellCount: number;
};

export type DiscoveryCheckpoint = {
  id: string;
  chainId: number;
  venueId: string;
  lastBlock: bigint;
  safeBlock: bigint;
  startBlock: bigint;
};

export type TokenMetadataInput = {
  name?: unknown;
  symbol?: unknown;
  decimals?: unknown;
  totalSupply?: unknown;
};

export type ResolvedTokenMetadata = {
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: string | null;
  status: DiscoveryMetadataStatus;
  error: string | null;
};

export type QuoteDecision = {
  base: Address;
  quote: Address;
  baseIsCurrency0: boolean;
  quoteRank: number | null;
  reason: "canonical_quote" | "address_sort";
};

export type V4InitializeEvent = {
  poolId: Hex;
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
  sqrtPriceX96: bigint;
  tick: number;
};

export type V4SwapDecoded = {
  poolId: Hex;
  sender: Address;
  amount0: bigint;
  amount1: bigint;
  sqrtPriceX96: bigint;
  liquidity: bigint;
  tick: number;
  fee: number;
};

export type V4ModifyLiquidityDecoded = {
  poolId: Hex;
  sender: Address;
  tickLower: number;
  tickUpper: number;
  liquidityDelta: bigint;
  salt: Hex;
};

export type V2PairCreatedDecoded = {
  token0: Address;
  token1: Address;
  pair: Address;
};

export type V2SwapDecoded = {
  sender: Address;
  to: Address;
  amount0In: bigint;
  amount1In: bigint;
  amount0Out: bigint;
  amount1Out: bigint;
};

export type V2SyncDecoded = {
  reserve0: bigint;
  reserve1: bigint;
};

export type V2MintDecoded = {
  sender: Address;
  amount0: bigint;
  amount1: bigint;
};

export type V2BurnDecoded = {
  sender: Address;
  to: Address;
  amount0: bigint;
  amount1: bigint;
};

export type V3PoolCreatedDecoded = {
  token0: Address;
  token1: Address;
  fee: number;
  tickSpacing: number;
  pool: Address;
};

export type V3SwapDecoded = {
  sender: Address;
  recipient: Address;
  amount0: bigint;
  amount1: bigint;
  sqrtPriceX96: bigint;
  liquidity: bigint;
  tick: number;
};

export type V3LiquidityDecoded = {
  owner: Address;
  tickLower: number;
  tickUpper: number;
  amount: bigint;
  amount0: bigint;
  amount1: bigint;
};

export type IndexedLogRef = {
  address: Address;
  txHash: Hex;
  logIndex: number;
  blockNumber: bigint;
  data: Hex;
  topics: readonly Hex[];
};

export type DiscoveryLogContext = {
  timestamp: Date;
  txFrom?: Address | null;
};
