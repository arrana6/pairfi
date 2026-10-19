import { randomUUID } from "node:crypto";
import { AdminAuthError, getAdmin } from "@/lib/admin/auth";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentsApiConfigured, proxyAgentsApi } from "@/lib/agents/live/api-proxy";
import { reviewerAuthFailure, reviewerFromAdmin, signReviewerContext, type ReviewerContext, type ReviewPrincipal } from "@/lib/agents/live/review/authority";
import { errorResult, handleReviewRequest, REVIEWER_OPERATIONS, reviewOperation } from "@/lib/agents/live/review/http";
import { ReviewError } from "@/lib/agents/live/review/types";

const NO_STORE = { "content-type": "application/json", "cache-control": "no-store" };

function respond(result: { status: number; body: unknown }) {
  return new Response(JSON.stringify(result.body), { status: result.status, headers: NO_STORE });
}

/** Mutations require same-origin requests (CSRF). */
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    return false;
  }
}

/** Live session + on-chain role check on every request. Outages fail closed. */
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
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    try {
      const op = reviewOperation(req.method, url.pathname);
      if (!op) return respond({ status: 404, body: { error: "Not found.", code: "NOT_FOUND" } });
      if (req.method !== "GET" && !sameOrigin(req)) throw new ReviewError("Cross-site request refused.", 403, "CSRF");
      const reviewer = await resolveReviewer(req);
      if (REVIEWER_OPERATIONS.has(op.operation) && !reviewer) throw new ReviewError("Admin reviewer session required.", 401, "SESSION_REQUIRED");
      const ownerId = await readAgentOwnerId();
      const requestId = randomUUID();
      if (agentsApiConfigured()) {
        const context = reviewer ? signReviewerContext(reviewer, { proposalId: op.proposalId, operation: op.operation, requestId }, process.env.PAIRFI_AGENTS_API_TOKEN ?? "", new Date()) : undefined;
        return proxyAgentsApi(req, { ownerId, reviewerContext: context, requestId });
      }
      const principal: ReviewPrincipal = { requestId, ownerId, reviewer, verifiedWallets: [] };
      let body: unknown = undefined;
      if (req.method !== "GET") {
        try { body = await req.json(); } catch { throw new ReviewError("Invalid JSON.", 400, "INVALID_INPUT"); }
      }
      const result = await handleReviewRequest(req.method, url, body, principal);
      return respond(result ?? { status: 404, body: { error: "Not found.", code: "NOT_FOUND" } });
    } catch (err) {
      return respond(errorResult(err));
    }
  };
}
