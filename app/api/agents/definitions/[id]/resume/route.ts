import { agentFailure, agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { resumeAgent } from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";
import { agentsApiConfigured } from "@/lib/agents/live/api-proxy";
import { resumeRemoteAgent } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Owner is required." }, 400);
  const { id } = await ctx.params;
  try {
    const agentId = decodeURIComponent(id);
    const host = await agentRequestHost();
    if (agentsApiConfigured()) {
      const agent = await resumeRemoteAgent(ownerId, agentId, host);
      return agentJson({ ownerId, agent });
    }
    const agent = await resumeAgent(await getAgentDefinitionStore(), ownerId, agentId);
    return agentJson({ ownerId, agent });
  } catch (error) {
    return agentFailure(error);
  }
}
