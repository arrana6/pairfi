import { Prisma } from "@/lib/generated/prisma/client";
import { withAgentsTransaction, agentsDatabase, type AgentsDatabase } from "@/lib/agents/db";
import type { StrategyStore } from "@/lib/agents/strategy/store";
import type { AgentSuggestion } from "@/lib/agents/live/types";
import {
  type AgentActivityEvent,
  type AgentDefinition,
  type AgentRun,
  type AgentSignal,
  type CompiledStrategy,
  type RunStatus,
  type SchedulePreset,
  type StrategyPairProposal,
  type StrategyType,
} from "@/lib/agents/strategy/types";

type DefinitionRow = {
  id: string;
  name: string;
  strategyType: string;
  instructions: string;
  compiled: unknown;
  schedule: string;
  status: "ACTIVE" | "PAUSED";
  lastRunAt: Date | null;
  nextRunAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type RunRow = {
  id: string;
  agentId: string;
  status: RunStatus;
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

/** Durable agent tables. Protocol models are not used. */
export class PrismaStrategyStore implements StrategyStore {
  constructor(private readonly db: () => AgentsDatabase = agentsDatabase) {}

  async saveDefinition(definition: AgentDefinition): Promise<void> {
    await this.db().agentDefinition.create({ data: definitionData(definition) });
  }

  async updateDefinition(id: string, patch: Partial<AgentDefinition>): Promise<AgentDefinition> {
    const row = await this.db().agentDefinition.update({ where: { id }, data: definitionPatch(patch) });
    return toDefinition(row);
  }

  async getDefinition(id: string): Promise<AgentDefinition | null> {
    const row = await this.db().agentDefinition.findUnique({ where: { id } });
    return row ? toDefinition(row) : null;
  }

  async listDefinitions(): Promise<AgentDefinition[]> {
    const rows = await this.db().agentDefinition.findMany({ orderBy: { createdAt: "asc" } });
    return rows.map(toDefinition);
  }

  async tryStartRun(draft: AgentRun, now: Date): Promise<AgentRun | null> {
    return withAgentsTransaction(async (db) => {
      await db.agentDefinition.update({ where: { id: draft.agentId }, data: { updatedAt: now } });
      const running = await db.agentRun.findFirst({ where: { agentId: draft.agentId, status: "RUNNING" } });
      if (running) return null;
      const queued = await db.agentRun.findFirst({ where: { agentId: draft.agentId, status: "QUEUED" } });
      if (queued) {
        const due = !queued.nextAttemptAt || queued.nextAttemptAt.getTime() <= now.getTime();
        if (!due && draft.trigger !== "MANUAL") return null;
        const row = await db.agentRun.update({
          where: { id: queued.id },
          data: {
            status: "RUNNING",
            attempt: queued.attempt + 1,
            startedAt: queued.startedAt ?? now,
            nextAttemptAt: null,
            trigger: draft.trigger === "MANUAL" ? "MANUAL" : queued.trigger,
          },
        });
        return toRun(row);
      }
      const duplicate = await db.agentRun.findFirst({ where: { agentId: draft.agentId, idempotencyKey: draft.idempotencyKey } });
      if (duplicate) return null;
      const row = await db.agentRun.create({
        data: runData({ ...draft, status: "RUNNING", attempt: 1, startedAt: now.toISOString() }),
      });
      return toRun(row);
    });
  }

  async saveRun(run: AgentRun): Promise<void> {
    await this.db().agentRun.update({ where: { id: run.id }, data: runPatch(run) });
  }

  async listRuns(agentId?: string): Promise<AgentRun[]> {
    const rows = await this.db().agentRun.findMany({ where: agentId ? { agentId } : undefined, orderBy: { createdAt: "asc" } });
    return rows.map(toRun);
  }

  async saveSignals(signals: AgentSignal[]): Promise<void> {
    if (signals.length === 0) return;
    await this.db().agentSignal.createMany({ data: signals.map(signalData) });
  }

  async listSignals(runId: string): Promise<AgentSignal[]> {
    const rows = await this.db().agentSignal.findMany({ where: { runId }, orderBy: { type: "asc" } });
    return rows.map(toSignal);
  }

  async saveSuggestion(suggestion: AgentSuggestion): Promise<void> {
    const data = {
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
    const existing = await this.db().agentSuggestion.findUnique({ where: { id: suggestion.id } });
    if (!existing) {
      await this.db().agentSuggestion.create({
        data: { ...data, id: suggestion.id, status: suggestion.status, createdAt: new Date(suggestion.createdAt) },
      });
      return;
    }
    await this.db().agentSuggestion.update({ where: { id: suggestion.id }, data });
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

  async saveProposal(proposal: StrategyPairProposal): Promise<void> {
    const run = await this.db().agentRun.findUnique({ where: { id: proposal.runId } });
    const ids = stringList(run?.proposalIds);
    if (ids.includes(proposal.id)) return;
    await this.db().agentRun.update({ where: { id: proposal.runId }, data: { proposalIds: [...ids, proposal.id] } });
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

  async appendActivity(event: AgentActivityEvent): Promise<void> {
    await this.db().agentActivity.create({ data: activityData(event) });
  }

  async listActivity(agentId?: string): Promise<AgentActivityEvent[]> {
    const rows = await this.db().agentActivity.findMany({
      where: agentId ? { agentId } : undefined,
      orderBy: { createdAt: "asc" },
    });
    return rows.map(toActivity);
  }
}

function definitionData(definition: AgentDefinition) {
  return {
    id: definition.id,
    name: definition.name,
    strategyType: definition.strategyType,
    instructions: definition.instructions,
    compiled: definition.compiled as Prisma.InputJsonValue,
    schedule: definition.schedule,
    status: definition.status,
    lastRunAt: date(definition.lastRunAt),
    nextRunAt: date(definition.nextRunAt),
    createdAt: new Date(definition.createdAt),
    updatedAt: new Date(definition.updatedAt),
  };
}

function definitionPatch(patch: Partial<AgentDefinition>) {
  return {
    name: patch.name,
    strategyType: patch.strategyType,
    instructions: patch.instructions,
    compiled: patch.compiled ? (patch.compiled as Prisma.InputJsonValue) : undefined,
    schedule: patch.schedule,
    status: patch.status,
    lastRunAt: patch.lastRunAt === undefined ? undefined : date(patch.lastRunAt),
    nextRunAt: patch.nextRunAt === undefined ? undefined : date(patch.nextRunAt),
    updatedAt: patch.updatedAt ? new Date(patch.updatedAt) : undefined,
  };
}

function runData(run: AgentRun) {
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
    startedAt: date(run.startedAt),
    endedAt: date(run.endedAt),
    scannedCount: run.scannedCount,
    signalCount: run.signalCount,
    suggestionCount: run.suggestionCount,
    proposalCount: run.proposalCount,
    missedIntervals: run.missedIntervals,
    errorSummary: run.errorSummary,
    suggestionIds: run.suggestionIds,
    proposalIds: run.proposalIds,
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

function activityData(event: AgentActivityEvent) {
  return {
    id: event.id,
    agentId: event.agentId,
    runId: event.runId,
    type: event.type,
    summary: event.summary,
    payload: event.payload as Prisma.InputJsonValue,
    createdAt: new Date(event.createdAt),
  };
}

function toDefinition(row: DefinitionRow): AgentDefinition {
  return {
    id: row.id,
    name: row.name,
    strategyType: row.strategyType as StrategyType,
    instructions: row.instructions,
    compiled: row.compiled as CompiledStrategy,
    schedule: row.schedule as SchedulePreset,
    status: row.status,
    lastRunAt: iso(row.lastRunAt),
    nextRunAt: iso(row.nextRunAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toRun(row: RunRow): AgentRun {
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
  type: AgentActivityEvent["type"];
  summary: string;
  payload: unknown;
  createdAt: Date;
}): AgentActivityEvent {
  return {
    id: row.id,
    agentId: row.agentId,
    runId: row.runId,
    type: row.type,
    summary: row.summary,
    payload: record(row.payload),
    createdAt: row.createdAt.toISOString(),
  };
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
