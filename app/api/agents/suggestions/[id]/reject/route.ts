import { adminRoute } from "@/lib/admin/route";
import { error, json } from "@/lib/api/serialize";
import { AgentFlowError, reviewProposal } from "@/lib/agents/live/service";
import { withNativeApi } from "@/lib/native-api";

export const dynamic = "force-dynamic";

const localPOST = adminRoute(["SUPER_ADMIN", "ASSET_MANAGER"], async (admin, req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  let reason: string | undefined;
  try {
    const body = (await req.json()) as { reason?: unknown };
    if (typeof body.reason === "string") reason = body.reason;
  } catch {
    reason = undefined;
  }
  try {
    return json(await reviewProposal(decodeURIComponent(id), "reject", admin.wallet, reason));
  } catch (err) {
    if (err instanceof AgentFlowError) return error(err.message, err.status);
    console.error("[pairfi-agents]", err instanceof Error ? err.name : "error");
    return error("Pair Builder is unavailable.", 503, undefined, "AGENTS_UNAVAILABLE");
  }
});

export const POST = withNativeApi(localPOST);
