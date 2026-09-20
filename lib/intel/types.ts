import type {
  AvailabilityState,
  ChangeWindowId,
  EvidenceQuality,
  IntelSourceType,
  IntelWindowId,
  ProviderStatus,
} from "./constants";

export type IntelClaim = {
  text: string;
  evidenceIds: string[];
};

export type EvidenceRecord = {
  id: string;
  sourceType: IntelSourceType;
  sourceName: string;
  chainId?: number;
  tokenAddress?: string;
  walletAddress?: string;
  marketKey?: string;
  txHash?: string;
  blockNumber?: string;
  timestamp?: string;
  url?: string | null;
  title?: string;
  rawFact: string;
  structuredFact: Record<string, unknown>;
};

export type TokenIdentity = {
  availability: AvailabilityState;
  unavailableReason?: string;
  chainId: number;
  address: string;
  checksumAddress: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: string | null;
  createdBlock: string | null;
  createdAt: string | null;
  createdTxHash: string | null;
  contractVerification: {
    status: "verified" | "unverified" | "not_available";
    evidenceIds: string[];
  };
  pairFiCreator: string | null;
  evidenceIds: string[];
  claims: IntelClaim[];
};

export type MarketIntelRow = {
  marketKey: string;
  chainId: number;
  venueId: string;
  venueName: string;
  classification: string;
  quoteAddress: string;
  quoteSymbol: string | null;
  poolId: string;
  poolAddress: string | null;
  priceQuote: string | null;
  priceUsd: string | null;
  liquidity: string | null;
  liquidityUsd: string | null;
  volumeQuote: string | null;
  volumeUsd: string | null;
  tradeCount: number;
  tradesInWindow: number;
  createdBlock: string;
  createdAt: string;
  ageSeconds: number;
  status: string;
  evidenceIds: string[];
};

export type MarketSummary = {
  availability: AvailabilityState;
  unavailableReason?: string;
  marketCount: number;
  markets: MarketIntelRow[];
  strongestByWindowVolume: string | null;
  strongestByLiquidity: string | null;
  evidenceIds: string[];
  claims: IntelClaim[];
};

export type RecentSwapFact = {
  txHash: string;
  timestamp: string;
  blockNumber: string;
  marketKey: string;
  side: "BUY" | "SELL" | "UNKNOWN";
  trader: string | null;
  traderLabel: string | null;
  baseAmount: string;
  baseAmountHuman: string | null;
  quoteAmount: string;
  quoteAmountHuman: string | null;
  priceQuote: string;
  priceUsd: string | null;
  evidenceIds: string[];
};

export type MarketActivity = {
  availability: AvailabilityState;
  unavailableReason?: string;
  window: IntelWindowId;
  swapCount: number;
  buyCount: number;
  sellCount: number;
  unknownSideCount: number;
  unclassifiedTraderCount: number;
  volumeQuote: string | null;
  volumeUsd: string | null;
  largeSwaps: RecentSwapFact[];
  recentSwaps: RecentSwapFact[];
  evidenceIds: string[];
  claims: IntelClaim[];
};

export type WalletFlow = {
  wallet: string;
  label: string;
  buyBase: string;
  sellBase: string;
  netBase: string;
  buyCount: number;
  sellCount: number;
  firstObservedAt: string | null;
  lastObservedAt: string | null;
  evidenceIds: string[];
};

export type WalletActivity = {
  availability: AvailabilityState;
  unavailableReason?: string;
  window: IntelWindowId;
  note: string;
  largestBuyers: WalletFlow[];
  largestSellers: WalletFlow[];
  netFlows: WalletFlow[];
  newLargePositionWallets: WalletFlow[];
  repeatedBuyers: WalletFlow[];
  repeatedSellers: WalletFlow[];
  largeBuyerCount: number | null;
  largeSellerCount: number | null;
  evidenceIds: string[];
  claims: IntelClaim[];
};

export type HolderRow = {
  wallet: string;
  label: string;
  balance: string;
  balanceHuman: string | null;
  shareOfObservable: string | null;
  shareOfTotalSupply: string | null;
  evidenceIds: string[];
};

export type SupplyActivity = {
  availability: AvailabilityState;
  unavailableReason?: string;
  totalSupply: string | null;
  holderCount: number | null;
  holderConcentration: AvailabilityState;
  topWallets: HolderRow[];
  concentrationObservableTop1: string | null;
  concentrationObservableTop10: string | null;
  concentrationTotalSupplyTop1: string | null;
  largeInbound: WalletFlow[];
  largeOutbound: WalletFlow[];
  historicalConcentration: AvailabilityState;
  evidenceIds: string[];
  claims: IntelClaim[];
};

export type DeveloperActivity = {
  availability: AvailabilityState;
  unavailableReason?: string;
  address: string | null;
  label: string | null;
  relationship: "pairfi_indexed_creator" | "deployer_associated" | null;
  latestActivityAt: string | null;
  observedSells: number;
  observedBuys: number;
  observedSwaps: number;
  tokenMovements: AvailabilityState;
  liquidityInteractions: AvailabilityState;
  evidenceIds: string[];
  claims: IntelClaim[];
};

export type LiquidityEventFact = {
  marketKey: string;
  timestamp: string;
  blockNumber: string;
  direction: "increase" | "decrease" | "unchanged";
  liquidityBefore: string | null;
  liquidityAfter: string | null;
  evidenceIds: string[];
};

export type LiquidityActivity = {
  availability: AvailabilityState;
  unavailableReason?: string;
  window: IntelWindowId;
  currentLiquidity: Array<{ marketKey: string; liquidity: string | null; liquidityUsd: string | null; evidenceIds: string[] }>;
  additions: LiquidityEventFact[];
  removals: LiquidityEventFact[];
  largeChanges: LiquidityEventFact[];
  newPools: Array<{ marketKey: string; createdAt: string; evidenceIds: string[] }>;
  inactiveMarkets: Array<{ marketKey: string; lastSwapAt: string | null; evidenceIds: string[] }>;
  evidenceIds: string[];
  claims: IntelClaim[];
};

export type ChangeMetric = {
  current: string | number;
  previous: string | number;
  delta: string | number | null;
  pct: string | null;
  evidenceIds: string[];
};

export type WindowChangeSet = {
  window: ChangeWindowId;
  comparedTo: "previous_equal_window";
  volumeChange?: ChangeMetric;
  liquidityChange?: ChangeMetric;
  tradeCountChange?: ChangeMetric;
  priceChange?: ChangeMetric;
  newMarkets?: ChangeMetric;
  largeBuyerCount?: ChangeMetric;
  largeSellerCount?: ChangeMetric;
  deployerActivityCount?: ChangeMetric;
  evidenceIds: string[];
};

export type RecentChanges = {
  availability: AvailabilityState;
  unavailableReason?: string;
  windows: WindowChangeSet[];
  claims: IntelClaim[];
};

export type ExternalPresenceEntry = {
  provider: string;
  status: ProviderStatus;
  availability: AvailabilityState;
  reason?: string;
  url?: string | null;
  title?: string | null;
  provenance?: string | null;
  evidenceIds: string[];
};

export type ExternalPresence = {
  blockscout: ExternalPresenceEntry;
  coingecko: ExternalPresenceEntry;
  coinmarketcap: ExternalPresenceEntry;
  x: ExternalPresenceEntry;
  website: ExternalPresenceEntry;
  github: ExternalPresenceEntry;
};

export type DataAvailability = {
  tokenIdentity: AvailabilityState;
  markets: AvailabilityState;
  marketActivity: AvailabilityState;
  walletActivity: AvailabilityState;
  supplyActivity: AvailabilityState;
  holderConcentration: AvailabilityState;
  developerActivity: AvailabilityState;
  liquidityActivity: AvailabilityState;
  recentChanges: AvailabilityState;
  externalPresence: {
    blockscout: AvailabilityState;
    coingecko: AvailabilityState;
    coinmarketcap: AvailabilityState;
    x: AvailabilityState;
    website: AvailabilityState;
    github: AvailabilityState;
  };
};

export type DyorReport = {
  chainId: number;
  tokenAddress: string;
  generatedAt: string;
  window: IntelWindowId;
  tokenIdentity: TokenIdentity;
  marketSummary: MarketSummary;
  marketActivity: MarketActivity;
  walletActivity: WalletActivity;
  supplyActivity: SupplyActivity;
  developerActivity: DeveloperActivity;
  liquidityActivity: LiquidityActivity;
  externalPresence: ExternalPresence;
  recentChanges: RecentChanges;
  evidence: EvidenceRecord[];
  dataAvailability: DataAvailability;
};

export type AskIntent =
  | "buyers"
  | "sellers"
  | "deployer"
  | "supply"
  | "liquidity"
  | "changes"
  | "markets"
  | "external"
  | "evidence"
  | "overview";

export type AskFact = {
  topic: string;
  claim: string;
  evidenceIds: string[];
};

export type AskContext = {
  question: string;
  intent: AskIntent;
  window: IntelWindowId;
  chainId: number;
  tokenAddress: string;
  facts: AskFact[];
  evidence: EvidenceRecord[];
  unknowns: string[];
  sources: Array<{ id: string; sourceType: IntelSourceType; sourceName: string; url?: string | null }>;
};

export type AiObservation = {
  text: string;
  evidenceQuality: EvidenceQuality;
  evidenceIds: string[];
};

/** Structured AI output contract. evidenceQuality is completeness, not investment confidence. */
export type AskAiDraft = {
  summary: string;
  observations: AiObservation[];
  unknowns: string[];
  sources: Array<{ id: string; sourceType: IntelSourceType; sourceName: string; url?: string | null }>;
};

export type PairFiTokenIntel = {
  address: string;
  name: string;
  symbol: string;
  totalSupply: string;
  creator: string;
  createdAt: string;
  txHash: string;
  blockNumber: string;
};

export type PairFiMetadataIntel = {
  website: string | null;
  x: string | null;
  github: string | null;
  description: string | null;
};

export type PairFiHolderIntel = {
  wallet: string;
  balance: string;
};

export type DyorBundle = {
  chainId: number;
  tokenAddress: string;
  now: Date;
  asset: {
    id: string;
    chainId: number;
    address: string;
    normalizedAddress: string;
    name: string | null;
    symbol: string | null;
    decimals: number | null;
    totalSupply: string | null;
    firstSeenBlock: string;
    firstSeenAt: string;
    source: string;
    metadataStatus: string;
  } | null;
  pairFiToken: PairFiTokenIntel | null;
  pairFiMetadata: PairFiMetadataIntel | null;
  pairFiHolders: PairFiHolderIntel[] | null;
  markets: Array<{
    id: string;
    chainId: number;
    marketKey: string;
    venueId: string;
    venueName: string;
    classification: string;
    poolId: string;
    poolAddress: string | null;
    baseAssetId: string;
    quoteAssetId: string;
    quoteAddress: string;
    quoteSymbol: string | null;
    quoteDecimals: number | null;
    createdBlock: string;
    createdAt: string;
    status: string;
    liquidity: string | null;
    priceQuote: string | null;
    priceUsd: string | null;
    liquidityUsd: string | null;
    tradeCount: number;
    lastSwapAt: string | null;
    createdTxHash: string | null;
  }>;
  swaps: Array<{
    id: string;
    marketId: string;
    marketKey: string;
    txHash: string;
    logIndex: number;
    blockNumber: string;
    timestamp: string;
    trader: string | null;
    sender: string | null;
    baseAmount: string;
    quoteAmount: string;
    priceQuote: string;
    priceUsd: string | null;
    side: "BUY" | "SELL" | "UNKNOWN";
  }>;
  candles: Array<{
    marketId: string;
    interval: string;
    openTime: string;
    close: string;
    closeUsd: string | null;
    volumeQuote: string;
    volumeUsd: string | null;
    txCount: number;
  }>;
  liquiditySnapshots: Array<{
    marketId: string;
    marketKey: string;
    blockNumber: string;
    timestamp: string;
    liquidity: string | null;
    reserveQuote: string | null;
    liquidityUsd: string | null;
    source: string;
  }>;
};
