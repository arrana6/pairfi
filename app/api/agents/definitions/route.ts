import { agentFailure, agentJson } from "@/app/api/agents/application-response";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { createAgent } from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";
import { agentsApiConfigured } from "@/lib/agents/live/api-proxy";
import { createRemoteAgent, loadMyAgentCards } from "@/lib/agents/live/application-proxy";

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

export async function POST(req: Request) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return agentJson({ error: "Sign in required." }, 401);
  try {
    const draft = await req.json().catch(() => ({}));
    const host = await agentRequestHost();
    const agent = agentsApiConfigured()
      ? await createRemoteAgent(ownerId, draft, host)
      : await createAgent(await getAgentDefinitionStore(), { ...(draft && typeof draft === "object" ? draft : {}), ownerId });
    return agentJson({ ownerId, agent });
  } catch (error) {
    return agentFailure(error);
  }
}
