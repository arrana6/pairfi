import { adminRoute } from "@/lib/admin/route";
import { error, json } from "@/lib/api/serialize";
import { agentsApiConfigured, proxyAgentsApi } from "@/lib/agents/live/api-proxy";
import { AgentFlowError, reviewProposal } from "@/lib/agents/live/service";

export const dynamic = "force-dynamic";

const localPOST = adminRoute(["SUPER_ADMIN", "ASSET_MANAGER"], async (admin, req, ctx: { params: Promise<{ id: string }> }) => {
  if (agentsApiConfigured()) return proxyAgentsApi(req, { adminWallet: admin.wallet });
  const { id } = await ctx.params;
  try {
    return json(await reviewProposal(decodeURIComponent(id), "approve", admin.wallet));
  } catch (err) {
    if (err instanceof AgentFlowError) return error(err.message, err.status);
    console.error("[pairfi-agents]", err instanceof Error ? err.name : "error");
    return error("Pair Builder is unavailable.", 503, undefined, "AGENTS_UNAVAILABLE");
  }
});

export const POST = localPOST;
