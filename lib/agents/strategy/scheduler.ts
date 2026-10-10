import { randomUUID } from "node:crypto";
import { compileStrategyOrThrow } from "@/lib/agents/strategy/compile";
import type { ObservationProvider } from "@/lib/agents/strategy/observations";
import type { PairProposalGateway } from "@/lib/agents/strategy/proposals";
import { executeClaimedRun } from "@/lib/agents/strategy/run";
import type { StrategyStore } from "@/lib/agents/strategy/store";
import {
  AgentBusyError,
  MAX_RUN_ATTEMPTS,
  SCHEDULE_INTERVAL_MS,
  STALE_RUN_MS,
  StrategyRejectedError,
  isSchedulePreset,
  type AgentDefinition,
  type AgentRun,
  type SchedulePreset,
  type StrategyType,
} from "@/lib/agents/strategy/types";

export type RegisterAgentInput = {
  name: string;
  strategyType: StrategyType;
  instructions: string;
  schedule: SchedulePreset;
};

export class StrategyScheduler {
  constructor(
    private readonly store: StrategyStore,
    private readonly provider: ObservationProvider,
    private readonly gateway: PairProposalGateway,
    private readonly now: () => Date = () => new Date(),
    private readonly backoffMs?: (attempt: number) => number,
  ) {}

  async register(input: RegisterAgentInput): Promise<AgentDefinition> {
    if (!isSchedulePreset(input.schedule)) throw new StrategyRejectedError("Schedule must be one of 5m, 15m, 1h, 6h, or 24h.");
    const compiled = compileStrategyOrThrow({ strategyType: input.strategyType, instructions: input.instructions });
    const now = this.now();
    const definition: AgentDefinition = {
      id: randomUUID(),
      name: input.name.trim(),
      strategyType: input.strategyType,
      instructions: input.instructions.trim(),
      compiled,
      schedule: input.schedule,
      status: "ACTIVE",
      lastRunAt: null,
      nextRunAt: new Date(now.getTime() + SCHEDULE_INTERVAL_MS[input.schedule]).toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    if (!definition.name) throw new StrategyRejectedError("Agent name is required.");
    await this.store.saveDefinition(definition);
    await this.store.appendActivity({
      id: randomUUID(),
      agentId: definition.id,
      runId: null,
      type: "AGENT_CREATED",
      summary: `${definition.name} created.`,
      payload: { strategyType: definition.strategyType, schedule: definition.schedule },
      createdAt: now.toISOString(),
    });
    return definition;
  }

  async pause(agentId: string): Promise<AgentDefinition> {
    const now = this.now();
    const definition = await this.require(agentId);
    const runs = await this.store.listRuns(agentId);
    for (const run of runs) {
      if (run.status !== "QUEUED") continue;
      await this.store.saveRun({
        ...run,
        status: "CANCELLED",
        endedAt: now.toISOString(),
        errorSummary: "Cancelled because the agent was paused.",
        nextAttemptAt: null,
      });
    }
    const updated = await this.store.updateDefinition(agentId, { status: "PAUSED", nextRunAt: null, updatedAt: now.toISOString() });
    await this.store.appendActivity({
      id: randomUUID(),
      agentId,
      runId: null,
      type: "AGENT_PAUSED",
      summary: `${definition.name} paused.`,
      payload: {},
      createdAt: now.toISOString(),
    });
    return updated;
  }

  async resume(agentId: string): Promise<AgentDefinition> {
    const now = this.now();
    const definition = await this.require(agentId);
    const next = definition.nextRunAt && Date.parse(definition.nextRunAt) > now.getTime() ? definition.nextRunAt : new Date(now.getTime() + SCHEDULE_INTERVAL_MS[definition.schedule]).toISOString();
    const updated = await this.store.updateDefinition(agentId, { status: "ACTIVE", nextRunAt: next, updatedAt: now.toISOString() });
    await this.store.appendActivity({
      id: randomUUID(),
      agentId,
      runId: null,
      type: "AGENT_RESUMED",
      summary: `${definition.name} resumed.`,
      payload: { nextRunAt: next },
      createdAt: now.toISOString(),
    });
    return updated;
  }

  async runNow(agentId: string): Promise<AgentRun> {
    const definition = await this.require(agentId);
    if (definition.status === "PAUSED") throw new StrategyRejectedError("Paused agents do not run until they are resumed.");
    const now = this.now();
    const claimed = await this.store.tryStartRun(this.draft(definition, now, "MANUAL", `manual:${definition.id}:${now.toISOString()}`), now);
    if (!claimed) throw new AgentBusyError();
    return executeClaimedRun({
      definition,
      run: claimed,
      provider: this.provider,
      store: this.store,
      gateway: this.gateway,
      now,
      backoffMs: this.backoffMs,
      clock: this.now,
    });
  }

  async tick(): Promise<AgentRun[]> {
    const now = this.now();
    await this.recoverStale(now);
    const finished: AgentRun[] = [];
    for (const definition of await this.store.listDefinitions()) {
      if (definition.status !== "ACTIVE") continue;
      const runs = await this.store.listRuns(definition.id);
      if (runs.some((run) => run.status === "RUNNING")) continue;
      const queued = runs.find((run) => run.status === "QUEUED");
      if (queued) {
        if (queued.nextAttemptAt && Date.parse(queued.nextAttemptAt) > now.getTime()) continue;
        const claimed = await this.store.tryStartRun(queued, now);
        if (!claimed) continue;
        finished.push(await this.finish(definition, claimed, now));
        continue;
      }
      if (!definition.nextRunAt || Date.parse(definition.nextRunAt) > now.getTime()) continue;
      const scheduledFor = definition.nextRunAt;
      const key = `schedule:${definition.id}:${scheduledFor}`;
      if (runs.some((run) => run.idempotencyKey === key)) {
        await this.store.updateDefinition(definition.id, {
          nextRunAt: new Date(now.getTime() + SCHEDULE_INTERVAL_MS[definition.schedule]).toISOString(),
          updatedAt: now.toISOString(),
        });
        continue;
      }
      const missedIntervals = missedCount(scheduledFor, now, SCHEDULE_INTERVAL_MS[definition.schedule]);
      const claimed = await this.store.tryStartRun(this.draft(definition, now, "SCHEDULE", key, scheduledFor, missedIntervals), now);
      if (!claimed) continue;
      finished.push(await this.finish(definition, claimed, now));
    }
    return finished;
  }

  start(intervalMs = 30_000, onError: (error: unknown) => void = console.error): { stop: () => void } {
    if (!Number.isFinite(intervalMs) || intervalMs < 1_000) throw new StrategyRejectedError("Poll interval must be at least one second.");
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try { await this.tick(); } catch (error) { onError(error); }
      if (!stopped) timer = setTimeout(() => void poll(), intervalMs);
    };
    void poll();
    return { stop() { stopped = true; if (timer) clearTimeout(timer); } };
  }

  private async finish(definition: AgentDefinition, run: AgentRun, now: Date): Promise<AgentRun> {
    return executeClaimedRun({
      definition,
      run,
      provider: this.provider,
      store: this.store,
      gateway: this.gateway,
      now,
      backoffMs: this.backoffMs,
      clock: this.now,
    });
  }

  private async recoverStale(now: Date) {
    const runs = await this.store.listRuns();
    for (const run of runs) {
      if (run.status !== "RUNNING" || !run.startedAt) continue;
      if (now.getTime() - Date.parse(run.startedAt) < STALE_RUN_MS) continue;
      const definition = await this.store.getDefinition(run.agentId);
      if (!definition) continue;
      await this.store.finishRun({
        ...run, status: "FAILED", endedAt: now.toISOString(), nextAttemptAt: null,
        errorSummary: "Run interrupted before completion.",
      }, now, new Date(now.getTime() + SCHEDULE_INTERVAL_MS[definition.schedule]).toISOString());
    }
  }

  private draft(
    definition: AgentDefinition,
    now: Date,
    trigger: "SCHEDULE" | "MANUAL",
    idempotencyKey: string,
    scheduledFor: string | null = null,
    missedIntervals = 0,
  ): AgentRun {
    return {
      id: randomUUID(),
      agentId: definition.id,
      status: "QUEUED",
      trigger,
      idempotencyKey,
      attempt: 0,
      maxAttempts: MAX_RUN_ATTEMPTS,
      scheduledFor,
      nextAttemptAt: null,
      startedAt: null,
      endedAt: null,
      scannedCount: 0,
      signalCount: 0,
      suggestionCount: 0,
      proposalCount: 0,
      missedIntervals,
      errorSummary: null,
      suggestionIds: [],
      proposalIds: [],
      createdAt: now.toISOString(),
    };
  }

  private async require(agentId: string): Promise<AgentDefinition> {
    const definition = await this.store.getDefinition(agentId);
    if (!definition) throw new StrategyRejectedError("Agent not found.");
    return definition;
  }
}

export function missedCount(scheduledFor: string, now: Date, intervalMs: number): number {
  const late = now.getTime() - Date.parse(scheduledFor);
  if (late <= intervalMs) return 0;
  return Math.floor(late / intervalMs) - 1;
}
