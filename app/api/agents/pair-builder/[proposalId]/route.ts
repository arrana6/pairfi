import { error, json } from "@/lib/api/serialize";
import { AgentFlowError, getPairBuilder } from "@/lib/agents/live/service";
import { normalizeAgentAddress } from "@/lib/agents/live/types";
import { withAgentsApi } from "@/lib/agents/live/api-proxy";

export const dynamic = "force-dynamic";

async function localGET(req: Request, ctx: { params: Promise<{ proposalId: string }> }) {
  const { proposalId } = await ctx.params;
  const caller = normalizeAgentAddress(new URL(req.url).searchParams.get("caller"));
  try {
    const proposal = await getPairBuilder(proposalId, caller);
    if (!proposal) return error("Proposal not found.", 404);
    return json(proposal);
  } catch (err) {
    if (err instanceof AgentFlowError) return error(err.message, err.status);
    console.error("[pairfi-agents]", err instanceof Error ? err.name : "error");
    return error("Pair Builder is unavailable.", 503, undefined, "AGENTS_UNAVAILABLE");
  }
}

export const GET = withAgentsApi(localGET);
