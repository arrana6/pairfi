import type { AnalyticsBoards, MetricCoverage } from "@/lib/analytics/coverage";
import type { GraduationKind, V4Graduation } from "@/lib/graduation";

export type { GraduationKind, V4Graduation };

export type MarketStatus = "CREATED" | "ACTIVE_CURVE" | "GRADUATING" | "GRADUATED" | "PAUSED" | "DEPRECATED";
export type AssetStatus = "PENDING" | "ACTIVE" | "PAUSED" | "DEPRECATED";
export type OracleStatus = "UNKNOWN" | "HEALTHY" | "STALE" | "DEVIATING" | "HALTED";
export type AssetType = "CRYPTO" | "STABLECOIN" | "STOCK_TOKEN" | "ETF" | "COMMODITY" | "RWA" | "FAN_TOKEN" | "OTHER";
export type VerificationLevel = "EXPERIMENTAL" | "COMMUNITY" | "VERIFIED";

export type Market = {
  pairId: string;
  symbol: string;
  base: {
    address: string;
    symbol: string;
    name: string;
    totalSupply: string;
    logoUrl: string | null;
    description: string | null;
    website: string | null;
    x: string | null;
    telegram: string | null;
    discord: string | null;
    github: string | null;
  };
  quote: {
    address: string;
    symbol: string;
    name: string;
    type: AssetType;
    decimals: number;
    priceUsd: string | null;
    oracleStatus: OracleStatus;
    status: AssetStatus;
    verificationLevel: VerificationLevel;
  };
  status: MarketStatus;
  hidden: boolean;
  flagged: boolean;
  flagNote: string | null;
  creator: string;
  createdAt: string;
  graduatedAt: string | null;
  bondingCurve: string;
  /** V2 Uniswap pair address. Null / omitted for V4 (on-chain ammPool stays address(0)). */
  ammPool: string | null;
  /** Derived: V4 sidecar wins, else a non-zero V2 ammPool, else none. */
  graduationKind: GraduationKind;
  /** PairRegistry V4 sidecar. Null for legacy V2 / live catalog pools. */
  v4: V4Graduation | null;
  /** uint256 decimal strings from BondingCurve graduation dust. Null unless a V4 sidecar recorded them. */
  graduationDustBase: string | null;
  graduationDustQuote: string | null;
  curve: {
    totalSupply: string;
    curveSupply: string;
    virtualQuote0: string;
    virtualToken0: string;
    graduationTarget: string;
    realQuoteReserve: string;
    tokensSold: string;
  };
  priceQuote: string | null;
  priceUsd: string | null;
  marketCapUsd: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  volumeTotalUsd: string | null;
  tradeCount: number;
  buyCount: number;
  sellCount: number;
  holderCount: number | null;
  uniqueTraders: number;
  lastTradeAt: string | null;
  graduationProgress: number;
  change24h: number | null;
  quoteChange24h: number | null;
  relative24h: number | null;
  health: number;
  trendingScore: number;
  narratives: string[];
  /** True for the first DEXOMO market created for this base token. */
  isPrimary: boolean;
  /** indexer = DEXOMO Anvil/Postgres; live = Robinhood Chain providers. Never mixed. */
  dataSource?: "indexer" | "live";
  dex?: string | null;
};

export type Asset = {
  address: string;
  chainId: number;
  symbol: string;
  name: string;
  type: AssetType;
  decimals: number;
  oracle: string | null;
  status: AssetStatus;
  verificationLevel: VerificationLevel;
  addedAt: string;
  priceUsd: string | null;
  oracleUpdatedAt: string | null;
  oracleStatus: OracleStatus;
  marketCount: number;
  volumeTotalUsd: string;
  liquidityTotalUsd: string;
};

export type PairWalletPosition = {
  pairId: string;
  wallet: string;
  quoteDecimals: number;
  quoteSymbol: string;
  baseDecimals: number;
  quantityRaw: string;
  costBasisQuoteRaw: string;
  costBasisUsd: string | null;
  realizedPnlQuoteRaw: string;
  realizedPnlUsd: string | null;
  buyCount: number;
  sellCount: number;
  usdComplete: boolean;
  usdSource: "indexed_trade_value" | "unavailable";
  available?: boolean;
};

export type Trade = {
  id: string;
  pairId: string;
  txHash: string;
  logIndex: number;
  blockNumber: string;
  timestamp: string;
  wallet: string;
  side: "BUY" | "SELL";
  /** CURVE = bonding curve. AMM = Uniswap V2 pool only. V4 = DEXOMO PoolManager Swap. */
  venue: "CURVE" | "AMM" | "V4";
  amountIn: string;
  amountOut: string;
  fee: string;
  priceQuote: string;
  priceUsd: string;
  valueUsd: string;
  poolId?: string | null;
  poolFeePips?: number | null;
};

export type Candle = {
  t: string;
  o: string;
  h: string;
  l: string;
  c: string;
  oUsd?: string;
  hUsd?: string;
  lUsd?: string;
  cUsd: string;
  quoteUsd: string;
  v: string;
  mcap: string;
  liq: string;
  n: number;
};

export type RelativePerformance = {
  period: string;
  tokenReturn: number | null;
  quoteReturn: number | null;
  relativeReturn: number | null;
  start: { timestamp: string; priceUsd: string; quoteUsd: string } | null;
  end: { timestamp: string; priceUsd: string; quoteUsd: string } | null;
  insufficientData: boolean;
};

export type HealthScore = {
  score: number;
  components: { key: string; label: string; score: number; weight: number; detail: string }[];
};

export type ProtocolState = {
  creatorFeeBps: number;
  protocolFeeBps: number;
  launchFee: string;
  secondaryPairActivationFeeUsd?: string;
  launchesPaused: boolean;
  tradingPaused: boolean;
  assetRegistryPaused: boolean;
  updatedAt: string;
} | null;

export type AppConfig = {
  chain: { id: number; name: string; testnet: boolean; local: boolean; explorer: string | null };
  addresses: Record<string, string>;
  testAssets: { symbol: string; token: string; feed: string; officialToken?: boolean; oracleKind?: string }[];
  protocol: ProtocolState;
  indexer: { lastBlock: string; updatedAt: string } | null;
  dataMode: "demo" | "live";
  previewLockTrading: boolean;
  /** Server flag PAIRFI_ENABLE_V4_TRADING. Default false. */
  v4TradingEnabled?: boolean;
  liveExplorer: string | null;
  liveChainId: number;
  protocolConfigured?: boolean;
  deploymentError?: string | null;
  /** False when this process has no Native 46630 database. Omitted by older responses. */
  nativeAvailable?: boolean;
  nativeUnavailableReason?: string | null;
};

export type Stats = {
  analytics?: AnalyticsBoards;
  totals: { volume24hUsd: number | null; volumeTotalUsd: number | null; tvlUsd: number | null; markets: number; tokens: number; traders: number | null; quoteAssets: number };
  protocol: ProtocolState;
  trending: Market[];
  newMarkets: Market[];
  topVolume: Market[];
  relativeWinners: Market[];
  popularQuotes: Asset[];
};

export type Portfolio = {
  wallet: string;
  summary: {
    valueUsd: string;
    pnl24hUsd: string;
    pnl24hPct: number | null;
    unrealizedPnlUsd: string;
    realizedPnlUsd: string;
    totalPnlUsd: string;
    positions: number;
  };
  positions: {
    pairId: string;
    symbol: string;
    baseSymbol: string;
    quoteSymbol: string;
    status: MarketStatus;
    graduationKind?: GraduationKind;
    quantity: string;
    priceUsd: string;
    valueUsd: string;
    averageEntryUsd: string | null;
    unrealizedPnlUsd: string | null;
    realizedPnlUsd: string | null;
    change24h: number | null;
    relative24h: number | null;
  }[];
  trades: {
    id: string;
    pairId: string;
    symbol: string;
    side: "BUY" | "SELL";
    venue: "CURVE" | "AMM" | "V4";
    amountIn: string;
    amountOut: string;
    valueUsd: string;
    priceUsd: string;
    txHash: string;
    timestamp: string;
    quoteDecimals: number;
    poolId?: string | null;
    poolFeePips?: number | null;
  }[];
  created: {
    pairId: string;
    symbol: string;
    status: MarketStatus;
    graduationKind?: GraduationKind;
    volumeTotalUsd: string;
    liquidityUsd: string;
    holderCount: number;
    bondingCurve: string;
    quoteAsset: string;
    quoteSymbol: string;
    quoteDecimals: number;
    quotePriceUsd: string | null;
  }[];
};

export type Narrative = {
  metrics?: Record<string, MetricCoverage>;
  slug: string;
  name: string;
  description: string | null;
  marketCount: number;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  index24h: number | null;
  topMarkets: Market[];
};
