import type { SECONDARY_PAIR_METHOD } from "@/lib/agents/live/builder/strategy";
/**
 * Human review journey records (P1-07). Application workflow state only.
 * A decision here never signs, approves an ERC-20 allowance, submits a transaction,
 * grants a protocol role, or removes the hosted trading lock.
 */

export const REVIEW_DECISIONS = ["PENDING", "APPROVED", "REJECTED"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

/** Queue-facing lifecycle. EXPIRED and INVALIDATED are derived or persisted terminal/blocked states. */
export const REVIEW_QUEUE_STATES = ["PENDING", "APPROVED", "REJECTED", "EXPIRED", "INVALIDATED"] as const;
export type ReviewQueueState = (typeof REVIEW_QUEUE_STATES)[number];

export const LIFECYCLES = [
  "PROPOSED",
  "AWAITING_APPROVAL",
  "ELIGIBILITY_CHECKED",
  "AWAITING_CREATOR",
  "REJECTED",
  "EXPIRED",
  "SUPERSEDED",
  "CREATED",
  "PAIR_ALREADY_EXISTS",
] as const;
export type Lifecycle = (typeof LIFECYCLES)[number];

export type SourceType = "PUBLIC_SCOUT" | "MANUAL_BUILDER" | "PRIVATE_SCHEDULED";
export type ActionKind = "PAIRFI_SECONDARY_PAIR" | "EXTERNAL_POOL" | "ROUTED" | "UNKNOWN";
export type Capability = "SUPPORTED" | "UNSUPPORTED_CREATION_GATEWAY";
export type ApprovalPolicyMode = "HUMAN_REVIEW" | "AUTO_APPROVE";
export type CheckState = "pass" | "fail" | "unavailable";

export type ReviewCheck = { id: string; label: string; state: CheckState; detail: string; source: string | null };

export type ExternalSubject = {
  chainId: number;
  venueId: string;
  poolId: string;
  assetSide: "base" | "quote";
  window: string;
};

/** Exact action identity. Symbols are labels only. */
export type ActionIdentity = {
  kind: ActionKind;
  chainId: number;
  deploymentId: string | null;
  factory: string | null;
  method: typeof SECONDARY_PAIR_METHOD | null;
  baseToken: string;
  quoteAsset: string;
  creator: string | null;
  seedAmountRaw: string | null;
  seedDecimals: number | null;
  feeAsset: string | null;
  feeCeilingRaw: string | null;
  external: ExternalSubject | null;
};

export type EvidencePacket = {
  rationale: string[];
  score: number | null;
  confidence: number | null;
  confidenceLabel: string | null;
  observationWindow: string | null;
  missingData: string[];
  sources: { name: string; ref: string; observedAt: string | null; block: string | null }[];
  coverageGaps: string[];
  /** Agent prose is inert evidence. It is rendered as text and never interpreted. */
  notes: string[];
};

export type ProposalRevision = {
  proposalId: string;
  revision: number;
  sourceType: SourceType;
  definitionId: string | null;
  definitionVersion: string | null;
  runId: string | null;
  suggestionId: string | null;
  /** Authenticated proposer/owner account. Null only for public scout proposals. */
  ownerId: string | null;
  proposerWallet: string | null;
  baseSymbol: string;
  quoteSymbol: string;
  category: "stock_related" | "other";
  action: ActionIdentity;
  actionDigest: string;
  capability: Capability;
  capabilityReason: string | null;
  policyVersion: string;
  approvalPolicy: ApprovalPolicyMode;
  evidence: EvidencePacket;
  evidenceDigest: string;
  sharingScope: "REVIEWERS_AND_CREATOR" | "UNKNOWN_LEGACY";
  submittedAt: string | null;
  createdAt: string;
  expiresAt: string;
  sourceExpiresAt: string | null;
  supersedes: number | null;
  supersededBy: number | null;
  /** Review state (mutable only through the CAS decision service). */
  decision: ReviewDecision;
  lifecycle: Lifecycle;
  stateVersion: number;
  reviewerWallet: string | null;
  decidedAt: string | null;
  rejectionReasonCode: string | null;
  rejectionReason: string | null;
  legacy: { autoApproved: boolean; legacyStatus: string | null } | null;
};

export type ProposalRoot = {
  proposalId: string;
  currentRevision: number;
  ownerId: string | null;
  sourceType: SourceType;
  createdAt: string;
};

export type ValidationPurpose = "SUBMISSION" | "DECISION" | "POST_DECISION" | "CREATOR_READINESS" | "REFRESH";

export type ValidationRecord = {
  id: string;
  proposalId: string;
  revision: number;
  actionDigest: string;
  purpose: ValidationPurpose;
  evaluatedCaller: string | null;
  chainId: number | null;
  blockNumber: string | null;
  blockHash: string | null;
  indexCheckpoint: string | null;
  sourceTimes: Record<string, string | null>;
  checkedAt: string;
  validUntil: string;
  structural: ReviewCheck[];
  creator: ReviewCheck[];
  structuralPass: boolean;
  creatorReady: boolean;
  executionGate: "LOCKED" | "PERMITTED" | "UNKNOWN";
  reasons: string[];
  existingPair: { pairId: string } | null;
};

export type ActorKind = "REVIEWER" | "OWNER" | "CREATOR" | "WORKER" | "SYSTEM";

export type AuditEvent = {
  id: string;
  requestId: string;
  proposalId: string;
  revision: number;
  sequence: number;
  actorKind: ActorKind;
  actor: string | null;
  authorization: Record<string, unknown> | null;
  at: string;
  beforeVersion: number | null;
  afterVersion: number | null;
  action: string;
  reason: string | null;
  policyVersion: string | null;
  evidenceDigest: string | null;
  validationId: string | null;
};

export type NotificationChannel = "IN_APP" | "EMAIL";
export type DeliveryState = "PENDING" | "AVAILABLE" | "DELIVERED" | "FAILED" | "UNAVAILABLE" | "CONTACT_PENDING" | "BOUND" | "DONE" | "OBSOLETE";

export type OutboxItem = {
  id: string;
  eventId: string;
  recipientId: string;
  recipientKind: "OWNER" | "CREATOR_ACCOUNT" | "CREATOR_WALLET" | "WORKER";
  channel: NotificationChannel;
  eventType: string;
  proposalId: string;
  revision: number;
  destination: string;
  message: string;
  state: DeliveryState;
  attempts: number;
  leaseUntil: string | null;
  readAt: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
};

export type ExecutionStep = { kind: "ALLOWANCE" | "FACTORY"; spender: string | null; txHash: string | null; state: "PENDING" | "SUBMITTED" | "CONFIRMED" | "FAILED" | "CANCELLED" | "REORGED" };

export type ExecutionAttempt = {
  id: string;
  proposalId: string;
  revision: number;
  actionDigest: string;
  creatorWallet: string;
  chainId: number;
  factory: string | null;
  steps: ExecutionStep[];
  outcome: "UNSIGNED" | "CANCELLED" | "PENDING" | "CONFIRMED_INDEXING" | "CONFIRMED" | "FAILED" | "REORGED" | "UNVERIFIED";
  pairId: string | null;
  history: { at: string; outcome: ExecutionAttempt["outcome"]; detail: string }[];
};

export type IdempotencyRecord = {
  key: string;
  actor: string;
  proposalId: string;
  revision: number;
  operation: string;
  payloadDigest: string;
  response: unknown;
};

export class ReviewError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly state?: unknown) {
    super(message);
    this.name = "ReviewError";
  }
}
