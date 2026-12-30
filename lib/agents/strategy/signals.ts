import type { ChainObservation } from "@/lib/agents/strategy/observations";
import type { AssetIntelligence, MarketIntelligence } from "@/lib/intel/terminal/types";
import { clampScore, type AgentSignal, type CompiledStrategy, type SignalType } from "@/lib/agents/strategy/types";
import { discoveryMarketHrefFrom, marketRefFrom } from "@/lib/terminal/market-ref";

export function buildSignals(input: {
  observation: ChainObservation;
  strategy: CompiledStrategy;
  runId: string;
  agentId: string;
  idFor: (type: SignalType) => string;
}): AgentSignal[] {
  return input.strategy.signals.map((type) => {
    const measured = measure(type, input.observation, input.strategy);
    const weight = input.strategy.weights[type] ?? 0;
    return {
      id: input.idFor(type),
      runId: input.runId,
      agentId: input.agentId,
      type,
      value: measured.value,
      normalizedScore: measured.available ? measured.score : 0,
      weight,
      available: measured.available,
      evidence: withCoverage(type, input.observation, measured.evidence),
      observedAt: input.observation.observedAt,
      source: input.observation.source,
      subjectRef: input.observation.subjectRef,
    };
  });
}

function withCoverage(type: SignalType, observation: ChainObservation, evidence: Record<string, unknown>): Record<string, unknown> {
  let market: MarketIntelligence | undefined;
  if (type === "VOLUME_GROWTH") {
    const intelligence = observation.evidence.intelligence as AssetIntelligence | undefined;
    market = Array.isArray(intelligence?.markets) ? intelligence.markets.find(row => row.market.assetSide === "base") : undefined;
    const measuredWindow = observation.window ?? "24h";
    const measurement = market?.windows[measuredWindow]?.vsPrevious.volumeUsd.percent;
    const raw = measurement?.value;
    const numeric = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN;
    const measured = measurement?.availability === "available" && Number.isFinite(numeric);
    if (market && measurement && measured) {
      const ids = new Set(measurement.evidenceIds);
      evidence = { ...evidence, marketKey: market.market.key, window: measuredWindow, measurement, provenance: market.provenance.filter(row => ids.has(row.id)) };
    } else if (market) {
      evidence = { ...evidence, marketKey: market.market.key, coverage: "unavailable", volumeUsd: null };
    }
  }
  const key =
    type === "HOLDER_GROWTH"
      ? "holderCoverage"
      : type === "WALLET_CONVERGENCE" || type === "WHALE_ACCUMULATION" || type === "WHALE_DISTRIBUTION" || type === "WALLET_ACTIVITY_SPIKE"
        ? "walletCoverage"
        : type === "TRANSFER_VELOCITY"
          ? "transferCoverage"
          : null;
  if (observation.evidence.appliedScope && typeof observation.evidence.appliedScope === "object") {
    evidence = { ...evidence, appliedScope: observation.evidence.appliedScope };
  }
  const coverage = key ? observation.evidence[key] : undefined;
  if (typeof coverage === "string") evidence = { ...evidence, coverage };
  const scope = observation.evidence.appliedScope;
  const scopeRecord = scope && typeof scope === "object" && !Array.isArray(scope) ? scope as Record<string, unknown> : null;
  const chainId = observation.chainId ?? (typeof scopeRecord?.chainId === "number" || typeof scopeRecord?.chainId === "string" ? scopeRecord.chainId : market?.chainId);
  const venueId = observation.venueId ?? (typeof scopeRecord?.venueId === "string" ? scopeRecord.venueId : market?.market.venue);
  const poolId = observation.poolId ?? (typeof scopeRecord?.poolId === "string" ? scopeRecord.poolId : market?.market.poolId);
  const storedKey = typeof evidence.marketKey === "string" ? evidence.marketKey : null;
  const hrefFromKey = storedKey ? discoveryMarketHrefFrom(storedKey) : null;
  if (hrefFromKey) evidence = { ...evidence, href: hrefFromKey };
  else if (chainId != null && venueId && poolId) {
    const ref = marketRefFrom({ chainId, venueId, poolId });
    const href = ref ? discoveryMarketHrefFrom(ref) : null;
    if (href && ref) evidence = { ...evidence, ...(storedKey ? {} : { marketKey: ref.marketKey }), href };
  }
  return evidence;
}

function measure(type: SignalType, observation: ChainObservation, strategy: CompiledStrategy): { value: number | null; score: number; available: boolean; evidence: Record<string, unknown> } {
  switch (type) {
    case "VOLUME_GROWTH":
      return growth(observation.volumeGrowthPct, strategy.minVolumeGrowthPct ?? 30, { volumeUsd: observation.volumeUsd });
    case "HOLDER_GROWTH":
      return growth(observation.holderGrowthPct, strategy.minHolderGrowthPct ?? 10, { holderCount: observation.holderCount });
    case "LIQUIDITY_HEALTH":
      return liquidity(observation.liquidityUsd, strategy.minLiquidityUsd);
    case "TRANSFER_VELOCITY":
      return finite(observation.transferVelocity, { transferCount: observation.transferCount }, (value) => clampScore(value));
    case "WHALE_ACCUMULATION":
      return finite(observation.whaleAccumulationWallets, {}, (value) => clampScore((value / 3) * 100));
    case "WHALE_DISTRIBUTION":
      return finite(observation.whaleDistributionWallets, {}, (value) => clampScore((value / 3) * 100));
    case "BUY_SELL_IMBALANCE":
      return imbalance(observation.buyCount, observation.sellCount);
    case "MARKET_AGE":
      return age(observation.ageHours, strategy.maxAgeHours);
    case "PAIR_MISSING_ON_PAIRFI":
      return listed(observation.listedOnPairFi);
    case "WALLET_CONVERGENCE":
      return finite(observation.walletConvergence ?? null, { wallets: observation.evidence.walletConvergence ?? [] }, (value) => clampScore(value / 3 * 100));
    case "WALLET_ACTIVITY_SPIKE":
      return spike(observation.walletActivitySpike);
    default:
      return missing({});
  }
}

function growth(value: number | null, threshold: number, extra: Record<string, unknown>) {
  if (value == null || !Number.isFinite(value)) return missing({ threshold, ...extra });
  const score = threshold === 0 ? clampScore(value) : clampScore((value / threshold) * 50);
  return { value, score, available: true, evidence: { value, threshold, ...extra } };
}

function liquidity(value: number | null, minimum: number | null) {
  if (value == null || !Number.isFinite(value)) return missing({ minLiquidityUsd: minimum });
  const score = minimum == null || minimum <= 0 ? 100 : value >= minimum ? 100 : clampScore((value / minimum) * 100);
  return { value, score, available: true, evidence: { liquidityUsd: value, minLiquidityUsd: minimum } };
}

function finite(value: number | null, extra: Record<string, unknown>, scoreFor: (value: number) => number) {
  if (value == null || !Number.isFinite(value)) return missing(extra);
  return { value, score: scoreFor(value), available: true, evidence: { value, ...extra } };
}

function imbalance(buy: number | null, sell: number | null) {
  if (buy == null || sell == null || !Number.isFinite(buy) || !Number.isFinite(sell)) return missing({ buyCount: buy, sellCount: sell });
  const total = buy + sell;
  const value = total <= 0 ? 0 : ((buy - sell) / total) * 100;
  const score = clampScore(((value + 100) / 200) * 100);
  return { value, score, available: true, evidence: { buyCount: buy, sellCount: sell } };
}

function age(value: number | null, maxAgeHours: number | null) {
  if (value == null || !Number.isFinite(value)) return missing({ maxAgeHours });
  const score = maxAgeHours == null || maxAgeHours <= 0 ? clampScore(100 - value) : clampScore((1 - value / maxAgeHours) * 100);
  return { value, score, available: true, evidence: { ageHours: value, maxAgeHours } };
}

function listed(listedOnPairFi: boolean | null) {
  if (listedOnPairFi == null) return missing({});
  return {
    value: listedOnPairFi ? 0 : 1,
    score: listedOnPairFi ? 0 : 100,
    available: true,
    evidence: { listedOnPairFi },
  };
}

function spike(walletActivitySpike: boolean | null) {
  if (walletActivitySpike == null) return missing({});
  return {
    value: walletActivitySpike ? 1 : 0,
    score: walletActivitySpike ? 100 : 0,
    available: true,
    evidence: { walletActivitySpike },
  };
}

function missing(evidence: Record<string, unknown>) {
  return { value: null, score: 0, available: false, evidence: { missing: true, ...evidence } };
}
