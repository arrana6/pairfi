import { assertDistinctPairAssets } from "@/lib/agents/asset-identity";
import type { AgentSuggestion } from "@/lib/agents/live/types";
import type { AgentActivityEvent, AgentDefinition, AgentRun, AgentSignal, StrategyPairProposal } from "@/lib/agents/strategy/types";

export interface StrategyStore {
  saveDefinition(definition: AgentDefinition): Promise<void>;
  updateDefinition(id: string, patch: Partial<AgentDefinition>): Promise<AgentDefinition>;
  getDefinition(id: string): Promise<AgentDefinition | null>;
  listDefinitions(): Promise<AgentDefinition[]>;
  /** Check-and-set must finish before the returned promise yields. */
  tryStartRun(draft: AgentRun, now: Date): Promise<AgentRun | null>;
  saveRun(run: AgentRun): Promise<void>;
  finishRun(run: AgentRun, now: Date, nextRunAt: string): Promise<void>;
  listRuns(agentId?: string): Promise<AgentRun[]>;
  saveSignals(signals: AgentSignal[], run?: AgentRun): Promise<void>;
  listSignals(runId: string): Promise<AgentSignal[]>;
  saveSuggestion(suggestion: AgentSuggestion, run?: AgentRun): Promise<void>;
  listSuggestions(agentId?: string): Promise<AgentSuggestion[]>;
  saveProposal(proposal: StrategyPairProposal, run?: AgentRun): Promise<void>;
  listProposals(agentId?: string): Promise<StrategyPairProposal[]>;
  appendActivity(event: AgentActivityEvent, run?: AgentRun): Promise<void>;
  listActivity(agentId?: string): Promise<AgentActivityEvent[]>;
}

export class MemoryStrategyStore implements StrategyStore {
  private readonly definitions = new Map<string, AgentDefinition>();
  private readonly runs: AgentRun[] = [];
  private readonly signals: AgentSignal[] = [];
  private readonly suggestions: AgentSuggestion[] = [];
  private readonly proposals: StrategyPairProposal[] = [];
  private readonly activity: AgentActivityEvent[] = [];

  async saveDefinition(definition: AgentDefinition): Promise<void> {
    this.definitions.set(definition.id, definition);
  }

  async updateDefinition(id: string, patch: Partial<AgentDefinition>): Promise<AgentDefinition> {
    const current = this.definitions.get(id);
    if (!current) throw new Error("Agent not found.");
    const next = { ...current, ...patch, id: current.id };
    if (next.status === "PAUSED") next.nextRunAt = null;
    this.definitions.set(id, next);
    return next;
  }

  async getDefinition(id: string): Promise<AgentDefinition | null> {
    return this.definitions.get(id) ?? null;
  }

  async listDefinitions(): Promise<AgentDefinition[]> {
    return [...this.definitions.values()];
  }

  tryStartRun(draft: AgentRun, now: Date): Promise<AgentRun | null> {
    return Promise.resolve(this.claim(draft, now));
  }

  async saveRun(run: AgentRun): Promise<void> {
    const index = this.runs.findIndex((item) => item.id === run.id);
    if (index === -1) this.runs.push(run);
    else this.runs[index] = run;
  }

  async finishRun(run: AgentRun, now: Date, nextRunAt: string): Promise<void> {
    const current = this.runs.find((item) => item.id === run.id);
    if (!current || current.status !== "RUNNING" || current.attempt !== run.attempt) throw new Error("Run lease lost.");
    await this.saveRun(run);
    await this.appendActivity({ id: `${run.id}:finished`, agentId: run.agentId, runId: run.id,
      type: run.status === "COMPLETED" ? "RUN_COMPLETED" : "RUN_FAILED", summary: run.errorSummary ?? "Run completed.", payload: {}, createdAt: now.toISOString() });
    const definition = this.definitions.get(run.agentId)!;
    await this.updateDefinition(run.agentId, {
      lastRunAt: now.toISOString(), nextRunAt: definition.status === "ACTIVE" ? nextRunAt : null, updatedAt: now.toISOString(),
    });
  }

  async listRuns(agentId?: string): Promise<AgentRun[]> {
    return this.runs.filter((run) => !agentId || run.agentId === agentId);
  }

  async saveSignals(signals: AgentSignal[]): Promise<void> {
    for (const signal of signals) if (!this.signals.some((item) => item.id === signal.id)) this.signals.push(signal);
  }

  async listSignals(runId: string): Promise<AgentSignal[]> {
    return this.signals.filter((signal) => signal.runId === runId);
  }

  async saveSuggestion(suggestion: AgentSuggestion): Promise<void> {
    assertDistinctPairAssets(suggestion);
    if (!this.suggestions.some((item) => item.id === suggestion.id)) this.suggestions.push(suggestion);
  }

  async listSuggestions(agentId?: string): Promise<AgentSuggestion[]> {
    return this.suggestions.filter((suggestion) => !agentId || suggestion.definitionId === agentId);
  }

  async saveProposal(proposal: StrategyPairProposal): Promise<void> {
    if (!this.proposals.some((item) => item.id === proposal.id)) this.proposals.push(proposal);
  }

  async listProposals(agentId?: string): Promise<StrategyPairProposal[]> {
    return this.proposals.filter((proposal) => !agentId || proposal.agentId === agentId);
  }

  async appendActivity(event: AgentActivityEvent): Promise<void> {
    if (!this.activity.some((item) => item.id === event.id)) this.activity.push(event);
  }

  async listActivity(agentId?: string): Promise<AgentActivityEvent[]> {
    return this.activity.filter((event) => !agentId || event.agentId === agentId);
  }

  private claim(draft: AgentRun, now: Date): AgentRun | null {
    if (this.definitions.get(draft.agentId)?.status !== "ACTIVE") return null;
    const running = this.runs.find((run) => run.agentId === draft.agentId && run.status === "RUNNING");
    if (running) return null;
    const queued = this.runs.find((run) => run.agentId === draft.agentId && run.status === "QUEUED");
    if (queued) {
      const due = !queued.nextAttemptAt || Date.parse(queued.nextAttemptAt) <= now.getTime();
      if (!due && draft.trigger !== "MANUAL") return null;
      queued.status = "RUNNING";
      queued.attempt += 1;
      queued.startedAt = now.toISOString();
      queued.nextAttemptAt = null;
      if (draft.trigger === "MANUAL") queued.trigger = "MANUAL";
      return queued;
    }
    if (this.runs.some((run) => run.agentId === draft.agentId && run.idempotencyKey === draft.idempotencyKey)) return null;
    const run: AgentRun = { ...draft, status: "RUNNING", attempt: 1, startedAt: now.toISOString() };
    this.runs.push(run);
    return run;
  }
}
