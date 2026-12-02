/**
 * Deterministic ask-v1 fixtures for the DYOR Research Passport (Phase 1).
 * Shapes mirror lib/agents/live/dyor/report.ts output; every fixture must pass
 * validateHostedDyorReport. Timestamps are fixed historical values (late Nov 2026),
 * matching the restored Discovery dataset's character, and are never "now".
 */
import type { HostedDyorReport } from "@/lib/intel/report-contract";

export const TOKEN = "0x" + "a1".repeat(20);
export const QUOTE = "0x" + "b2".repeat(20);
export const V2_POOL = "0x" + "c3".repeat(20);
export const V3_POOL = "0x" + "d4".repeat(20);
export const NATIVE_PAIR = "0x" + "e5".repeat(32);
export const TX1 = "0x" + "11".repeat(32);
export const TX2 = "0x" + "22".repeat(32);
export const METRICS_AS_OF = "2026-11-24T09:15:00.000Z";
export const LAST_SWAP_AT = "2026-11-24T09:12:30.000Z";
export const RETRIEVED_AT = "2026-12-02T14:30:00.000Z";
const WINDOW_END = "2026-12-02T14:29:00.000Z";
const WINDOW_START = "2026-12-01T14:29:00.000Z";

type Metric = HostedDyorReport["metrics"][number]["metric"];
const metric = (value: string | null, unit: string, evidenceIds: string[], opts: Partial<Metric> = {}): Metric => ({
  value, unit, availability: value === null ? "unavailable" : "partial", confidence: value === null ? "unavailable" : "low",
  freshness: { asOf: value === null ? null : METRICS_AS_OF, ageSeconds: value === null ? null : 710_100, status: value === null ? "unknown" : "stale" },
  evidenceIds: value === null ? [] : evidenceIds, reason: value === null ? "Source did not certify this metric." : null, ...opts,
});
const src = (id: string, status: HostedDyorReport["sources"][number]["status"], extra: Partial<HostedDyorReport["sources"][number]> = {}): HostedDyorReport["sources"][number] => ({
  id, status, sourceTimestamp: null, retrievedAt: RETRIEVED_AT, completeness: "unknown", gaps: [], truncated: false, reason: null, watermarks: [], ...extra,
});
const section = (): HostedDyorReport["liquidityActivity"] => ({ availability: "unavailable", unavailableReason: "Not established.", claims: [] });

/** Known historical Discovery 4663 asset with two markets (V2 with liquidity, V3 without). */
export function discoveryHistoricalReport(opts: { external?: boolean; injectText?: string } = {}): HostedDyorReport {
  const k2 = `4663:uniswap-v2:${V2_POOL}`, k3 = `4663:uniswap-v3:${V3_POOL}`;
  const external = opts.external ?? true;
  const evidence: HostedDyorReport["evidence"] = [
    { id: "ev_identity_v2", sourceType: "PAIRFI_INDEX", sourceName: "Discovery API exact identity", chainId: 4663, tokenAddress: TOKEN, marketKey: k2, timestamp: null, retrievedAt: RETRIEVED_AT, txHash: null, blockNumber: null, url: null, rawFact: "Authoritative market identity", structuredFact: { key: k2, venue: "uniswap-v2" }, completeness: "complete", evidenceQuality: "high", adapterVersion: "public-dyor/ask-v1" },
    { id: "ev_identity_v3", sourceType: "PAIRFI_INDEX", sourceName: "Discovery API exact identity", chainId: 4663, tokenAddress: TOKEN, marketKey: k3, timestamp: null, retrievedAt: RETRIEVED_AT, txHash: null, blockNumber: null, url: null, rawFact: "Authoritative market identity", structuredFact: { key: k3, venue: "uniswap-v3" }, completeness: "complete", evidenceQuality: "high", adapterVersion: "public-dyor/ask-v1" },
    { id: "ev_pool_v2", sourceType: "PAIRFI_INDEX", sourceName: "PoolObservation", chainId: 4663, tokenAddress: TOKEN, marketKey: k2, timestamp: METRICS_AS_OF, retrievedAt: RETRIEVED_AT, txHash: null, blockNumber: null, url: null, rawFact: "Pool observation", structuredFact: { metricsCoverage: "incomplete", completeness: "partial" }, completeness: "partial", evidenceQuality: "low", adapterVersion: "terminal-intelligence/1" },
    { id: "ev_pool_v3", sourceType: "PAIRFI_INDEX", sourceName: "PoolObservation", chainId: 4663, tokenAddress: TOKEN, marketKey: k3, timestamp: METRICS_AS_OF, retrievedAt: RETRIEVED_AT, txHash: null, blockNumber: null, url: null, rawFact: "Pool observation", structuredFact: { metricsCoverage: "incomplete", completeness: "partial" }, completeness: "partial", evidenceQuality: "low", adapterVersion: "terminal-intelligence/1" },
    { id: "ev_swap_1", sourceType: "PAIRFI_INDEX", sourceName: "Discovery swaps", chainId: 4663, tokenAddress: TOKEN, marketKey: k2, timestamp: LAST_SWAP_AT, retrievedAt: RETRIEVED_AT, txHash: TX1, blockNumber: "1234567", url: null, rawFact: "Observed swap in a bounded sample", structuredFact: { side: "BUY", trader: "0x" + "f6".repeat(20), txHash: TX1 }, completeness: "partial", evidenceQuality: "low", adapterVersion: "public-dyor/ask-v1" },
    { id: "ev_swap_2", sourceType: "PAIRFI_INDEX", sourceName: "Discovery swaps", chainId: 4663, tokenAddress: TOKEN, marketKey: k2, timestamp: "2026-11-24T08:40:00.000Z", retrievedAt: RETRIEVED_AT, txHash: TX2, blockNumber: "1234500", url: null, rawFact: "Observed swap in a bounded sample", structuredFact: { side: "SELL", trader: "0x" + "f7".repeat(20), txHash: TX2 }, completeness: "partial", evidenceQuality: "low", adapterVersion: "public-dyor/ask-v1" },
  ];
  if (external) evidence.push({ id: "ev_blockscout", sourceType: "BLOCKSCOUT", sourceName: "blockscout", chainId: 4663, tokenAddress: TOKEN, marketKey: null, timestamp: null, retrievedAt: RETRIEVED_AT, txHash: null, blockNumber: null, url: `https://robinhoodchain.blockscout.com/token/${TOKEN}`, rawFact: "blockscout contract-address lookup", structuredFact: { name: "Fixture Token", symbol: "FIX", decimals: "18", totalSupply: "1000000000000000000000000", verified: true, creator: "0x" + "99".repeat(20) }, completeness: "partial", evidenceQuality: "low", adapterVersion: "public-dyor/ask-v1" });
  const claimText = opts.injectText ?? `Asset ${TOKEN} belongs to chain 4663 and is the base asset in ${k2}.`;
  return {
    schemaVersion: "ask-v1", status: "partial", generatedAt: RETRIEVED_AT, chainId: 4663, tokenAddress: TOKEN, external,
    scope: { kind: "asset", asset: { chainId: 4663, address: TOKEN }, venue: null, poolId: null, marketKey: null, baseToken: null, quoteToken: null, assetSide: null,
      contributingMarkets: [
        { chainId: 4663, venue: "uniswap-v2", poolId: V2_POOL, marketKey: k2, baseToken: TOKEN, quoteToken: QUOTE, assetSide: "base" },
        { chainId: 4663, venue: "uniswap-v3", poolId: V3_POOL, marketKey: k3, baseToken: TOKEN, quoteToken: QUOTE, assetSide: "base" },
      ], truncated: false, selectionPolicy: "Asset-level research: at most three related markets, base-side first then liquidity. This sample cannot establish exact-market answers or an exhaustive inventory." },
    requestedWindow: "24h", effectiveWindow: { id: "24h", start: WINDOW_START, end: WINDOW_END, completeness: "unknown", gaps: [] },
    sources: [
      src("native", "not_applicable"),
      src("discovery", "partial", { completeness: "partial", sourceTimestamp: METRICS_AS_OF, reason: "Metrics coverage incomplete." }),
      src("discovery-watermarks", "available", { watermarks: [{ name: "uniswap-v2", blockNumber: "1234600", blockHash: null, timestamp: "2026-11-24T09:20:00.000Z" }], reason: "Discovery checkpoints do not certify individual history windows." }),
      src("native-holder-sample", "unavailable", { reason: "Holder API covers Native base assets only." }),
    ],
    completeness: "partial", gaps: ["discovery: Metrics coverage incomplete."], truncated: false, contradictions: [], limitations: ["Transactions count swap events, not distinct transaction hashes."],
    tokenIdentity: { availability: "available", unavailableReason: null, name: "Fixture Token", symbol: "FIX", claims: [{ text: claimText, topic: "overview", evidenceIds: ["ev_identity_v2"], evidenceQuality: "high", qualityReasons: ["Authoritative exact identity or complete, timestamped operands."], freshnessDependent: false }] },
    marketSummary: { availability: "available", unavailableReason: null, marketCount: 2, claims: [
      { text: `Contributing market ${k2} has base ${TOKEN} and quote ${QUOTE}.`, topic: "markets", evidenceIds: ["ev_identity_v2"], evidenceQuality: "high", qualityReasons: ["Authoritative exact identity or complete, timestamped operands."], freshnessDependent: false },
      { text: `Contributing market ${k3} has base ${TOKEN} and quote ${QUOTE}.`, topic: "markets", evidenceIds: ["ev_identity_v3"], evidenceQuality: "high", qualityReasons: ["Authoritative exact identity or complete, timestamped operands."], freshnessDependent: false },
    ] },
    marketActivity: { availability: "unavailable", unavailableReason: "Complete window trade counts unavailable.", swapCount: null, buyCount: null, sellCount: null, claims: [] },
    liquidityActivity: section(), developerActivity: section(),
    walletActivity: { availability: "partial", unavailableReason: "Only the cited bounded observations are supported.", claims: [
      { text: `Observed buy-side swap for ${TOKEN} in ${k2} at ${LAST_SWAP_AT}, transaction ${TX1}. This bounded sample does not establish full-window activity.`, topic: "buyers", evidenceIds: ["ev_swap_1"], evidenceQuality: "low", qualityReasons: ["Bounded or incomplete source evidence; no completeness inference."], freshnessDependent: false },
    ] },
    supplyActivity: section(), holderIntelligence: section(), recentChanges: section(), externalPresence: section(),
    metrics: [
      { marketKey: k2, name: "current.priceUsd", metric: metric("0.0123", "USD", ["ev_pool_v2"]) },
      { marketKey: k2, name: "current.liquidityUsd", metric: metric("25400.5", "USD", ["ev_pool_v2"]) },
      { marketKey: k2, name: "current.volume24hUsd", metric: metric(null, "USD", []) },
      { marketKey: k2, name: "current.priceChange", metric: metric(null, "percent", []) },
      { marketKey: k2, name: "current.transactions", metric: metric(null, "swap_events", []) },
      { marketKey: k2, name: "current.holders", metric: metric(null, "holders", []) },
      { marketKey: k2, name: "current.holderGrowth", metric: metric(null, "holders", []) },
      { marketKey: k3, name: "current.priceUsd", metric: metric("0.0125", "USD", ["ev_pool_v3"]) },
      { marketKey: k3, name: "current.liquidityUsd", metric: metric(null, "USD", []) },
      { marketKey: k3, name: "current.volume24hUsd", metric: metric(null, "USD", []) },
    ],
    dataAvailability: { tokenIdentity: "available", markets: "available", holderConcentration: "unavailable" },
    evidence,
  };
}

/** Native 46630 exact market with a bounded holder sample. */
export function nativeMarketReport(): HostedDyorReport {
  const key = `46630:pairfi-native:${NATIVE_PAIR}`;
  return {
    schemaVersion: "ask-v1", status: "partial", generatedAt: RETRIEVED_AT, chainId: 46630, tokenAddress: TOKEN, external: false,
    scope: { kind: "market", asset: { chainId: 46630, address: TOKEN }, venue: "pairfi-native", poolId: NATIVE_PAIR, marketKey: key, baseToken: TOKEN, quoteToken: QUOTE, assetSide: "base",
      contributingMarkets: [{ chainId: 46630, venue: "pairfi-native", poolId: NATIVE_PAIR, marketKey: key, baseToken: TOKEN, quoteToken: QUOTE, assetSide: "base" }], truncated: false, selectionPolicy: "Authoritative exact market lookup." },
    requestedWindow: "24h", effectiveWindow: { id: "24h", start: WINDOW_START, end: WINDOW_END, completeness: "unknown", gaps: [] },
    sources: [src("discovery", "not_applicable"), src("native", "partial", { completeness: "partial", sourceTimestamp: LAST_SWAP_AT, reason: "Native metrics have no continuous coverage certificate." }), src("external:blockscout", "disabled")],
    completeness: "partial", gaps: [], truncated: false, contradictions: [], limitations: [],
    tokenIdentity: { availability: "available", unavailableReason: null, name: null, symbol: "NATV", claims: [{ text: `Asset ${TOKEN} belongs to chain 46630 and is the base asset in ${key}.`, topic: "overview", evidenceIds: ["ev_identity"], evidenceQuality: "high", qualityReasons: ["Authoritative exact identity or complete, timestamped operands."], freshnessDependent: false }] },
    marketSummary: { availability: "available", unavailableReason: null, marketCount: 1, claims: [] },
    marketActivity: { availability: "unavailable", unavailableReason: "Complete window trade counts unavailable.", swapCount: null, buyCount: null, sellCount: null, claims: [] },
    liquidityActivity: section(), developerActivity: section(), walletActivity: section(),
    supplyActivity: { availability: "partial", unavailableReason: "Only the cited bounded observations are supported.", claims: [{ text: "Native returned a bounded sample of 2 holder addresses; the full holder count and concentration are unknown.", topic: "supply", evidenceIds: ["ev_holders"], evidenceQuality: "low", qualityReasons: ["Bounded or incomplete source evidence; no completeness inference."], freshnessDependent: false }] },
    holderIntelligence: section(), recentChanges: section(), externalPresence: section(),
    metrics: [
      { marketKey: key, name: "current.priceUsd", metric: metric("4", "USD", ["ev_pool"]) },
      { marketKey: key, name: "current.liquidityUsd", metric: metric("1000", "USD", ["ev_pool"]) },
    ],
    dataAvailability: { holderConcentration: "unavailable" },
    evidence: [
      { id: "ev_identity", sourceType: "PAIRFI_INDEX", sourceName: "Native API exact identity", chainId: 46630, tokenAddress: TOKEN, marketKey: key, timestamp: null, retrievedAt: RETRIEVED_AT, txHash: null, blockNumber: null, url: null, rawFact: "Authoritative market identity", structuredFact: { key }, completeness: "complete", evidenceQuality: "high", adapterVersion: "public-dyor/ask-v1" },
      { id: "ev_pool", sourceType: "PAIRFI_INDEX", sourceName: "PoolObservation", chainId: 46630, tokenAddress: TOKEN, marketKey: key, timestamp: LAST_SWAP_AT, retrievedAt: RETRIEVED_AT, txHash: null, blockNumber: null, url: null, rawFact: "Pool observation", structuredFact: { completeness: "partial" }, completeness: "partial", evidenceQuality: "low", adapterVersion: "terminal-intelligence/1" },
      { id: "ev_holders", sourceType: "PAIRFI_INDEX", sourceName: "Native holder sample", chainId: 46630, tokenAddress: TOKEN, marketKey: key, timestamp: null, retrievedAt: RETRIEVED_AT, txHash: null, blockNumber: null, url: null, rawFact: "Bounded public holder sample", structuredFact: { holders: [{ wallet: "0x" + "01".repeat(20), balance: "10" }, { wallet: "0x" + "02".repeat(20), balance: "5" }], totalSupply: "1000" }, completeness: "partial", evidenceQuality: "low", adapterVersion: "public-dyor/ask-v1" },
    ],
  };
}
