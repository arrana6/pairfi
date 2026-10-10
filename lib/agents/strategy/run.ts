import { randomUUID } from "node:crypto";
import { observationQuery, type ObservationProvider } from "@/lib/agents/strategy/observations";
import type { PairProposalGateway } from "@/lib/agents/strategy/proposals";
import { buildSignals } from "@/lib/agents/strategy/signals";
import { scoreSignals } from "@/lib/agents/strategy/score";
import type { StrategyStore } from "@/lib/agents/strategy/store";
import { rankObservation, toStrategySuggestion } from "@/lib/agents/strategy/suggest";
import {
  assertReadOnlyStrategy,
  SCHEDULE_INTERVAL_MS,
  type AgentDefinition,
  type AgentRun,
  type StrategyAssetType,
} from "@/lib/agents/strategy/types";

export async function executeClaimedRun(input: {
  definition: AgentDefinition;
  run: AgentRun;
  provider: ObservationProvider;
  store: StrategyStore;
  gateway: PairProposalGateway;
  now: Date;
  backoffMs?: (attempt: number) => number;
}): Promise<AgentRun> {
  assertReadOnlyStrategy();
  const backoffMs = input.backoffMs ?? ((attempt: number) => Math.min(5 * 60 * 1000, attempt * 60 * 1000));
  await input.store.appendActivity({
    id: randomUUID(),
    agentId: input.definition.id,
    runId: input.run.id,
    type: "RUN_STARTED",
    summary: `Run started for ${input.definition.name}.`,
    payload: { trigger: input.run.trigger, attempt: input.run.attempt },
    createdAt: input.now.toISOString(),
  });
  try {
    const batch = await input.provider.load(observationQuery(input.definition.compiled, input.now));
    const suggestionIds: string[] = [];
    const proposalIds: string[] = [];
    let signalCount = 0;
    for (const observation of batch.observations) {
      if (!candidate(observation.assetType, observation.universe, observation.ageHours, observation.volumeUsd, input.definition)) continue;
      const signals = buildSignals({
        observation,
        strategy: input.definition.compiled,
        runId: input.run.id,
        agentId: input.definition.id,
        idFor: (type) => `${input.run.id}:${observation.id}:${type}`,
      });
      await input.store.saveSignals(signals);
      signalCount += signals.length;
      for (const signal of signals.filter((item) => item.available)) {
        await input.store.appendActivity({
          id: randomUUID(),
          agentId: input.definition.id,
          runId: input.run.id,
          type: "SIGNAL_FOUND",
          summary: `${signal.type} on ${observation.symbol}.`,
          payload: { type: signal.type, value: signal.value, subjectRef: signal.subjectRef, source: signal.source },
          createdAt: input.now.toISOString(),
        });
      }
      const ranked = rankObservation({
        observation,
        signals,
        score: scoreSignals(signals),
        strategy: input.definition.compiled,
      });
      const suggestion = toStrategySuggestion({
        ranked,
        agentId: input.definition.id,
        runId: input.run.id,
        strategyType: input.definition.strategyType,
        now: input.now,
      });
      if (!suggestion) continue;
      await input.store.saveSuggestion(suggestion);
      suggestionIds.push(suggestion.id);
      await input.store.appendActivity({
        id: randomUUID(),
        agentId: input.definition.id,
        runId: input.run.id,
        type: "SUGGESTION_CREATED",
        summary: `${suggestion.suggestedAction ?? "WATCH"} ${observation.symbol}.`,
        payload: { suggestionId: suggestion.id, action: suggestion.suggestedAction ?? null, score: suggestion.score },
        createdAt: input.now.toISOString(),
      });
      if (suggestion.suggestedAction !== "PROPOSE_PAIR") continue;
      const proposal = await input.gateway.submit({
        suggestion,
        agentId: input.definition.id,
        runId: input.run.id,
        now: input.now,
      });
      await input.store.saveProposal(proposal);
      proposalIds.push(proposal.id);
      await input.store.appendActivity({
        id: randomUUID(),
        agentId: input.definition.id,
        runId: input.run.id,
        type: "PAIR_PROPOSAL_CREATED",
        summary: `Pair proposal opened for ${observation.symbol}.`,
        payload: { proposalId: proposal.id, status: proposal.status, creatorMustSign: true, autoSubmit: false },
        createdAt: input.now.toISOString(),
      });
    }
    const completed: AgentRun = {
      ...input.run,
      status: "COMPLETED",
      endedAt: input.now.toISOString(),
      scannedCount: batch.observations.length,
      signalCount,
      suggestionCount: suggestionIds.length,
      proposalCount: proposalIds.length,
      errorSummary: null,
      suggestionIds,
      proposalIds,
      nextAttemptAt: null,
      coverage: batch.coverage,
    };
    await input.store.saveRun(completed);
    await input.store.appendActivity({
      id: randomUUID(),
      agentId: input.definition.id,
      runId: input.run.id,
      type: "RUN_COMPLETED",
      summary: `Run completed with ${suggestionIds.length} suggestions.`,
      payload: {
        scannedCount: completed.scannedCount,
        signalCount,
        suggestionCount: suggestionIds.length,
        proposalCount: proposalIds.length,
        observationNote: batch.reason,
        observation: batch.coverage ?? null,
      },
      createdAt: input.now.toISOString(),
    });
    if (input.run.trigger === "SCHEDULE") {
      await input.store.updateDefinition(input.definition.id, {
        lastRunAt: input.now.toISOString(),
        nextRunAt: new Date(input.now.getTime() + scheduleMs(input.definition)).toISOString(),
        updatedAt: input.now.toISOString(),
      });
    } else {
      await input.store.updateDefinition(input.definition.id, { lastRunAt: input.now.toISOString(), updatedAt: input.now.toISOString() });
    }
    return completed;
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 500) : "Run failed.";
    const retry = input.run.attempt < input.run.maxAttempts;
    const failed: AgentRun = {
      ...input.run,
      status: retry ? "QUEUED" : "FAILED",
      endedAt: retry ? null : input.now.toISOString(),
      errorSummary: message,
      nextAttemptAt: retry ? new Date(input.now.getTime() + backoffMs(input.run.attempt)).toISOString() : null,
    };
    await input.store.saveRun(failed);
    if (!retry) {
      await input.store.appendActivity({
        id: randomUUID(),
        agentId: input.definition.id,
        runId: input.run.id,
        type: "RUN_FAILED",
        summary: message,
        payload: { attempt: input.run.attempt },
        createdAt: input.now.toISOString(),
      });
      await input.store.updateDefinition(input.definition.id, {
        lastRunAt: input.now.toISOString(),
        nextRunAt: new Date(input.now.getTime() + scheduleMs(input.definition)).toISOString(),
        updatedAt: input.now.toISOString(),
      });
    }
    return failed;
  }
}

function candidate(assetType: StrategyAssetType, universe: string, ageHours: number | null, volumeUsd: number | null, definition: AgentDefinition): boolean {
  const strategy = definition.compiled;
  if (universe !== strategy.universe) return false;
  if (!strategy.assetTypes.includes(assetType)) return false;
  if (strategy.maxAgeHours != null && ageHours != null && ageHours > strategy.maxAgeHours) return false;
  if (strategy.minVolumeUsd != null && volumeUsd != null && volumeUsd < strategy.minVolumeUsd) return false;
  return true;
}

function scheduleMs(definition: AgentDefinition): number {
  return SCHEDULE_INTERVAL_MS[definition.schedule];
}
