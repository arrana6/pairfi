import { randomUUID } from "node:crypto";
import type { AdminIdentity } from "@/lib/admin/auth";
import { reviewerFromAdmin, signReviewerContext } from "@/lib/agents/live/review/authority";
import { reviewOperation } from "@/lib/agents/live/review/http";

/** Proxy options for the legacy decision routes: the same signed, request-bound reviewer context. */
export function legacyProxyOptions(req: Request, admin: AdminIdentity) {
  const op = reviewOperation(req.method, new URL(req.url).pathname);
  const requestId = randomUUID();
  const reviewerContext = signReviewerContext(reviewerFromAdmin(admin, new Date()), { proposalId: op?.proposalId ?? null, operation: op?.operation ?? "unknown", requestId }, process.env.PAIRFI_AGENTS_API_TOKEN ?? "", new Date());
  return { reviewerContext, requestId };
}
