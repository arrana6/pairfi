import { agentFailure, agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { parseResultId } from "@/lib/agents/definitions/private-results";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadMyAgentDetail } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Sign in required." }, 401);
  const { id } = await ctx.params;
  const suggestion = new URL(req.url).searchParams.get("suggestion");
  try {
    const agent = await loadMyAgentDetail(ownerId, decodeURIComponent(id), await agentRequestHost(), {
      suggestionId: parseResultId(suggestion),
      suggestionRequested: suggestion !== null,
      cursor: new URL(req.url).searchParams.get("cursor"),
    });
    return agent ? agentJson({ ownerId, agent }) : agentJson({ error: "Agent not found." }, 404);
  } catch (error) {
    return agentFailure(error);
  }
}
