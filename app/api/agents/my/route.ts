import { agentFailure, agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadMyAgentCards } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Sign in required." }, 401);
  try {
    return agentJson({ ownerId, agents: await loadMyAgentCards(ownerId, await agentRequestHost()) });
  } catch (error) {
    return agentFailure(error);
  }
}
