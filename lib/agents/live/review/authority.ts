import { createHmac, timingSafeEqual } from "node:crypto";
import { digestOf } from "@/lib/agents/live/review/digest";
import { NATIVE_REVIEW_CHAIN_ID } from "@/lib/agents/live/review/policy";
import { ReviewError } from "@/lib/agents/live/review/types";

/** Server-derived reviewer context. The browser can never choose these fields. */
export type ReviewerContext = {
  wallet: string;
  superAdmin: boolean;
  assetManager: boolean;
  sessionRef: string;
  authority: { chainId: number; source: "ProtocolAccessManager"; checkedAt: string; blockNumber: string | null };
};

export type ReviewPrincipal = {
  requestId: string;
  /** Authenticated agent owner account (SIWE/Privy), or null. */
  ownerId: string | null;
  /** Present only after a live on-chain role check for this request. */
  reviewer: ReviewerContext | null;
  /** Creator wallets proven by verified wallet ownership. Never a query/body/header claim. */
  verifiedWallets: string[];
};

export function qualifiesAsReviewer(ctx: ReviewerContext | null): ctx is ReviewerContext {
  return Boolean(ctx && ctx.authority.chainId === NATIVE_REVIEW_CHAIN_ID && (ctx.superAdmin || ctx.assetManager));
}

/** Map a live-verified admin identity to a reviewer context. Only SUPER_ADMIN and ASSET_MANAGER qualify. */
export function reviewerFromAdmin(admin: { wallet: string; sessionId: string; onChainRoles: Record<string, boolean> }, checkedAt: Date): ReviewerContext {
  return {
    wallet: admin.wallet.toLowerCase(),
    superAdmin: admin.onChainRoles.DEFAULT_ADMIN_ROLE === true,
    assetManager: admin.onChainRoles.ASSET_MANAGER_ROLE === true,
    sessionRef: digestOf({ session: admin.sessionId }).slice(0, 23),
    authority: { chainId: NATIVE_REVIEW_CHAIN_ID, source: "ProtocolAccessManager", checkedAt: checkedAt.toISOString(), blockNumber: null },
  };
}

export type ContextBinding = { proposalId: string | null; operation: string; requestId: string };
const CONTEXT_TTL_MS = 30_000;

function contextKey(serviceToken: string): Buffer {
  return createHmac("sha256", "pairfi-review-context-v1").update(serviceToken).digest();
}

/** Bind the reviewer context to one proposal, operation and request for the server-to-server hop. */
export function signReviewerContext(ctx: ReviewerContext, binding: ContextBinding, serviceToken: string, now: Date): string {
  if (serviceToken.length < 32) throw new ReviewError("Agents service token is not configured.", 503, "AGENTS_API_NOT_CONFIGURED");
  const payload = Buffer.from(JSON.stringify({ ctx, binding, iat: now.getTime() })).toString("base64url");
  const mac = createHmac("sha256", contextKey(serviceToken)).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

export function verifyReviewerContext(header: string, binding: ContextBinding, serviceToken: string, now: Date): ReviewerContext {
  const [payload, mac] = header.split(".");
  if (!payload || !mac || serviceToken.length < 32) throw new ReviewError("Reviewer session is required.", 401, "REVIEWER_CONTEXT_REQUIRED");
  const expected = createHmac("sha256", contextKey(serviceToken)).update(payload).digest();
  const got = Buffer.from(mac, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) throw new ReviewError("Reviewer session is invalid.", 401, "REVIEWER_CONTEXT_INVALID");
  let parsed: { ctx: ReviewerContext; binding: ContextBinding; iat: number };
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw new ReviewError("Reviewer session is invalid.", 401, "REVIEWER_CONTEXT_INVALID");
  }
  if (now.getTime() - parsed.iat > CONTEXT_TTL_MS || parsed.iat - now.getTime() > 5_000) throw new ReviewError("Reviewer session expired.", 401, "REVIEWER_CONTEXT_EXPIRED");
  if (parsed.binding.proposalId !== binding.proposalId || parsed.binding.operation !== binding.operation || parsed.binding.requestId !== binding.requestId) {
    throw new ReviewError("Reviewer context is bound to a different request.", 403, "REVIEWER_CONTEXT_MISMATCH");
  }
  if (!qualifiesAsReviewer(parsed.ctx)) throw new ReviewError("Requires SUPER_ADMIN or ASSET_MANAGER on chain 46630.", 403, "REVIEWER_ROLE_REQUIRED");
  return parsed.ctx;
}

/** Maps live admin authentication failures. Outages are 503, never an empty queue. */
export function reviewerAuthFailure(status: number, code: string | undefined): ReviewError {
  if (status === 401) return new ReviewError("Sign in with an admin wallet to review proposals.", 401, code === "EXPIRED_SESSION" ? "SESSION_EXPIRED" : "SESSION_REQUIRED");
  if (status === 403) return new ReviewError("Requires SUPER_ADMIN or ASSET_MANAGER on chain 46630.", 403, "REVIEWER_ROLE_REQUIRED");
  return new ReviewError("Reviewer authority is unavailable. Retry when chain 46630 role reads recover.", 503, "REVIEWER_AUTHORITY_UNAVAILABLE");
}
