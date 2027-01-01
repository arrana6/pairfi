import { error, intParam, json } from "@/lib/api/serialize";
import { normalizeAgentAddress } from "@/lib/agents/live/types";
import { AgentFlowError, listSuggestions } from "@/lib/agents/live/service";
import { withAgentsApi } from "@/lib/agents/live/api-proxy";

export const dynamic = "force-dynamic";

async function localGET(req: Request) {
  const url = new URL(req.url);
  const creator = normalizeAgentAddress(url.searchParams.get("creator"));
  if (url.searchParams.get("creator") && !creator) return error("Invalid creator address.");
  try {
    return json(await listSuggestions({ creator, limit: intParam(url.searchParams.get("limit"), 12, 12) }));
  } catch (err) {
    if (err instanceof AgentFlowError) return error(err.message, err.status);
    console.error("[pairfi-agents]", err instanceof Error ? err.name : "error");
    return error("Pair Scout is unavailable.", 503, undefined, "AGENTS_UNAVAILABLE");
  }
}

export const GET = withAgentsApi(localGET);
