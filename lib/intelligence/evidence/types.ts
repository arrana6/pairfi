/** UTC epoch milliseconds. Research records are read-only and are not trading instructions. */

export type MainnetChainId = 4663;
export type DiscoveryVenue = "uniswap-v2" | "uniswap-v4";
export type Coverage = "complete" | "partial" | "unknown";
export type HealthStatus = "HEALTHY" | "LAGGING" | "STALE" | "UNKNOWN";
export type FindingStatus = "VERIFIED" | "WITHHELD" | "REJECTED" | "UNAVAILABLE";
export type FindingClassification = "onchain-fact" | "calculation" | "third-party-observation" | "unavailable" | "rejected";

export interface MarketKey {
  chainId: MainnetChainId;
  venueId: DiscoveryVenue;
  poolId: string;
}

export interface IndexerCheckpoint {
  chainId: MainnetChainId;
  venueId: DiscoveryVenue;
  lastIndexedBlock: number;
  checkpointUpdatedAtMs: number;
  safeHeadBlock: number | null;
  safeHeadObservedAtMs: number | null;
}

export interface HealthAssessment {
  status: HealthStatus;
  evaluatedAtMs: number;
  lagBlocks: number | null;
  checkpointAgeMs: number | null;
  reasons: string[];
}

export interface GatePolicy {
  maxCheckpointAgeMs: number;
  maxHeadSampleAgeMs: number;
  maxWindowEndAgeMs: number;
  maxSafeBlockLag: number;
  maxFutureTimestampSkewMs: number;
  maxRecords: number;
}

export interface SwapProof {
  chainId: MainnetChainId;
  venueId: DiscoveryVenue;
  poolId: string;
  blockNumber: number;
  blockHash: string;
  transactionHash: string;
  logIndex: number;
}

export interface IndexedSwap {
  proof: SwapProof;
  timestampMs: number;
  quoteToken: string;
  quoteDecimals: number;
  amountQuoteRaw: string;
}

export interface TimeWindow {
  startMs: number;
  endMs: number;
  coverage: Coverage;
}

export interface ActivitySnapshot {
  market: MarketKey;
  checkpoint: IndexerCheckpoint | null;
  current: TimeWindow;
  previous: TimeWindow;
  swaps: IndexedSwap[];
  hasHistoryGap: boolean;
}

export type EvidenceCategory =
  | "onchain-swap"
  | "deterministic-calculation"
  | "indexer-checkpoint"
  | "chain-head"
  | "candle"
  | "liquidity-observation"
  | "wallet-observation"
  | "token-metadata"
  | "metric-bucket";

export interface EvidenceRecord {
  id: string;
  category: EvidenceCategory;
  market: MarketKey;
  observedAtMs: number;
  source: {
    chainId: number;
    blockNumber?: number;
    blockHash?: string;
    txHash?: string;
    logIndex?: number;
    name?: string;
  };
  description: string;
  data: Record<string, string | number | boolean | null>;
}

export type FindingKind =
  | "swap-activity"
  | "quote-volume-change"
  | "metric-bucket-volume"
  | "price-window"
  | "liquidity-reserves"
  | "liquidity-units"
  | "wallet-attribution"
  | "token-privilege";

export interface Finding {
  id: string;
  status: FindingStatus;
  classification: FindingClassification;
  kind: FindingKind;
  statement: string;
  evidenceIds: string[];
  calculations: Record<string, string | number | null>;
  limitations: string[];
}

export interface InvestigationReport {
  schemaVersion: "pairfi.evidence.v0.1";
  market: MarketKey;
  generatedAtMs: number;
  status: "COMPLETED" | "BLOCKED";
  health: HealthAssessment;
  evidence: EvidenceRecord[];
  findings: Finding[];
  warnings: string[];
  executionAllowed: false;
}

export interface MarketEvidenceSource {
  getActivitySnapshot(market: MarketKey, nowMs: number): Promise<ActivitySnapshot>;
}

export interface CandleBar {
  interval: "5m" | "1h" | "1d";
  openTimeMs: number;
  open: string;
  high: string;
  low: string;
  close: string;
  txCount: number;
  volumeQuoteRaw?: string | null;
}

export interface ChartObservation {
  market: MarketKey;
  interval: "5m" | "1h" | "1d";
  windowStartMs: number;
  windowEndMs: number;
  coverage: Coverage;
  priceMeaning: "quote-per-base";
  bars: CandleBar[];
}

export interface LiquidityObservation {
  venueId: DiscoveryVenue;
  blockNumber: number;
  blockHash: string;
  timestampMs: number;
  source: "v2-sync" | "v4-liquidity-units" | "v4-liquidity-delta";
  reserveBaseRaw?: string | null;
  reserveQuoteRaw?: string | null;
  baseDecimals?: number | null;
  quoteDecimals?: number | null;
  liquidityUnits?: string | null;
  liquidityDelta?: string | null;
}

export interface WalletFlow {
  txHash: string;
  logIndex: number;
  blockNumber: number;
  blockHash: string;
  trader: string | null;
  sender: string | null;
  attribution: "tx-from" | "event-sender" | "unknown";
  quoteAmountRaw: string;
}

export interface WalletObservation {
  market: MarketKey;
  infrastructure: string[];
  flows: WalletFlow[];
}

export interface TokenRiskObservation {
  market: MarketKey;
  token: string;
  verification: "verified-source" | "bytecode-only" | "unavailable";
  sourceName: string | null;
  ownerRenounced: boolean | null;
  mintable: boolean | null;
  pauseable: boolean | null;
  transferRestricted: boolean | null;
}

export interface MetricBucket {
  openTimeMs: number;
  quoteAmountRaw: string;
}

export interface MetricObservation {
  market: MarketKey;
  bucketMs: number;
  current: TimeWindow;
  previous: TimeWindow;
  buckets: MetricBucket[];
  /** Bucket opens that the indexer proved contain no swaps. Missing rows outside this list are not zero. */
  verifiedEmptyOpenTimes?: number[];
}

export interface SwapProofTarget {
  txHash: string;
  logIndex: number;
  blockNumber: number;
}

export interface StoredSwapProof {
  txHash: string;
  logIndex: number;
  blockNumber: number;
  blockHash: string;
  verifiedBy: "rpc-receipt";
  from: string | null;
}

export interface ProofProgress {
  done: boolean;
  verified: number;
  remaining: number;
  invalidated: number;
  cursor: string | null;
  proofs: StoredSwapProof[];
  invalidatedKeys: string[];
}

export type HistoryGap = "none" | "present" | "unknown";

export interface InvestigationBundle {
  snapshot: ActivitySnapshot;
  chart: ChartObservation | null;
  liquidity: LiquidityObservation[] | null;
  wallets: WalletObservation | null;
  tokenRisk: TokenRiskObservation | null;
  metrics: MetricObservation | null;
  sourceNotes: string[];
  proofProgress: ProofProgress | null;
}

export interface IntelligenceSource {
  getBundle(market: MarketKey, nowMs: number, windowMs: number, proofProgress?: ProofProgress | null): Promise<InvestigationBundle>;
}

export interface Contradiction {
  description: string;
  evidenceIds: string[];
}

export interface MonitoringSuggestion {
  kind: "indexer-not-healthy" | "quote-volume-change-bps";
  thresholdBps: number | null;
  statement: string;
}

export interface IntelligenceReport {
  schemaVersion: "pairfi.intelligence.v1";
  id: string;
  ownerId: string;
  market: MarketKey;
  generatedAtMs: number;
  status: "COMPLETED" | "BLOCKED" | "FAILED";
  executionAllowed: false;
  researchOnly: true;
  window: { current: TimeWindow; previous: TimeWindow };
  stages: Array<{ name: string; status: "ok" | "blocked" | "skipped" | "failed"; detail: string }>;
  health: HealthAssessment;
  summary: string;
  sections: {
    priceAndVolume: Finding[];
    liquidity: Finding[];
    wallets: Finding[];
    tokenRisk: Finding[];
  };
  positiveObservations: string[];
  negativeObservations: string[];
  contradictions: Contradiction[];
  evidence: EvidenceRecord[];
  dataQuality: {
    indexerStatus: HealthStatus;
    checkpointAgeMs: number | null;
    lagBlocks: number | null;
    swapCoverage: Coverage;
    historyGap: boolean;
    notes: string[];
  };
  confidence: "high" | "limited" | "none";
  limitations: string[];
  monitoringSuggestions: MonitoringSuggestion[];
  persistence: "process-memory" | "sql";
  activity: InvestigationReport;
  proofProgress?: ProofProgress | null;
}
