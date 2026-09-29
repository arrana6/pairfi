import type { PairCategory, ProposalStatus } from "@/lib/agents/live/types";

export type ApprovalMode = "HUMAN_REVIEW" | "AUTO_APPROVE";

/** V1 reviews every category. Auto-approve may be enabled per category later and still cannot skip chain checks. */
export const V1_APPROVAL_POLICY: Record<PairCategory, ApprovalMode> = {
  stock_related: "HUMAN_REVIEW",
  other: "HUMAN_REVIEW",
};

export type ApprovalDecision = {
  status: ProposalStatus;
  approvalPolicy: ApprovalMode;
  skippedAdminReview: boolean;
  creatorMustSign: true;
};

export function decideApproval(input: {
  eligible: boolean;
  category: PairCategory;
  policy: Record<PairCategory, ApprovalMode>;
  expired: boolean;
}): ApprovalDecision {
  const approvalPolicy = input.policy[input.category] ?? "HUMAN_REVIEW";
  if (input.expired) {
    return { status: "EXPIRED", approvalPolicy, skippedAdminReview: false, creatorMustSign: true };
  }
  if (!input.eligible) {
    return { status: "ELIGIBILITY_CHECKED", approvalPolicy: "HUMAN_REVIEW", skippedAdminReview: false, creatorMustSign: true };
  }
  if (approvalPolicy === "AUTO_APPROVE") {
    return { status: "AWAITING_CREATOR", approvalPolicy, skippedAdminReview: true, creatorMustSign: true };
  }
  return { status: "AWAITING_APPROVAL", approvalPolicy: "HUMAN_REVIEW", skippedAdminReview: false, creatorMustSign: true };
}

export function decideAdminReview(input: { current: ProposalStatus; eligible: boolean; action: "approve" | "reject" }): ProposalStatus {
  if (input.current !== "AWAITING_APPROVAL") throw new Error("Proposal is not awaiting admin review.");
  if (input.action === "reject") return "REJECTED";
  if (!input.eligible) throw new Error("Eligibility checks must pass before approval.");
  return "AWAITING_CREATOR";
}

/** Fresh chain results can move an approved proposal to ready, or take it back off the create path. */
export function displayProposalStatus(stored: ProposalStatus, eligible: boolean, pairObserved: boolean): ProposalStatus {
  if (stored === "REJECTED" || stored === "EXPIRED") return stored;
  if (pairObserved) return "CREATED";
  if (stored === "AWAITING_CREATOR" && eligible) return "READY_TO_CREATE";
  if ((stored === "AWAITING_CREATOR" || stored === "READY_TO_CREATE" || stored === "APPROVED") && !eligible) return "ELIGIBILITY_CHECKED";
  return stored;
}
