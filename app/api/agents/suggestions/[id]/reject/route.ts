import { adminRoute } from "@/lib/admin/route";
import { agentsApiConfigured, proxyAgentsApi } from "@/lib/agents/live/api-proxy";
import { legacyProxyOptions } from "@/lib/agents/live/review/legacy-route";
import { reviewRoute } from "@/lib/agents/live/review/next-route";

export const dynamic = "force-dynamic";

/**
 * Legacy compatibility route. `[id]` is the proposal ID (URL-decoded once), never a suggestion ID.
 * It uses the same authenticated, versioned decision service; missing preconditions return 428.
 * A decision changes workflow state only and never signs or submits a transaction.
 */
const review = reviewRoute();

const localPOST = adminRoute(["SUPER_ADMIN", "ASSET_MANAGER"], async (admin, req, ctx: { params: Promise<{ id: string }> }) => {
  await ctx.params;
  if (agentsApiConfigured()) return proxyAgentsApi(req, legacyProxyOptions(req, admin));
  return review(req);
});

export const POST = localPOST;
