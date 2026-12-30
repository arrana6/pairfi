import { agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { recordOwnerFeedback } from "@/lib/agents/feedback";
import { agentsApiConfigured, callAgentsApi } from "@/lib/agents/live/api-proxy";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Sign in required." }, 401);
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const payload = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const agentId = decodeURIComponent(id);
  if (agentsApiConfigured()) {
    const result = await callAgentsApi({
      method: "POST",
      path: `/api/agents/my/${encodeURIComponent(agentId)}/feedback`,
      body: { suggestionId: payload.suggestionId, action: payload.action },
      ownerId,
      previewHost: await agentRequestHost(),
    });
    return agentJson(result.body, result.status);
  }
  const result = await recordOwnerFeedback(ownerId, agentId, payload);
  return agentJson(result.body, result.status);
}
