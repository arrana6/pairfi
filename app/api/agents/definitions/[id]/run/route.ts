import { agentFailure, agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { requestAgentRun } from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";
import { agentsApiConfigured } from "@/lib/agents/live/api-proxy";
import { runRemoteAgent } from "@/lib/agents/live/application-proxy";
import { executeDefinedAgentRun } from "@/lib/agents/strategy/defined-run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Owner is required." }, 400);
  const { id } = await ctx.params;
  try {
    const agentId = decodeURIComponent(id);
    if (agentsApiConfigured()) {
      const run = await runRemoteAgent(ownerId, agentId, await agentRequestHost());
      return agentJson({ ownerId, run, chainWrite: false });
    }
    const store = await getAgentDefinitionStore();
    if (process.env.AGENTS_DATABASE_URL?.trim()) {
      const definition = await store.getDefinition(ownerId, agentId);
      if (!definition) return agentJson({ error: "Agent not found." }, 404);
      const run = await executeDefinedAgentRun({
        runId: agentId,
        agentId,
        ownerId,
        template: definition.template,
        instructions: definition.instructions,
        strategyConfig: definition.strategyConfig,
        schedulePreset: definition.schedulePreset,
        compilation: { valid: true, issues: [], query: null },
      });
      return agentJson({ ownerId, run, chainWrite: false });
    }
    const run = await requestAgentRun(store, ownerId, agentId);
    return agentJson({ ownerId, run, chainWrite: false });
  } catch (error) {
    return agentFailure(error);
  }
}
