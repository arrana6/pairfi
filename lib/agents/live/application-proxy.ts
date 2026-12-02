import { durableResultsReader, parseResultId } from "@/lib/agents/definitions/private-results";
import { durableFeedbackReader } from "@/lib/agents/feedback";
import { AgentDefinitionError, getAgentEditorState, getMyAgentDetail, listMyAgentCards, type AgentDetailQuery, type MyAgentCard, type MyAgentDetail } from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";
import { parseSchedulePreset } from "@/lib/agents/definitions/schedule";
import { parseStrategyConfig } from "@/lib/agents/definitions/strategy";
import { getTemplate } from "@/lib/agents/definitions/templates";
import type { AgentDefinitionRecord } from "@/lib/agents/definitions/types";
import { agentsApiConfigured, callAgentsApi } from "@/lib/agents/live/api-proxy";
import { listNotifications } from "@/lib/agents/runtime/notifications";
import { AgentBusyError } from "@/lib/agents/strategy/types";

const RUN_TIMEOUT_MS = 20_000;

/** Reads and writes for the existing agent screens. Oracle is used only when the server proxy is configured. */
/** Owner-scoped rows from the notification service. The browser does not keep a second copy. */
export async function loadOwnerNotifications(ownerId: string, previewHost: string): Promise<unknown[]> {
  if (!agentsApiConfigured()) return listNotifications(ownerId);
  const body = await readOk(await callAgentsApi({ method: "GET", path: "/api/agents/notifications", previewHost, ownerId }));
  const notifications = record(body).notifications;
  return Array.isArray(notifications) ? notifications : [];
}

export async function loadMyAgentCards(ownerId: string, previewHost: string): Promise<MyAgentCard[]> {
  if (!agentsApiConfigured()) return listMyAgentCards(await getAgentDefinitionStore(), ownerId, undefined, durableResultsReader());
  const body = await readOk(await callAgentsApi({ method: "GET", path: "/api/agents/my", previewHost, ownerId }));
  const agents = record(body).agents;
  return Array.isArray(agents) ? agents as MyAgentCard[] : [];
}

export async function loadMyAgentDetail(ownerId: string, id: string, previewHost: string, query: AgentDetailQuery = {}): Promise<MyAgentDetail | null> {
  if (!agentsApiConfigured()) {
    return getMyAgentDetail(await getAgentDefinitionStore(), ownerId, id, undefined, {
      ...query,
      resultsReader: query.resultsReader ?? durableResultsReader(),
      feedbackReader: query.feedbackReader ?? durableFeedbackReader(),
    });
  }
  const params = new URLSearchParams();
  if (query.suggestionId && parseResultId(query.suggestionId)) params.set("suggestion", query.suggestionId);
  if (query.cursor) params.set("cursor", query.cursor);
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const result = await callAgentsApi({ method: "GET", path: `/api/agents/definitions/${encodeURIComponent(id)}${suffix}`, previewHost, ownerId });
  if (result.status === 404) return null;
  const body = await readOk(result);
  const agent = record(body).agent;
  if (!agent || typeof agent !== "object") return null;
  const detail = agent as MyAgentDetail;
  if (query.suggestionRequested && !parseResultId(query.suggestionId) && detail.results) {
    return {
      ...detail,
      results: { ...detail.results, selection: "unavailable", selectedSuggestion: null, selectedProposal: null },
    };
  }
  return detail;
}

export async function loadAgentEditor(ownerId: string, id: string, previewHost: string) {
  if (!agentsApiConfigured()) return getAgentEditorState(await getAgentDefinitionStore(), ownerId, id);
  const detail = await loadMyAgentDetail(ownerId, id, previewHost);
  if (!detail) return null;
  const templateId = detail.templateId;
  getTemplate(templateId);
  const saved = parseStrategyConfig(record(detail).strategyConfig);
  if (!saved.ok) throw new AgentDefinitionError("Saved strategy configuration is missing.");
  const schedule = parseSchedulePreset(record(detail).schedulePreset ?? detail.scheduleLabel);
  if (!schedule.ok) throw new AgentDefinitionError(schedule.issues[0] ?? "Saved schedule is missing.");
  return {
    templateId,
    name: detail.name,
    instructions: detail.instructions,
    strategyConfig: saved.value,
    schedulePreset: schedule.value,
    enabled: detail.enabled,
  };
}

export async function createRemoteAgent(ownerId: string, draft: unknown, previewHost: string): Promise<AgentDefinitionRecord> {
  const body = await readOk(await callAgentsApi({
    method: "POST",
    path: "/api/agents/definitions",
    previewHost,
    ownerId,
    body: draftBody(draft),
  }));
  return requireRecord(record(body).agent);
}

export async function updateRemoteAgent(ownerId: string, id: string, draft: unknown, previewHost: string): Promise<AgentDefinitionRecord> {
  const body = await readOk(await callAgentsApi({
    method: "POST",
    path: `/api/agents/definitions/${encodeURIComponent(id)}/update`,
    previewHost,
    ownerId,
    body: draftBody(draft),
  }));
  return requireRecord(record(body).agent);
}

export async function pauseRemoteAgent(ownerId: string, id: string, previewHost: string): Promise<AgentDefinitionRecord> {
  const body = await readOk(await callAgentsApi({
    method: "POST",
    path: `/api/agents/definitions/${encodeURIComponent(id)}/pause`,
    previewHost,
    ownerId,
    body: {},
  }));
  return requireRecord(record(body).agent);
}

export async function resumeRemoteAgent(ownerId: string, id: string, previewHost: string): Promise<AgentDefinitionRecord> {
  const body = await readOk(await callAgentsApi({
    method: "POST",
    path: `/api/agents/definitions/${encodeURIComponent(id)}/resume`,
    previewHost,
    ownerId,
    body: {},
  }));
  return requireRecord(record(body).agent);
}

export async function runRemoteAgent(ownerId: string, id: string, previewHost: string): Promise<{ run: Record<string, unknown>; chainWrite: false }> {
  const body = record(await readOk(await callAgentsApi({
    method: "POST",
    path: `/api/agents/definitions/${encodeURIComponent(id)}/run`,
    previewHost,
    ownerId,
    body: {},
    timeoutMs: RUN_TIMEOUT_MS,
  })));
  const run = requireRecord(body.run);
  return { run, chainWrite: false };
}

export async function loadAgentRuns(ownerId: string, agentId: string, previewHost: string): Promise<unknown[]> {
  if (!agentsApiConfigured()) {
    const store = await getAgentDefinitionStore();
    const definition = await store.getDefinition(ownerId, agentId);
    return definition ? store.listRuns(agentId) : [];
  }
  const body = await readOk(await callAgentsApi({
    method: "GET",
    path: `/api/agents/runs?agentId=${encodeURIComponent(agentId)}`,
    previewHost,
    ownerId,
  }));
  const runs = record(body).runs;
  return Array.isArray(runs) ? runs : [];
}

export async function loadAgentRun(ownerId: string, runId: string, previewHost: string): Promise<Record<string, unknown> | null> {
  if (!agentsApiConfigured()) {
    const store = await getAgentDefinitionStore();
    for (const definition of await store.listDefinitions(ownerId)) {
      const run = (await store.listRuns(definition.id)).find((item) => item.id === runId);
      if (run) return { ownerId, run, signals: [] };
    }
    return null;
  }
  const result = await callAgentsApi({ method: "GET", path: `/api/agents/runs/${encodeURIComponent(runId)}`, previewHost, ownerId });
  if (result.status === 404) return null;
  return record(await readOk(result));
}

export function applicationError(error: unknown): { status: number; body: { error: string } } | null {
  if (error instanceof AgentBusyError) return { status: 409, body: { error: error.message } };
  if (error instanceof AgentDefinitionError) return { status: 400, body: { error: error.message } };
  return null;
}

async function readOk(result: { status: number; body: unknown }): Promise<unknown> {
  if (result.status >= 200 && result.status < 300) return result.body;
  const message = errorMessage(result.body);
  if (result.status === 409) throw new AgentBusyError(message);
  throw new AgentDefinitionError(message);
}

function errorMessage(body: unknown): string {
  const error = record(body).error;
  return typeof error === "string" && error.trim() ? error : "DEXOMO Agents service is temporarily unavailable.";
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function requireRecord(value: unknown): AgentDefinitionRecord {
  const row = record(value);
  if (typeof row.id !== "string" || !row.id) throw new AgentDefinitionError("Agent not found.");
  return row as AgentDefinitionRecord;
}

function draftBody(draft: unknown): Record<string, unknown> {
  const body = record(draft);
  const { ownerId: _ownerId, ...rest } = body;
  void _ownerId;
  return rest;
}
