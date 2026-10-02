import { error, json } from "@/lib/api/serialize";
import { AgentFlowError, startPairBuilder } from "@/lib/agents/live/service";
import { normalizeAgentAddress } from "@/lib/agents/live/types";
import { withAgentsApi } from "@/lib/agents/live/api-proxy";

export const dynamic = "force-dynamic";

async function localPOST(req: Request) {
  let body: { baseToken?: unknown; quoteAsset?: unknown; caller?: unknown; suggestionId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return error("Pair Builder expects a JSON body.");
  }
  try {
    return json(
      await startPairBuilder({
        baseToken: String(body.baseToken ?? ""),
        quoteAsset: String(body.quoteAsset ?? ""),
        caller: typeof body.caller === "string" ? normalizeAgentAddress(body.caller) : null,
        suggestionId: typeof body.suggestionId === "string" ? body.suggestionId : null,
      }),
    );
  } catch (err) {
    if (err instanceof AgentFlowError) return error(err.message, err.status);
    console.error("[pairfi-agents]", err instanceof Error ? err.name : "error");
    return error("Pair Builder is unavailable.", 503, undefined, "AGENTS_UNAVAILABLE");
  }
}

export const POST = withAgentsApi(localPOST);
