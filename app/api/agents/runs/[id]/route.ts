import { agentFailure, agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadAgentRun } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Owner is required." }, 400);
  const { id } = await ctx.params;
  try {
    const found = await loadAgentRun(ownerId, decodeURIComponent(id), await agentRequestHost());
    return found ? agentJson({ ownerId, ...found }) : agentJson({ error: "Run not found." }, 404);
  } catch (error) {
    return agentFailure(error);
  }
}
