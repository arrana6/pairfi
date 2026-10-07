import { agentFailure, agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { updateAgent } from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";
import { agentsApiConfigured } from "@/lib/agents/live/api-proxy";
import { updateRemoteAgent } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Owner is required." }, 400);
  const { id } = await ctx.params;
  try {
    const draft = await req.json().catch(() => ({}));
    const agentId = decodeURIComponent(id);
    const host = await agentRequestHost();
    const agent = agentsApiConfigured()
      ? await updateRemoteAgent(ownerId, agentId, draft, host)
      : await updateAgent(await getAgentDefinitionStore(), ownerId, agentId, draft);
    return agentJson({ ownerId, agent });
  } catch (error) {
    return agentFailure(error);
  }
}
