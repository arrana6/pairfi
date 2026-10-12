import { assertDistinctPairAssets } from "@/lib/agents/asset-identity";
import { checkActiveLimit, lockAgentOwner, RUN_NOW_INTERVAL_MS, AgentLimitError } from "@/lib/agents/runtime/limits";
import { persistSuggestionNotification } from "@/lib/agents/runtime/notifications";
import { Prisma, type AgentActivityKind } from "@/lib/generated/prisma/client";
import { agentsDatabase, withAgentsTransaction, type AgentsDatabase } from "@/lib/agents/db";
import { scheduleIdFromDb } from "@/lib/agents/definitions/schedule";
import { parseStrategyConfig } from "@/lib/agents/definitions/strategy";
import { templateIdFromDb } from "@/lib/agents/definitions/templates";
import type { AgentDefinitionRecord } from "@/lib/agents/definitions/types";
import {
  definitionWrite,
  STRATEGY_ENGINE_OWNER_ID,
  strategyDefinitionFromRecord,
} from "@/lib/agents/strategy/from-definition";
import type { StrategyStore } from "@/lib/agents/strategy/store";
import type { AgentSuggestion } from "@/lib/agents/live/types";
import {
  SCHEDULE_INTERVAL_MS,
  type ActivityType,
  type AgentActivityEvent,
  type AgentDefinition,
  type AgentRun,
  type AgentSignal,
  type RunStatus,
  type StrategyPairProposal,
} from "@/lib/agents/strategy/types";

type DefinitionRow = {
  id: string;
  ownerId: string;
  ownerWallet: string | null;
  name: string;
  template: string;
  instructions: string;
  strategyConfig: unknown;
  schedulePreset: string;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
};

type RunRow = {
  id: string;
  agentId: string;
  status: string;
  trigger: string;
  idempotencyKey: string;
  attempt: number;
  maxAttempts: number;
  scheduledFor: Date | null;
  nextAttemptAt: Date | null;
  startedAt: Date | null;
  endedAt: Date | null;
  scannedCount: number;
  signalCount: number;
  suggestionCount: number;
  proposalCount: number;
  missedIntervals: number;
  errorSummary: string | null;
  suggestionIds: unknown;
  proposalIds: unknown;
  createdAt: Date;
};

const ACTIVITY_TO_KIND: Record<ActivityType, string> = {
  AGENT_CREATED: "AGENT_CREATED",
  RUN_STARTED: "RUN_STARTED",
  RUN_COMPLETED: "RUN_COMPLETED",
  RUN_FAILED: "RUN_FAILED",
  SIGNAL_FOUND: "SIGNAL_FOUND",
  SUGGESTION_CREATED: "SUGGESTION_CREATED",
  PAIR_PROPOSAL_CREATED: "PROPOSAL_CREATED",
  AGENT_PAUSED: "AGENT_PAUSED",
  AGENT_RESUMED: "AGENT_RESUMED",
};

/** Durable product tables. Discovery and protocol models are not used. */
export class PrismaStrategyStore implements StrategyStore {
  constructor(private readonly db: () => AgentsDatabase = agentsDatabase) {}

  async saveDefinition(definition: AgentDefinition): Promise<void> {
    const data = definitionWrite(definition, STRATEGY_ENGINE_OWNER_ID);
    await this.db().agentDefinition.create({
      data: { ...data, strategyConfig: data.strategyConfig as Prisma.InputJsonValue },
    });
  }

  async updateDefinition(id: string, patch: Partial<AgentDefinition>): Promise<AgentDefinition> {
    return withAgentsTransaction(async (db) => {
      let current = await db.agentDefinition.findUnique({ where: { id } });
      if (!current) throw new Error("Agent not found.");
      await lockAgentOwner(db, current.ownerId);
      current = await db.agentDefinition.findUnique({ where: { id } });
      if (!current) throw new Error("Agent not found.");
      if (patch.status === "ACTIVE") await checkActiveLimit(db, current.ownerId, id);
      const strategy = toStrategy(current);
      if (!strategy) throw new Error("Invalid agent configuration.");
      const data = definitionWrite({ ...strategy, ...patch }, current.ownerId);
      // Patch only requested fields: a completion must never overwrite a concurrent pause/edit.
      const row = await db.agentDefinition.update({ where: { id }, data: {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.instructions !== undefined ? { instructions: data.instructions } : {}),
        ...(patch.compiled !== undefined ? { strategyConfig: data.strategyConfig as Prisma.InputJsonValue } : {}),
        ...(patch.strategyType !== undefined ? { template: data.template } : {}),
        ...(patch.schedule !== undefined ? { schedulePreset: data.schedulePreset } : {}),
        ...(patch.status !== undefined ? { enabled: patch.status === "ACTIVE" } : {}),
        ...(patch.lastRunAt !== undefined ? { lastRunAt: date(patch.lastRunAt) } : {}),
        ...(patch.nextRunAt !== undefined ? { nextRunAt: patch.status === "PAUSED" || (patch.status !== "ACTIVE" && !current.enabled) ? null : date(patch.nextRunAt) } : {}),
      } });
      const stored = toStrategy(row);
      if (!stored) throw new Error("Invalid agent configuration.");
      return stored;
    });
  }

  async getDefinition(id: string): Promise<AgentDefinition | null> {
    const row = await this.db().agentDefinition.findUnique({ where: { id } });
    return row ? toStrategy(row) : null;
  }

  async listDefinitions(): Promise<AgentDefinition[]> {
    const rows = await this.db().agentDefinition.findMany({ where: { ownerId: { startsWith: "usr_" } }, orderBy: { createdAt: "asc" } });
    return rows.flatMap((row) => {
      const definition = toStrategy(row);
      return definition ? [definition] : [];
    });
  }

  async tryStartRun(draft: AgentRun, now: Date): Promise<AgentRun | null> {
    return withAgentsTransaction(async (db) => {
      const owner = await db.agentDefinition.findUnique({ where: { id: draft.agentId } });
      if (!owner) return null;
      await lockAgentOwner(db, owner.ownerId, now);
      const definition = await db.agentDefinition.update({ where: { id: draft.agentId }, data: { updatedAt: now } });
      if (!definition.enabled) return null;
      if (draft.trigger === "SCHEDULE" && draft.scheduledFor && definition.nextRunAt?.toISOString() !== draft.scheduledFor) return null;
      if (draft.trigger === "MANUAL") {
        const limit = await db.agentOwnerRuntime.findUnique({ where: { ownerId: owner.ownerId } });
        if (limit?.lastManualRunAt && now.getTime() - limit.lastManualRunAt.getTime() < RUN_NOW_INTERVAL_MS) {
          throw new AgentLimitError("Run Now is limited to once per minute per user.");
        }
      }
      const running = await db.agentRun.findFirst({ where: { agentId: draft.agentId, status: "RUNNING" } });
      if (running) return null;
      const queued = await db.agentRun.findFirst({ where: { agentId: draft.agentId, status: "QUEUED" } });
      if (queued) {
        const due = !queued.nextAttemptAt || queued.nextAttemptAt.getTime() <= now.getTime();
        if (!due) return null;
        const row = await db.agentRun.update({
          where: { id: queued.id },
          data: {
            status: "RUNNING",
            attempt: queued.attempt + 1,
            startedAt: now,
            nextAttemptAt: null,
            trigger: draft.trigger === "MANUAL" ? "MANUAL" : queued.trigger,
          },
        });
        if (draft.trigger === "MANUAL") await db.agentOwnerRuntime.update({ where: { ownerId: owner.ownerId }, data: { lastManualRunAt: now } });
        return toRun(row);
      }
      const duplicate = await db.agentRun.findFirst({ where: { agentId: draft.agentId, idempotencyKey: draft.idempotencyKey } });
      if (duplicate) return null;
      const row = await db.agentRun.create({
        data: runData({ ...draft, status: "RUNNING", attempt: 1, startedAt: now.toISOString() }),
      });
      if (draft.trigger === "MANUAL") await db.agentOwnerRuntime.update({ where: { ownerId: owner.ownerId }, data: { lastManualRunAt: now } });
      return toRun(row);
    });
  }

  private async fenced<T>(run: AgentRun | undefined, fn: (db: AgentsDatabase) => Promise<T>): Promise<T> {
    return withAgentsTransaction(async (db) => {
      if (run) {
        await db.agentDefinition.update({ where: { id: run.agentId }, data: { updatedAt: new Date() } });
        const current = await db.agentRun.findUnique({ where: { id: run.id } });
        if (!current || current.status !== "RUNNING" || current.attempt !== run.attempt) throw new Error("Run lease lost.");
      }
      return fn(db);
    });
  }

  async finishRun(run: AgentRun, now: Date, nextRunAt: string): Promise<void> {
    await this.fenced(run, async (db) => {
      await db.agentRun.update({ where: { id: run.id }, data: runPatch(run) });
      await db.agentDefinition.update({ where: { id: run.agentId }, data: { lastRunAt: now } });
      const definition = toStrategy(await db.agentDefinition.findUniqueOrThrow({ where: { id: run.agentId } }));
      await db.agentDefinition.updateMany({ where: { id: run.agentId, enabled: true }, data: { nextRunAt: definition ? new Date(now.getTime() + SCHEDULE_INTERVAL_MS[definition.schedule]) : new Date(nextRunAt) } });
      await db.agentActivity.upsert({ where: { id: `${run.id}:finished` }, update: {}, create: activityData({
        id: `${run.id}:finished`, agentId: run.agentId, runId: run.id,
        type: run.status === "COMPLETED" ? "RUN_COMPLETED" : "RUN_FAILED",
        summary: run.errorSummary ?? `Run completed with ${run.suggestionCount} suggestions.`,
        payload: { scannedCount: run.scannedCount, suggestionCount: run.suggestionCount, observation: run.coverage ?? null },
        createdAt: now.toISOString(),
      }) });
    });
  }

  async saveRun(run: AgentRun): Promise<void> {
    await this.db().agentRun.update({ where: { id: run.id }, data: runPatch(run) });
  }

  async listRuns(agentId?: string): Promise<AgentRun[]> {
    const rows = await this.db().agentRun.findMany({ where: agentId ? { agentId } : undefined, orderBy: { createdAt: "asc" } });
    return rows.flatMap((row) => {
      const run = toRun(row);
      return run ? [run] : [];
    });
  }

  async saveSignals(signals: AgentSignal[], run?: AgentRun): Promise<void> {
    if (signals.length === 0) return;
    await this.fenced(run, (db) => db.agentSignal.createMany({ data: signals.map(signalData), skipDuplicates: true }));
  }

  async listSignals(runId: string): Promise<AgentSignal[]> {
    const rows = await this.db().agentSignal.findMany({ where: { runId }, orderBy: { type: "asc" } });
    return rows.map(toSignal);
  }

  async saveSuggestion(suggestion: AgentSuggestion, run?: AgentRun): Promise<void> {
    assertDistinctPairAssets(suggestion);
    await this.fenced(run, async (db) => {
      const inserted = await db.agentSuggestion.createMany({ skipDuplicates: true, data: {
        ...suggestionData(suggestion), id: suggestion.id, status: suggestion.status, createdAt: new Date(suggestion.createdAt),
      } });
      if (inserted.count) await persistSuggestionNotification(db, suggestion);
    });
  }

  async listSuggestions(agentId?: string): Promise<AgentSuggestion[]> {
    const rows = await this.db().agentSuggestion.findMany({ where: agentId ? { definitionId: agentId } : undefined });
    return rows.map((row) => ({
      id: row.id,
      agentType: row.agentType,
      baseToken: row.baseToken,
      baseSymbol: row.baseSymbol,
      quoteAsset: row.quoteAsset,
      quoteSymbol: row.quoteSymbol,
      category: row.category === "stock_related" ? "stock_related" : "other",
      score: row.score,
      confidence: row.confidence,
      confidenceLabel: row.confidenceLabel === "high" || row.confidenceLabel === "medium" ? row.confidenceLabel : "low",
      rationale: Array.isArray(row.rationale) ? row.rationale.filter((item): item is string => typeof item === "string") : [],
      signalData: record(row.signalData),
      status: row.status,
      eligibility: row.eligibility === "Eligible now" ? "Eligible now" : "Not eligible yet",
      eligibilityReason: row.eligibilityReason,
      creator: row.creator,
      pairId: row.pairId,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      subjectKind: row.subjectKind,
      subjectRef: row.subjectRef,
      suggestedAction: row.suggestedAction,
      definitionId: row.definitionId,
      runId: row.runId,
    }));
  }

  async saveProposal(proposal: StrategyPairProposal, attempt?: AgentRun): Promise<void> {
    await this.fenced(attempt, async (db) => {
      const run = await db.agentRun.findUnique({ where: { id: proposal.runId } });
      const ids = stringList(run?.proposalIds);
      if (ids.includes(proposal.id)) return;
      await db.agentRun.update({ where: { id: proposal.runId }, data: { proposalIds: [...ids, proposal.id] } });
    });
  }

  async listProposals(agentId?: string): Promise<StrategyPairProposal[]> {
    const runs = await this.listRuns(agentId);
    return runs.flatMap((run) =>
      run.proposalIds.map((id) => ({
        id,
        suggestionId: run.suggestionIds[0] ?? "",
        agentId: run.agentId,
        runId: run.id,
        status: "RECORDED",
        approvalPolicy: "HUMAN_REVIEW" as const,
        executedTxHash: null,
        creatorMustSign: true as const,
        autoSubmit: false as const,
        agentWallet: null,
        createdAt: run.createdAt,
      })),
    );
  }

  async appendActivity(event: AgentActivityEvent, run?: AgentRun): Promise<void> {
    await this.fenced(run, (db) => db.agentActivity.upsert({ where: { id: event.id }, update: {}, create: activityData(event) }));
  }

  async listActivity(agentId?: string): Promise<AgentActivityEvent[]> {
    const rows = await this.db().agentActivity.findMany({
      where: agentId ? { agentId } : undefined,
      orderBy: { createdAt: "asc" },
    });
    return rows.map(toActivity);
  }
}

function toStrategy(row: DefinitionRow): AgentDefinition | null {
  const template = templateIdFromDb(row.template);
  const schedulePreset = scheduleIdFromDb(row.schedulePreset);
  const strategy = parseStrategyConfig(row.strategyConfig);
  if (!template || !schedulePreset || !strategy.ok) return null;
  const record: AgentDefinitionRecord = {
    id: row.id,
    ownerId: row.ownerId,
    ownerWallet: row.ownerWallet,
    name: row.name,
    template,
    instructions: row.instructions,
    strategyConfig: strategy.value,
    schedulePreset,
    enabled: row.enabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lastRunAt: iso(row.lastRunAt),
    nextRunAt: iso(row.nextRunAt),
  };
  try {
    return strategyDefinitionFromRecord(record);
  } catch {
    return null;
  }
}

function runData(run: AgentRun) {
  const startedAt = run.startedAt ?? run.createdAt;
  return {
    id: run.id,
    agentId: run.agentId,
    status: run.status,
    trigger: run.trigger,
    idempotencyKey: run.idempotencyKey,
    attempt: run.attempt,
    maxAttempts: run.maxAttempts,
    scheduledFor: date(run.scheduledFor),
    nextAttemptAt: date(run.nextAttemptAt),
    startedAt: new Date(startedAt),
    endedAt: date(run.endedAt),
    completedAt: date(run.endedAt),
    scannedAssets: run.coverage?.assets ?? run.scannedCount,
    scannedPools: run.coverage?.pools ?? 0,
    scannedWallets: run.coverage?.wallets ?? 0,
    scannedCount: run.scannedCount,
    signalsGenerated: run.signalCount,
    signalCount: run.signalCount,
    suggestionsCreated: run.suggestionCount,
    suggestionCount: run.suggestionCount,
    proposalCount: run.proposalCount,
    missedIntervals: run.missedIntervals,
    errorSummary: run.errorSummary,
    suggestionIds: run.suggestionIds,
    proposalIds: run.proposalIds,
    metadata: {
      suggestionIds: run.suggestionIds,
      proposalIds: run.proposalIds,
      trigger: run.trigger,
      execution: "strategy",
      chainWrite: false,
      observation: run.coverage ?? null,
    },
    createdAt: new Date(run.createdAt),
  };
}

function runPatch(run: AgentRun) {
  const data = runData(run);
  const { id, agentId, createdAt, ...patch } = data;
  void id;
  void agentId;
  void createdAt;
  return patch;
}

function signalData(signal: AgentSignal) {
  return {
    id: signal.id,
    runId: signal.runId,
    agentId: signal.agentId,
    type: signal.type,
    value: signal.value,
    normalizedScore: signal.normalizedScore,
    weight: signal.weight,
    available: signal.available,
    evidence: signal.evidence as Prisma.InputJsonValue,
    observedAt: new Date(signal.observedAt),
    source: signal.source,
    subjectRef: signal.subjectRef,
  };
}

function suggestionData(suggestion: AgentSuggestion) {
  return {
    agentType: suggestion.agentType,
    baseToken: suggestion.baseToken,
    baseSymbol: suggestion.baseSymbol,
    quoteAsset: suggestion.quoteAsset,
    quoteSymbol: suggestion.quoteSymbol,
    category: suggestion.category,
    score: suggestion.score,
    confidence: suggestion.confidence,
    confidenceLabel: suggestion.confidenceLabel,
    rationale: suggestion.rationale as Prisma.InputJsonValue,
    signalData: suggestion.signalData as Prisma.InputJsonValue,
    eligibility: suggestion.eligibility,
    eligibilityReason: suggestion.eligibilityReason,
    creator: suggestion.creator,
    pairId: suggestion.pairId,
    expiresAt: new Date(suggestion.expiresAt),
    subjectKind: suggestion.subjectKind ?? "RELATIONSHIP",
    subjectRef: suggestion.subjectRef ?? "",
    suggestedAction: suggestion.suggestedAction ?? "OPPORTUNITY",
    definitionId: suggestion.definitionId ?? null,
    runId: suggestion.runId ?? null,
  };
}

function activityData(event: AgentActivityEvent) {
  return {
    id: event.id,
    agentId: event.agentId,
    runId: event.runId,
    kind: ACTIVITY_TO_KIND[event.type] as AgentActivityKind,
    summary: event.summary,
    payload: event.payload as Prisma.InputJsonValue,
    metadata: event.payload as Prisma.InputJsonValue,
    createdAt: new Date(event.createdAt),
  };
}

function toRun(row: RunRow): AgentRun | null {
  if (row.status === "REQUESTED") return null;
  if (!isRunStatus(row.status)) return null;
  return {
    id: row.id,
    agentId: row.agentId,
    status: row.status,
    trigger: row.trigger === "MANUAL" ? "MANUAL" : "SCHEDULE",
    idempotencyKey: row.idempotencyKey,
    attempt: row.attempt,
    maxAttempts: row.maxAttempts,
    scheduledFor: iso(row.scheduledFor),
    nextAttemptAt: iso(row.nextAttemptAt),
    startedAt: iso(row.startedAt),
    endedAt: iso(row.endedAt),
    scannedCount: row.scannedCount,
    signalCount: row.signalCount,
    suggestionCount: row.suggestionCount,
    proposalCount: row.proposalCount,
    missedIntervals: row.missedIntervals,
    errorSummary: row.errorSummary,
    suggestionIds: stringList(row.suggestionIds),
    proposalIds: stringList(row.proposalIds),
    createdAt: row.createdAt.toISOString(),
  };
}

function toSignal(row: {
  id: string;
  runId: string;
  agentId: string;
  type: string;
  value: number | null;
  normalizedScore: number;
  weight: number;
  available: boolean;
  evidence: unknown;
  observedAt: Date;
  source: string;
  subjectRef: string;
}): AgentSignal {
  return {
    id: row.id,
    runId: row.runId,
    agentId: row.agentId,
    type: row.type as AgentSignal["type"],
    value: row.value,
    normalizedScore: row.normalizedScore,
    weight: row.weight,
    available: row.available,
    evidence: record(row.evidence),
    observedAt: row.observedAt.toISOString(),
    source: row.source,
    subjectRef: row.subjectRef,
  };
}

function toActivity(row: {
  id: string;
  agentId: string;
  runId: string | null;
  kind: string;
  summary: string;
  payload: unknown;
  createdAt: Date;
}): AgentActivityEvent {
  return {
    id: row.id,
    agentId: row.agentId,
    runId: row.runId,
    type: kindToActivity(row.kind),
    summary: row.summary,
    payload: record(row.payload),
    createdAt: row.createdAt.toISOString(),
  };
}

function kindToActivity(kind: string): ActivityType {
  if (kind === "PROPOSAL_CREATED") return "PAIR_PROPOSAL_CREATED";
  if (kind in ACTIVITY_TO_KIND) return kind as ActivityType;
  return "RUN_COMPLETED";
}

function isRunStatus(value: string): value is RunStatus {
  return value === "QUEUED" || value === "RUNNING" || value === "COMPLETED" || value === "FAILED" || value === "CANCELLED";
}

function date(value: string | null): Date | null {
  return value ? new Date(value) : null;
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
