"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AgentDefinitionError, createAgent, pauseAgent, requestAgentRun, resumeAgent, updateAgent } from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { agentsApiConfigured } from "@/lib/agents/live/api-proxy";
import { createRemoteAgent, pauseRemoteAgent, resumeRemoteAgent, runRemoteAgent, updateRemoteAgent } from "@/lib/agents/live/application-proxy";
import { executeDefinedAgentRun } from "@/lib/agents/strategy/defined-run";
import { AgentLimitError } from "@/lib/agents/runtime/limits";
import { AgentBusyError, StrategyRejectedError } from "@/lib/agents/strategy/types";

type ActionResult = { ok: true } | { ok: false; error: string };

function refresh(id?: string) {
  revalidatePath("/agents");
  revalidatePath("/agents/create");
  if (id) {
    revalidatePath(`/agents/my/${id}`);
    revalidatePath(`/agents/my/${id}/edit`);
  }
}

function failure(error: unknown): ActionResult {
  if (error instanceof AgentLimitError || error instanceof AgentDefinitionError || error instanceof StrategyRejectedError || error instanceof AgentBusyError) {
    return { ok: false, error: error.message };
  }
  if (error instanceof Error && /observation|database|AGENTS_DATABASE_URL/i.test(error.message)) {
    return { ok: false, error: "Agent run could not read chain observations." };
  }
  throw error;
}

export async function createAgentAction(input: unknown): Promise<{ ok: false; error: string }> {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return { ok: false, error: "Sign in to manage your agents." };
  const body = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  let created;
  try {
    created = agentsApiConfigured()
      ? await createRemoteAgent(ownerId, body, await agentRequestHost())
      : await createAgent(await getAgentDefinitionStore(), { ...body, ownerId });
  } catch (error) {
    return failure(error) as { ok: false; error: string };
  }
  refresh(created.id);
  redirect(`/agents/my/${created.id}`);
}

export async function updateAgentAction(id: string, input: unknown): Promise<{ ok: false; error: string }> {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return { ok: false, error: "Agent not found." };
  try {
    if (agentsApiConfigured()) await updateRemoteAgent(ownerId, id, input, await agentRequestHost());
    else await updateAgent(await getAgentDefinitionStore(), ownerId, id, input);
  } catch (error) {
    return failure(error) as { ok: false; error: string };
  }
  refresh(id);
  redirect(`/agents/my/${id}`);
}

export async function pauseAgentAction(id: string): Promise<ActionResult> {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return { ok: false, error: "Agent not found." };
  try {
    if (agentsApiConfigured()) await pauseRemoteAgent(ownerId, id, await agentRequestHost());
    else await pauseAgent(await getAgentDefinitionStore(), ownerId, id);
  } catch (error) {
    return failure(error);
  }
  refresh(id);
  return { ok: true };
}

export async function resumeAgentAction(id: string): Promise<ActionResult> {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return { ok: false, error: "Agent not found." };
  try {
    if (agentsApiConfigured()) await resumeRemoteAgent(ownerId, id, await agentRequestHost());
    else await resumeAgent(await getAgentDefinitionStore(), ownerId, id);
  } catch (error) {
    return failure(error);
  }
  refresh(id);
  return { ok: true };
}

export async function requestAgentRunAction(id: string): Promise<ActionResult> {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return { ok: false, error: "Agent not found." };
  try {
    if (agentsApiConfigured()) {
      await runRemoteAgent(ownerId, id, await agentRequestHost());
      refresh(id);
      return { ok: true };
    }
    const store = await getAgentDefinitionStore();
    if (process.env.AGENTS_DATABASE_URL?.trim()) {
      const definition = await store.getDefinition(ownerId, id);
      if (!definition) return { ok: false, error: "Agent not found." };
      await executeDefinedAgentRun({
        runId: id,
        agentId: id,
        ownerId,
        template: definition.template,
        instructions: definition.instructions,
        strategyConfig: definition.strategyConfig,
        schedulePreset: definition.schedulePreset,
        compilation: { valid: true, issues: [], query: null },
      });
    } else {
      await requestAgentRun(store, ownerId, id);
    }
  } catch (error) {
    return failure(error);
  }
  refresh(id);
  return { ok: true };
}
