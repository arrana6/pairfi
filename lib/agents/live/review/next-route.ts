import { AdminAuthError, getAdmin } from "@/lib/admin/auth";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentsApiConfigured, proxyAgentsApi } from "@/lib/agents/live/api-proxy";
import { reviewerAuthFailure, reviewerFromAdmin, type ReviewerContext } from "@/lib/agents/live/review/authority";
import { createReviewRoute } from "@/lib/agents/live/review/route-core";

/** Live session + on-chain role check on every request. No admin session is null (not an error); outages fail closed. */
async function resolveReviewer(req: Request): Promise<ReviewerContext | null> {
  try {
    const admin = await getAdmin(req);
    return admin ? reviewerFromAdmin(admin, new Date()) : null;
  } catch (err) {
    if (err instanceof AdminAuthError) throw reviewerAuthFailure(err.status, err.code);
    throw reviewerAuthFailure(503, undefined);
  }
}

/** Next route for the Agents review journey. The browser never chooses reviewer wallet, roles or creator wallets. */
export function reviewRoute() {
  return createReviewRoute({
    resolveReviewer,
    readOwnerId: readAgentOwnerId,
    agentsConfigured: agentsApiConfigured,
    proxy: proxyAgentsApi,
    serviceToken: () => process.env.PAIRFI_AGENTS_API_TOKEN ?? "",
  });
}
