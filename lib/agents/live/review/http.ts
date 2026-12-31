import type { ReviewPrincipal } from "@/lib/agents/live/review/authority";
import { ReviewError, type ActionIdentity, type EvidencePacket, type ReviewQueueState } from "@/lib/agents/live/review/types";
import {
  approveProposal,
  getProposalDetail,
  legacyDecision,
  listCreatorPackets,
  listReviewQueue,
  openHandoff,
  rejectProposal,
  revalidateProposal,
  reviewDeps,
  submitProposal,
  type QueueView,
  type Readiness,
  type ReviewDeps,
  type SubmitInput,
} from "@/lib/agents/live/review/service";

export type ReviewOperation = "queue" | "detail" | "revalidate" | "approve" | "reject" | "handoff" | "submit" | "creator" | "legacy-approve" | "legacy-reject";

/** Operation and resource identity derived from the URL. Ids are URL-decoded exactly once. */
export function reviewOperation(method: string, pathname: string): { operation: ReviewOperation; proposalId: string | null } | null {
  if (method === "GET" && pathname === "/api/agents/review/proposals") return { operation: "queue", proposalId: null };
  if (method === "GET" && pathname === "/api/agents/creator/proposals") return { operation: "creator", proposalId: null };
  if (method === "POST" && pathname === "/api/agents/proposals") return { operation: "submit", proposalId: null };
  const detail = pathname.match(/^\/api\/agents\/proposals\/([^/]+)$/);
  if (method === "GET" && detail) return { operation: "detail", proposalId: decodeOnce(detail[1]) };
  const action = pathname.match(/^\/api\/agents\/proposals\/([^/]+)\/(revalidate|approve|reject|handoff)$/);
  if (method === "POST" && action) return { operation: action[2] as ReviewOperation, proposalId: decodeOnce(action[1]) };
  const legacy = pathname.match(/^\/api\/agents\/suggestions\/([^/]+)\/(approve|reject)$/);
  if (method === "POST" && legacy) return { operation: legacy[2] === "approve" ? "legacy-approve" : "legacy-reject", proposalId: decodeOnce(legacy[1]) };
  return null;
}

function decodeOnce(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new ReviewError("Invalid proposal id.", 400, "INVALID_INPUT");
  }
}

export const REVIEWER_OPERATIONS: ReadonlySet<ReviewOperation> = new Set(["queue", "approve", "reject", "legacy-approve", "legacy-reject"]);

function int(value: string | null): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Shared request handler for the Next routes and the Agents service. Returns null when the path is not a review path. */
export async function handleReviewRequest(method: string, url: URL, body: unknown, principal: ReviewPrincipal, deps?: ReviewDeps): Promise<{ status: number; body: unknown } | null> {
  let op: ReturnType<typeof reviewOperation>;
  try {
    op = reviewOperation(method, url.pathname);
  } catch (err) {
    return errorResult(err);
  }
  if (!op) return null;
  try {
    const d = deps ?? reviewDeps();
    const payload = record(body);
    const id = op.proposalId ?? "";
    switch (op.operation) {
      case "queue": {
        const q = url.searchParams;
        return { status: 200, body: await listReviewQueue(d, principal, {
          view: (q.get("view") ?? undefined) as QueueView | undefined,
          decision: (q.get("state") ?? undefined) as ReviewQueueState | undefined,
          readiness: (q.get("readiness") ?? undefined) as Readiness | undefined,
          category: q.get("category") ?? undefined,
          sourceAgent: q.get("agent") ?? undefined,
          chainId: int(q.get("chainId")) ?? undefined,
          creator: q.get("creator") ?? undefined,
          search: q.get("q") ?? undefined,
          limit: int(q.get("limit")) ?? undefined,
          cursor: q.get("cursor"),
        }) };
      }
      case "detail": {
        const raw = url.searchParams.get("revision");
        const revision = raw == null ? null : int(raw);
        if (raw != null && revision == null) throw new ReviewError("Invalid revision.", 400, "INVALID_INPUT");
        return { status: 200, body: await getProposalDetail(d, principal, id, revision) };
      }
      case "revalidate":
        return { status: 200, body: await revalidateProposal(d, principal, id, payload) };
      case "approve":
        return { status: 200, body: await approveProposal(d, principal, id, payload) };
      case "reject":
        return { status: 200, body: await rejectProposal(d, principal, id, payload) };
      case "legacy-approve":
      case "legacy-reject":
        return { status: 200, body: await legacyDecision(d, principal, id, op.operation === "legacy-approve" ? "approve" : "reject", payload) };
      case "handoff":
        return { status: 200, body: await openHandoff(d, principal, id, {
          revision: typeof payload.revision === "number" ? payload.revision : null,
          chainId: typeof payload.chainId === "number" ? payload.chainId : null,
          baseToken: typeof payload.baseToken === "string" ? payload.baseToken : null,
          quoteAsset: typeof payload.quoteAsset === "string" ? payload.quoteAsset : null,
          seedAmountRaw: typeof payload.seedAmountRaw === "string" ? payload.seedAmountRaw : null,
          wallet: typeof payload.wallet === "string" ? payload.wallet : null,
        }) };
      case "creator":
        return { status: 200, body: { packets: await listCreatorPackets(d, principal) } };
      case "submit": {
        const input: SubmitInput = {
          sourceType: payload.sourceType === "PRIVATE_SCHEDULED" || payload.sourceType === "MANUAL_BUILDER" ? payload.sourceType : "PUBLIC_SCOUT",
          definitionId: typeof payload.definitionId === "string" ? payload.definitionId : null,
          runId: typeof payload.runId === "string" ? payload.runId : null,
          suggestionId: typeof payload.suggestionId === "string" ? payload.suggestionId : null,
          proposerWallet: typeof payload.proposerWallet === "string" ? payload.proposerWallet : null,
          baseSymbol: typeof payload.baseSymbol === "string" && payload.baseSymbol.trim() ? payload.baseSymbol.trim().slice(0, 32) : "Symbol unavailable",
          quoteSymbol: typeof payload.quoteSymbol === "string" && payload.quoteSymbol.trim() ? payload.quoteSymbol.trim().slice(0, 32) : "Symbol unavailable",
          category: payload.category === "stock_related" ? "stock_related" : "other",
          action: record(payload.action) as unknown as ActionIdentity,
          evidence: record(payload.evidence) as unknown as EvidencePacket,
          suggestionExpiresAt: typeof payload.suggestionExpiresAt === "string" ? payload.suggestionExpiresAt : null,
          shareWithReviewers: payload.shareWithReviewers === true,
        };
        if (!input.action || typeof input.action.baseToken !== "string" || typeof input.action.quoteAsset !== "string") throw new ReviewError("Action identity is required.", 400, "INVALID_INPUT");
        return { status: 200, body: await submitProposal(d, principal, input) };
      }
    }
  } catch (err) {
    return errorResult(err);
  }
}

export function errorResult(err: unknown): { status: number; body: unknown } {
  if (err instanceof ReviewError) return { status: err.status, body: { error: err.message, code: err.code, ...(err.state === undefined ? {} : { state: err.state }) } };
  console.error("[pairfi-agents-review]", err instanceof Error ? err.name : "error");
  return { status: 503, body: { error: "Agents review is temporarily unavailable.", code: "REVIEW_UNAVAILABLE" } };
}
