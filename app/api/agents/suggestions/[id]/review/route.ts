import { error, json } from "@/lib/api/serialize";
import { AgentFlowError, reviewSuggestion } from "@/lib/agents/live/service";
import { normalizeAgentAddress } from "@/lib/agents/live/types";
import { withAgentsApi } from "@/lib/agents/live/api-proxy";

export const dynamic = "force-dynamic";

async function localPOST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const caller = await readCaller(req);
  try {
    return json(await reviewSuggestion(decodeURIComponent(id), caller));
  } catch (err) {
    if (err instanceof AgentFlowError) return error(err.message, err.status);
    console.error("[pairfi-agents]", err instanceof Error ? err.name : "error");
    return error("Pair Builder is unavailable.", 503, undefined, "AGENTS_UNAVAILABLE");
  }
}

async function readCaller(req: Request): Promise<string | null> {
  try {
    const body = (await req.json()) as { caller?: unknown };
    return typeof body.caller === "string" ? normalizeAgentAddress(body.caller) : null;
  } catch {
    return null;
  }
}

export const POST = withAgentsApi(localPOST);
