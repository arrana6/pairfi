import { agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { agentsApiConfigured, callAgentsApi } from "@/lib/agents/live/api-proxy";
import { readNotification } from "@/lib/agents/runtime/notifications";
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Sign in required." }, 401);
  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  if (typeof body?.read !== "boolean") return agentJson({ error: "read must be a boolean." }, 400);
  if (agentsApiConfigured()) {
    const result = await callAgentsApi({ method: "PATCH", path: `/api/agents/notifications/${encodeURIComponent(id)}`, body, ownerId, previewHost: await agentRequestHost() });
    return agentJson(result.body, result.status);
  }
  return await readNotification(ownerId, id, body.read) ? agentJson({ ok: true }) : agentJson({ error: "Notification not found." }, 404);
}
