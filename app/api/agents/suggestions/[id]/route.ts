import { error, json } from "@/lib/api/serialize";
import { getSuggestion } from "@/lib/agents/live/service";
import { withNativeApi } from "@/lib/native-api";

export const dynamic = "force-dynamic";

async function localGET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const suggestion = await getSuggestion(decodeURIComponent(id));
    if (!suggestion) return error("Suggestion not found.", 404);
    return json(suggestion);
  } catch (err) {
    console.error("[pairfi-agents]", err instanceof Error ? err.name : "error");
    return error("Pair Scout is unavailable.", 503, undefined, "AGENTS_UNAVAILABLE");
  }
}

export const GET = withNativeApi(localGET);
