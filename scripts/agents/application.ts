import { durableResultsReader, parseResultId } from "@/lib/agents/definitions/private-results";
import { durableFeedbackReader, recordOwnerFeedback } from "@/lib/agents/feedback";
import { listNotifications, readNotification } from "@/lib/agents/runtime/notifications";
import { isAuthenticatedOwnerId } from "@/lib/auth/privy-session";
import { AgentLimitError } from "@/lib/agents/runtime/limits";
import {
  AgentDefinitionError,
  createAgent,
  getMyAgentDetail,
  listMyAgentCards,
  pauseAgent,
  resumeAgent,
  updateAgent,
} from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";
import { executeDefinedAgentRun } from "@/lib/agents/strategy/defined-run";
import { PrismaStrategyStore } from "@/lib/agents/strategy/prisma-store";
import { AgentBusyError, StrategyRejectedError } from "@/lib/agents/strategy/types";

type Result = { status: number; body: unknown };

/** HTTP surface for the existing agent definition and strategy-run services. */
export async function handleAgentApplication(method: string, url: URL, body: Buffer | undefined, ownerHeader: string): Promise<Result | null> {
  const definitionAction = url.pathname.match(/^\/api\/agents\/definitions\/([^/]+)\/(pause|resume|run|update)$/);
  const definition = url.pathname.match(/^\/api\/agents\/definitions\/([^/]+)$/);
  const run = url.pathname.match(/^\/api\/agents\/runs\/([^/]+)$/);
  try {
    const feedback = url.pathname.match(/^\/api\/agents\/my\/([^/]+)\/feedback$/);
    if (method === "POST" && feedback) {
      const result = await recordOwnerFeedback(requireOwner(ownerHeader), decodeURIComponent(feedback[1]), jsonBody(body));
      return { status: result.status, body: result.body };
    }
    if (method === "GET" && url.pathname === "/api/agents/notifications") return { status: 200, body: { notifications: await listNotifications(requireOwner(ownerHeader)) } };
    const notification = url.pathname.match(/^\/api\/agents\/notifications\/([^/]+)$/);
    if (method === "PATCH" && notification) {
      const ownerId = requireOwner(ownerHeader);
      const payload = jsonBody(body);
      if (typeof payload.read !== "boolean") return { status: 400, body: { error: "read must be a boolean." } };
      return await readNotification(ownerId, decodeURIComponent(notification[1]), payload.read) ? { status: 200, body: { ok: true } } : { status: 404, body: { error: "Notification not found." } };
    }
    if (method === "GET" && (url.pathname === "/api/agents/definitions" || url.pathname === "/api/agents/my")) {
      const ownerId = requireOwner(ownerHeader);
      return { status: 200, body: { ownerId, agents: await listMyAgentCards(await getAgentDefinitionStore(), ownerId, undefined, durableResultsReader()) } };
    }
    if (method === "POST" && url.pathname === "/api/agents/definitions") {
      const ownerId = requireOwner(ownerHeader);
      const agent = await createAgent(await getAgentDefinitionStore(), { ...jsonBody(body), ownerId });
      return { status: 200, body: { ownerId, agent } };
    }
    if (method === "GET" && definition) {
      const ownerId = requireOwner(ownerHeader);
      const suggestion = url.searchParams.get("suggestion");
      const agent = await getMyAgentDetail(await getAgentDefinitionStore(), ownerId, decodeURIComponent(definition[1]), undefined, {
        resultsReader: durableResultsReader(),
        feedbackReader: durableFeedbackReader(),
        suggestionId: parseResultId(suggestion),
        suggestionRequested: suggestion !== null,
        cursor: url.searchParams.get("cursor"),
      });
      return agent ? { status: 200, body: { ownerId, agent } } : { status: 404, body: { error: "Agent not found." } };
    }
    if (method === "POST" && definitionAction?.[2] === "update") {
      const ownerId = requireOwner(ownerHeader);
      const agent = await updateAgent(await getAgentDefinitionStore(), ownerId, decodeURIComponent(definitionAction[1]), jsonBody(body));
      return { status: 200, body: { ownerId, agent } };
    }
    if (method === "POST" && definitionAction?.[2] === "pause") {
      const ownerId = requireOwner(ownerHeader);
      const agent = await pauseAgent(await getAgentDefinitionStore(), ownerId, decodeURIComponent(definitionAction[1]));
      return { status: 200, body: { ownerId, agent } };
    }
    if (method === "POST" && definitionAction?.[2] === "resume") {
      const ownerId = requireOwner(ownerHeader);
      const agent = await resumeAgent(await getAgentDefinitionStore(), ownerId, decodeURIComponent(definitionAction[1]));
      return { status: 200, body: { ownerId, agent } };
    }
    if (method === "POST" && definitionAction?.[2] === "run") {
      const ownerId = requireOwner(ownerHeader);
      const agentId = decodeURIComponent(definitionAction[1]);
      const store = await getAgentDefinitionStore();
      const definition = await store.getDefinition(ownerId, agentId);
      if (!definition) return { status: 404, body: { error: "Agent not found." } };
      const executed = await executeDefinedAgentRun({
        runId: agentId,
        agentId,
        ownerId,
        template: definition.template,
        instructions: definition.instructions,
        strategyConfig: definition.strategyConfig,
        schedulePreset: definition.schedulePreset,
        compilation: { valid: true, issues: [], query: null },
      });
      return { status: 200, body: { ownerId, run: executed, chainWrite: false } };
    }
    if (method === "GET" && url.pathname === "/api/agents/runs") {
      const ownerId = requireOwner(ownerHeader);
      const agentId = url.searchParams.get("agentId");
      return { status: 200, body: { ownerId, runs: await listOwnerRuns(ownerId, agentId) } };
    }
    if (method === "GET" && run) {
      const ownerId = requireOwner(ownerHeader);
      const found = await findOwnerRun(ownerId, decodeURIComponent(run[1]));
      return found ? { status: 200, body: { ownerId, ...found } } : { status: 404, body: { error: "Run not found." } };
    }
    return null;
  } catch (error) {
    if (error instanceof AgentLimitError) return { status: 429, body: { error: error.message } };
    if (error instanceof OwnerRequiredError) return { status: 401, body: { error: error.message } };
    if (error instanceof AgentDefinitionError || error instanceof StrategyRejectedError) return { status: 400, body: { error: error.message } };
    if (error instanceof AgentBusyError) return { status: 409, body: { error: error.message } };
    if (error instanceof SyntaxError) return { status: 400, body: { error: "Invalid JSON." } };
    throw error;
  }
}

class OwnerRequiredError extends Error {
  constructor() {
    super("Owner is required.");
    this.name = "OwnerRequiredError";
  }
}

function requireOwner(ownerHeader: string) {
  if (!isAuthenticatedOwnerId(ownerHeader)) throw new OwnerRequiredError();
  return ownerHeader;
}

function jsonBody(body: Buffer | undefined): Record<string, unknown> {
  if (!body?.length) return {};
  const parsed = JSON.parse(body.toString("utf8")) as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}

async function listOwnerRuns(ownerId: string, agentId: string | null) {
  const store = await getAgentDefinitionStore();
  const definitions = await store.listDefinitions(ownerId);
  const selected = agentId ? definitions.filter((definition) => definition.id === agentId) : definitions;
  const runs = [];
  for (const definition of selected) runs.push(...await store.listRuns(definition.id));
  return runs;
}

async function findOwnerRun(ownerId: string, runId: string) {
  const runs = await listOwnerRuns(ownerId, null);
  const run = runs.find((item) => item.id === runId);
  if (!run) return null;
  if (!process.env.AGENTS_DATABASE_URL?.trim()) return { run, signals: [] };
  const signals = await new PrismaStrategyStore().listSignals(runId);
  return { run, signals };
}
