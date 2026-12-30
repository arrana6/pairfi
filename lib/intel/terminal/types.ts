import type { EvidenceQuality } from "@/lib/intel/constants";
import type { EvidenceRecord } from "@/lib/intel/types";
import type { AssetObservation, ObservationCatalog, PoolObservation, WalletSignalRecord } from "@/lib/agents/observations/types";

export const INTELLIGENCE_WINDOWS = { "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "6h": 21_600_000, "24h": 86_400_000 } as const;
export type IntelligenceWindow = keyof typeof INTELLIGENCE_WINDOWS;
export type Availability = "available" | "partial" | "unavailable";
export type Freshness = { asOf: string | null; ageSeconds: number | null; status: "fresh" | "stale" | "unknown" };
/** Decimal strings preserve source precision. Confidence describes evidence, never investment merit. */
export type IntelligenceMetric = {
  value: string | null;
  unit: string;
  availability: Availability;
  confidence: EvidenceQuality;
  freshness: Freshness;
  evidenceIds: string[];
  reason: string | null;
};
export const WINDOW_METRICS = ["priceUsd", "priceQuote", "volumeUsd", "volumeQuote", "buys", "sells", "transactions", "uniqueTraders", "uniqueBuyers", "holders", "walletInflow", "walletOutflow", "priceDeltaPct", "priceQuoteDeltaPct", "liquidityDeltaPct", "holderGrowth", "holderGrowthPct", "volumeVelocity", "volumeQuoteVelocity", "buySellImbalance", "trendPersistence", "volatility"] as const;
export type WindowMetricName = (typeof WINDOW_METRICS)[number];
export type WindowMetrics = Record<WindowMetricName, IntelligenceMetric>;
export type WindowSummary = { start: string; end: string; metrics: WindowMetrics };
export type MetricComparison = { delta: IntelligenceMetric; percent: IntelligenceMetric; ratio: IntelligenceMetric };
export type WhyNowEvidence = {
  kind: "window_comparison" | "price_liquidity_divergence" | "buyer_growth_precedes_price";
  window: IntelligenceWindow;
  operands: Record<string, IntelligenceMetric>;
  evidenceIds: string[];
};
export type WindowIntelligence = {
  current: WindowSummary;
  previous: WindowSummary;
  baseline: { start: string; end: string; windows: number; metrics: WindowMetrics };
  vsPrevious: Record<WindowMetricName, MetricComparison>;
  vsBaseline: Record<WindowMetricName, MetricComparison>;
  volumeAcceleration: IntelligenceMetric;
  transactionAcceleration: IntelligenceMetric;
  uniqueTraderGrowth: IntelligenceMetric;
  anomalyScore: IntelligenceMetric;
};
export type MarketIntelligence = {
  schemaVersion: "1";
  chainId: number;
  asset: { address: string; symbol: string | null; name: string | null };
  market: { key: string; poolId: string; poolAddress: string | null; venue: string; baseToken: string; quoteToken: string; assetSide: "base" | "quote" };
  generatedAt: string;
  current: Record<"priceUsd" | "priceQuote" | "liquidityUsd" | "volume24hUsd" | "volume24hQuote" | "buys" | "sells" | "transactions" | "uniqueTraders" | "marketAgeSeconds" | "holders" | "holderGrowth" | "walletInflow" | "walletOutflow" | "liquidityChange" | "priceChange" | "volumeChange", IntelligenceMetric>;
  windows: Record<IntelligenceWindow, WindowIntelligence>;
  whyNow: WhyNowEvidence[];
  walletSignals: Array<WalletSignalRecord & { evidenceIds: string[] }>;
  provenance: EvidenceRecord[];
  availability: Availability;
  confidence: EvidenceQuality;
  freshness: Freshness;
  limitations: string[];
};
export type AssetIntelligence = {
  schemaVersion: "1"; chainId: number; asset: string; generatedAt: string;
  markets: MarketIntelligence[]; marketsTruncated: boolean; availability: Availability;
  sourceAvailability: ObservationCatalog["availability"];
};

export type HistoryFact = { id: string; timestamp: string; source: string; completeness: "complete" | "partial" };
export type IntelligenceCandle = HistoryFact & {
  intervalMs: number;
  openUsd: string | null;
  closeUsd: string | null;
  volumeUsd: string | null;
  openQuote?: string | null;
  closeQuote?: string | null;
  volumeQuote?: string | null;
  buys: number | null;
  sells: number | null;
  transactions: number | null;
};
export type IntelligenceSnapshot = HistoryFact & { priceUsd: string | null; liquidityUsd: string | null };
export type IntelligenceTrade = HistoryFact & { blockNumber?: string; blockHash?: string; txHash: string; logIndex: number; trader: string | null; side: string };
export type IntelligenceHistory = {
  publicSources?: import("@/lib/intel/report-contract").ReportSource[];
  candles: IntelligenceCandle[];
  snapshots: IntelligenceSnapshot[];
  trades: IntelligenceTrade[];
  /** Explicit indexed coverage, never inferred from an empty page or earliest returned trade. */
  tradeCoverage: { start: string; end: string } | null;
  holderSnapshots?: ObservationCatalog["holderSnapshots"];
  limitations: string[];
};
export type IntelligenceHistoryLoader = (pool: PoolObservation, now: Date, previewHost?: string) => Promise<IntelligenceHistory>;
export type IntelligenceInput = { asset: AssetObservation; pool: PoolObservation; catalog: ObservationCatalog; history: IntelligenceHistory; now: Date };
