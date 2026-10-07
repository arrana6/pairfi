import { agentFailure, agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadMyAgentDetail } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Owner is required." }, 400);
  const { id } = await ctx.params;
  try {
    const agent = await loadMyAgentDetail(ownerId, decodeURIComponent(id), await agentRequestHost());
    return agent ? agentJson({ ownerId, agent }) : agentJson({ error: "Agent not found." }, 404);
  } catch (error) {
    return agentFailure(error);
  }
}
