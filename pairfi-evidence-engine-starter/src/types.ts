/** All timestamps are UTC epoch milliseconds. Market data is read-only. */
export type MainnetChainId = 4663;
export type DiscoveryVenue = 'uniswap-v2' | 'uniswap-v4';
export type Coverage = 'complete' | 'partial' | 'unknown';

export interface MarketKey {
  chainId: MainnetChainId;
  venueId: DiscoveryVenue;
  poolId: string;
}

/**
 * Must come from an indexer / RPC observation, not an LLM interpretation.
 * safeHeadBlock is the latest FINALITY-SAFE head chosen by the provider.
 * An absent field is UNKNOWN, never treated as healthy.
 */
export interface IndexerCheckpoint {
  chainId: MainnetChainId;
  venueId: DiscoveryVenue;
  lastIndexedBlock: number;
  checkpointUpdatedAtMs: number;
  safeHeadBlock: number | null;
  safeHeadObservedAtMs: number | null;
}

export type HealthStatus = 'HEALTHY' | 'LAGGING' | 'STALE' | 'UNKNOWN';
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

/**
 * amountQuoteRaw is ABSOLUTE quote-token volume computed by a verified
 * venue-specific decoder. This module does not infer the trader, direction,
 * token prices, or V4 TVL from log events.
 */
export interface IndexedSwap {
  proof: SwapProof;
  timestampMs: number;
  quoteToken: string;
  quoteDecimals: number;
  amountQuoteRaw: string;
}

export interface TimeWindow {
  startMs: number;
  endMs: number; // exclusive
  coverage: Coverage; // indexer explicitly establishes historical completeness
}

export interface ActivitySnapshot {
  market: MarketKey;
  checkpoint: IndexerCheckpoint | null;
  current: TimeWindow;
  previous: TimeWindow;
  swaps: IndexedSwap[];
  /** If true, the upstream indexer detected any history gap touching the windows. */
  hasHistoryGap: boolean;
}

export interface EvidenceRecord {
  id: string;
  category: 'onchain-swap' | 'deterministic-calculation';
  market: MarketKey;
  observedAtMs: number;
  source: {
    chainId: number;
    blockNumber?: number;
    blockHash?: string;
    txHash?: string;
    logIndex?: number;
  };
  description: string;
  data: Record<string, string | number | boolean | null>;
}

export interface Finding {
  id: string;
  status: 'VERIFIED' | 'WITHHELD';
  kind: 'swap-activity' | 'quote-volume-change';
  statement: string;
  evidenceIds: string[];
  calculations: Record<string, string | number | null>;
  limitations: string[];
}

export interface InvestigationReport {
  schemaVersion: 'pairfi.evidence.v0.1';
  market: MarketKey;
  generatedAtMs: number;
  status: 'COMPLETED' | 'BLOCKED';
  health: HealthAssessment;
  evidence: EvidenceRecord[];
  findings: Finding[];
  warnings: string[];
  /** Important: this module has no wallet or signing capabilities. */
  executionAllowed: false;
}

/** Adapter is intentionally read-only: no signer, sendTransaction, or write methods. */
export interface MarketEvidenceSource {
  getActivitySnapshot(market: MarketKey, nowMs: number): Promise<ActivitySnapshot>;
}
