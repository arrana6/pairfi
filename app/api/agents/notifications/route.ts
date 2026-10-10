import { agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { agentsApiConfigured, callAgentsApi } from "@/lib/agents/live/api-proxy";
import { listNotifications } from "@/lib/agents/runtime/notifications";
export const dynamic = "force-dynamic";
export async function GET() {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Sign in required." }, 401);
  if (agentsApiConfigured()) {
    const result = await callAgentsApi({ method: "GET", path: "/api/agents/notifications", ownerId, previewHost: await agentRequestHost() });
    return agentJson(result.body, result.status);
  }
  return agentJson({ notifications: await listNotifications(ownerId) });
}
