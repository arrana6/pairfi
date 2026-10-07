import { agentFailure, agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadAgentRuns } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Owner is required." }, 400);
  const agentId = new URL(req.url).searchParams.get("agentId") ?? "";
  if (!agentId) return agentJson({ error: "Agent is required." }, 400);
  try {
    return agentJson({ ownerId, runs: await loadAgentRuns(ownerId, agentId, await agentRequestHost()) });
  } catch (error) {
    return agentFailure(error);
  }
}
