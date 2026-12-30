import { randomUUID } from "node:crypto";
import { signReviewerContext, type ReviewerContext, type ReviewPrincipal } from "@/lib/agents/live/review/authority";
import { errorResult, handleReviewRequest, REVIEWER_OPERATIONS, reviewOperation } from "@/lib/agents/live/review/http";
import type { ReviewDeps } from "@/lib/agents/live/review/service";
import { ReviewError } from "@/lib/agents/live/review/types";

const NO_STORE = { "content-type": "application/json", "cache-control": "no-store" };

function respond(result: { status: number; body: unknown }) {
  return new Response(JSON.stringify(result.body), { status: result.status, headers: NO_STORE });
}

/** Serialized origin (scheme://host[:port]) of a header value, or null when it is not exactly an origin. */
function exactOrigin(raw: string | null): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value || value === "null") return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    // An Origin header carries no path, query, fragment or credentials; anything else is malformed.
    return parsed.origin === value ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** Trusted origin: exactly the request URL origin (same rule as app/api/auth/session). Forwarded headers are not trusted. */
export function trustedOrigin(req: Request): string | null {
  try { return new URL(req.url).origin; } catch { return null; }
}

/** CSRF for browser mutations: Origin must be present, well formed and exactly equal (scheme, host, port) to a trusted origin.
 * Missing or malformed Origin blocks; Sec-Fetch-Site is never a substitute. */
export function isTrustedSameOrigin(req: Request): boolean {
  const origin = exactOrigin(req.headers.get("origin"));
  if (!origin) return false;
  const trusted = trustedOrigin(req);
  return trusted != null && origin === trusted;
}

export type ReviewRouteDeps = {
  /** Live session + on-chain role check. Returns null when there is no admin session; throws ReviewError on failures/outages. */
  resolveReviewer: (req: Request) => Promise<ReviewerContext | null>;
  /** Authenticated Agent owner account (SIWE/Privy) or null. */
  readOwnerId: () => Promise<string | null>;
  agentsConfigured: () => boolean;
  proxy: (req: Request, opts: { ownerId: string | null; reviewerContext: string | undefined; requestId: string }) => Promise<Response>;
  serviceToken: () => string;
  /** Test seam only; production uses the default review deps. */
  reviewDeps?: ReviewDeps;
  now?: () => Date;
  requestId?: () => string;
};

export function createReviewRoute(deps: ReviewRouteDeps) {
  return async (req: Request): Promise<Response> => {
    try {
      const url = new URL(req.url);
      const op = reviewOperation(req.method, url.pathname);
      if (!op) return respond({ status: 404, body: { error: "Not found.", code: "NOT_FOUND" } });
      if (req.method !== "GET" && !isTrustedSameOrigin(req)) throw new ReviewError("Cross-site request refused.", 403, "CSRF");
      const ownerId = await deps.readOwnerId();
      const reviewerOnly = REVIEWER_OPERATIONS.has(op.operation);
      let reviewer: ReviewerContext | null;
      try {
        reviewer = await deps.resolveReviewer(req);
      } catch (err) {
        // Reviewer-only operations fail closed (401/403/503). An authenticated Agent owner is not blocked from
        // their own owner operations by an unrelated admin-session or role-read failure; they continue without
        // reviewer authority, so nothing beyond owner visibility is granted.
        if (reviewerOnly || !ownerId) throw err;
        reviewer = null;
      }
      if (reviewerOnly && !reviewer) throw new ReviewError("Admin reviewer session required.", 401, "SESSION_REQUIRED");
      const requestId = deps.requestId?.() ?? randomUUID();
      if (deps.agentsConfigured()) {
        const context = reviewer ? signReviewerContext(reviewer, { proposalId: op.proposalId, operation: op.operation, requestId }, deps.serviceToken(), deps.now?.() ?? new Date()) : undefined;
        return deps.proxy(req, { ownerId, reviewerContext: context, requestId });
      }
      const principal: ReviewPrincipal = { requestId, ownerId, reviewer, verifiedWallets: [] };
      let body: unknown = undefined;
      if (req.method !== "GET") {
        try { body = await req.json(); } catch { throw new ReviewError("Invalid JSON.", 400, "INVALID_INPUT"); }
      }
      const result = await handleReviewRequest(req.method, url, body, principal, deps.reviewDeps);
      return respond(result ?? { status: 404, body: { error: "Not found.", code: "NOT_FOUND" } });
    } catch (err) {
      return respond(errorResult(err));
    }
  };
}
