import { createHash } from "node:crypto";
import { isSelfPair } from "@/lib/agents/asset-identity";
import type { ChainObservation } from "@/lib/agents/strategy/observations";
import { explainOpportunity } from "@/lib/agents/strategy/reasoning";
import { isAgentAddress, unreadPairSymbol, type AgentSuggestion, type SuggestedAction } from "@/lib/agents/live/types";
import { newLaunchFilterEvidenceFromSignals } from "@/lib/agents/new-launch-filter";
import { poolWatcherEvidenceFromSignals } from "@/lib/agents/pool-watcher";
import type { AgentSignal, CompiledStrategy, OpportunityReasoning } from "@/lib/agents/strategy/types";
import { DISCOVERY_CHAIN_ID, marketRefFrom } from "@/lib/terminal/market-ref";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const SUGGESTION_TTL_MS = 24 * 60 * 60 * 1000;

export type RankedObservation = {
  observation: ChainObservation;
  signals: AgentSignal[];
  score: number | null;
  reasoning: OpportunityReasoning;
  action: SuggestedAction | null;
};

export function chooseAction(input: {
  observation: ChainObservation;
  strategy: CompiledStrategy;
  score: number | null;
  signals: AgentSignal[];
}): SuggestedAction | null {
  if (isSelfPair({ baseToken: input.observation.subjectRef, quoteAsset: input.observation.quoteAsset }, input.observation.chainId)) return null;
  if (input.score == null) return null;
  if (observationConfidence(input.signals) < input.strategy.confidenceThreshold) return null;
  const liquidity = input.observation.liquidityUsd;
  const minimumLiquidity = input.strategy.minLiquidityUsd;
  if (liquidity != null && minimumLiquidity != null && liquidity < minimumLiquidity * 0.5) return "AVOID";
  const distribution = input.observation.whaleDistributionWallets;
  const accumulation = input.observation.whaleAccumulationWallets;
  if (distribution != null && distribution >= 2 && (accumulation == null || distribution > accumulation)) return "AVOID";

  const accumulationMissing = input.strategy.requireWalletAccumulation && (accumulation == null || accumulation < 1);
  const volume = input.observation.volumeUsd;
  const belowVolume = input.strategy.minVolumeUsd != null && volume != null && volume < input.strategy.minVolumeUsd;
  if (accumulationMissing || belowVolume) return input.score >= 50 ? "INVESTIGATE" : "WATCH";

  const canPropose =
    input.score >= 70 &&
    input.observation.listedOnPairFi === false &&
    isAgentAddress(input.observation.subjectRef) &&
    isAgentAddress(input.observation.quoteAsset) &&
    (input.observation.subjectKind === "TOKEN" || input.observation.subjectKind === "PAIR" || input.observation.subjectKind === "RELATIONSHIP");
  if (canPropose) return "PROPOSE_PAIR";
  if (input.score >= 75) return "OPPORTUNITY";
  if (input.score >= 50) return "INVESTIGATE";
  return "WATCH";
}

export function observationConfidence(signals: AgentSignal[]): number {
  if (signals.length === 0) return 0;
  return Math.round((signals.filter((signal) => signal.available).length / signals.length) * 100);
}

export function toStrategySuggestion(input: {
  ranked: RankedObservation;
  strategy: CompiledStrategy;
  agentId: string;
  runId: string;
  strategyType: string;
  now: Date;
}): AgentSuggestion | null {
  if (!input.ranked.action || input.ranked.score == null) return null;
  const observation = input.ranked.observation;
  const confidence = observationConfidence(input.ranked.signals);
  const baseToken = isAgentAddress(observation.subjectRef) ? observation.subjectRef.toLowerCase() : ZERO_ADDRESS;
  const quoteAsset = isAgentAddress(observation.quoteAsset) ? observation.quoteAsset.toLowerCase() : ZERO_ADDRESS;
  if (isSelfPair({ baseToken, quoteAsset }, observation.chainId)) return null;
  const creator = isAgentAddress(observation.creator) ? observation.creator.toLowerCase() : ZERO_ADDRESS;
  const stock = observation.assetType === "RWA" || observation.assetType === "STOCK_TOKEN";
  const scope = input.strategy.scope;
  const scopedEvidence = input.strategyType === "MOMENTUM_SCOUT" && scope
    ? poolWatcherEvidenceFromSignals({
        chainId: scope.chainId,
        venueId: scope.venueId,
        poolId: scope.poolId,
        window: scope.window,
        signals: input.ranked.signals,
      })
    : input.strategyType === "NEW_LAUNCH_HUNTER" && scope
      ? newLaunchFilterEvidenceFromSignals({
          chainId: scope.chainId,
          venueId: scope.venueId,
          poolId: scope.poolId,
          window: scope.window,
          signals: input.ranked.signals,
        })
      : null;
  // Stamp Discovery marketKey for handoffs even when the agent is unscoped / not a Pool Watcher.
  const marketKey = scopedEvidence?.marketKey
    ?? discoveryMarketKey(scope?.chainId ?? observation.chainId, scope?.venueId ?? observation.venueId, scope?.poolId ?? observation.poolId);
  return {
    id: createHash("sha256").update(JSON.stringify([input.agentId, input.runId, observation.id])).digest("hex"),
    agentType: input.ranked.action === "PROPOSE_PAIR" ? "PAIR_SCOUT" : "DYOR",
    baseToken,
    baseSymbol: unreadPairSymbol(observation.symbol),
    quoteAsset,
    quoteSymbol: unreadPairSymbol(observation.quoteSymbol),
    category: stock ? "stock_related" : "other",
    score: input.ranked.score,
    confidence,
    confidenceLabel: confidence >= 75 ? "high" : confidence >= 40 ? "medium" : "low",
    rationale: input.ranked.reasoning.reasons,
    signalData: {
      ...(scopedEvidence ?? {}),
      ...(marketKey && !scopedEvidence ? { marketKey } : {}),
      chainId: observation.chainId,
      strategyType: input.strategyType,
      execution: {
        chainId: input.strategy.scope?.chainId ?? observation.chainId,
        venueId: input.strategy.scope?.venueId ?? observation.venueId ?? null,
        poolId: input.strategy.scope?.poolId ?? observation.poolId ?? null,
        asset: input.strategy.scope?.asset ?? observation.subjectRef,
        window: input.strategy.scope?.window ?? observation.window ?? "24h",
        minAgeHours: input.strategy.minAgeHours,
        maxAgeHours: input.strategy.maxAgeHours,
        minLiquidityUsd: input.strategy.minLiquidityUsd,
        minVolumeUsd: input.strategy.minVolumeUsd,
        minVolumeGrowthPct: input.strategy.minVolumeGrowthPct,
        minHolderGrowthPct: input.strategy.minHolderGrowthPct,
        assetCategory: input.strategy.assetCategory,
        requireWalletAccumulation: input.strategy.requireWalletAccumulation,
        pairAvailability: input.strategy.pairAvailability,
        pairFiMarket: input.strategy.pairFiMarket,
        confidenceThreshold: input.strategy.confidenceThreshold,
      },
      subjectKind: observation.subjectKind,
      subjectRef: observation.subjectRef,
      suggestedAction: input.ranked.action,
      reasoning: {
        headline: input.ranked.reasoning.headline,
        reasons: input.ranked.reasoning.reasons,
        missing: input.ranked.reasoning.missing,
      },
      signals: input.ranked.signals.map((signal) => ({
        type: signal.type,
        value: signal.value,
        normalizedScore: signal.normalizedScore,
        weight: signal.weight,
        available: signal.available,
        evidence: signal.evidence,
        observedAt: signal.observedAt,
        source: signal.source,
      })),
    },
    status: "SUGGESTED",
    eligibility: "Not eligible yet",
    eligibilityReason: "Pair creation still requires Pair Builder eligibility, review, and the creator's signature.",
    creator,
    pairId: null,
    createdAt: input.now.toISOString(),
    expiresAt: new Date(input.now.getTime() + SUGGESTION_TTL_MS).toISOString(),
    subjectKind: observation.subjectKind,
    subjectRef: observation.subjectRef,
    suggestedAction: input.ranked.action,
    definitionId: input.agentId,
    runId: input.runId,
  };
}

export function rankObservation(input: {
  observation: ChainObservation;
  signals: AgentSignal[];
  score: number | null;
  strategy: CompiledStrategy;
}): RankedObservation {
  const reasoning = explainOpportunity(input.score, input.signals);
  return {
    observation: input.observation,
    signals: input.signals,
    score: input.score,
    reasoning,
    action: chooseAction({ observation: input.observation, strategy: input.strategy, score: input.score, signals: input.signals }),
  };
}

/** Discovery (4663) market key only — never invents a key from incomplete venue/pool parts. */
function discoveryMarketKey(
  chainId: number | null | undefined,
  venueId: string | null | undefined,
  poolId: string | null | undefined,
): string | null {
  if (chainId == null || venueId == null || poolId == null) return null;
  const ref = marketRefFrom({ chainId, venueId, poolId });
  if (!ref || ref.chainId !== DISCOVERY_CHAIN_ID) return null;
  return ref.marketKey;
}
