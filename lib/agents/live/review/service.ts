import { SECONDARY_PAIR_METHOD } from "@/lib/agents/live/builder/strategy";
import { randomUUID } from "node:crypto";
import { digestOf } from "@/lib/agents/live/review/digest";
import { reviewExecutionGate, type ExecutionGate } from "@/lib/agents/live/review/execution-gate";
import { creatorChecks, DEFAULT_REVIEW_DEPLOYMENT, structuralChecks, unavailableFactsReader, type CreatorFacts, type MarketFacts, type ReviewFactsReader } from "@/lib/agents/live/review/facts";
import { qualifiesAsReviewer, type ReviewPrincipal } from "@/lib/agents/live/review/authority";
import { unreadPairSymbol } from "@/lib/agents/live/types";
import {
  APPROVAL_CONFIRMATION,
  classifyCapability,
  CREATOR_READINESS_MAX_AGE_MS,
  HOSTED_LOCK_MESSAGE,
  isExpired,
  LINK_MISMATCH_MESSAGE,
  normalizeAddress,
  QUEUE_DEFAULT_LIMIT,
  QUEUE_MAX_LIMIT,
  REVIEW_POLICY_VERSION,
  revisionExpiry,
  SELF_REVIEW_MESSAGE,
  STRUCTURAL_MAX_AGE_MS,
  UNSUPPORTED_LABEL,
  validateRejection,
} from "@/lib/agents/live/review/policy";
import { getReviewStore, type ReviewStore, type ReviewTx } from "@/lib/agents/live/review/store";
import {
  ReviewError,
  type ActionIdentity,
  type ApprovalPolicyMode,
  type AuditEvent,
  type EvidencePacket,
  type ExecutionAttempt,
  type OutboxItem,
  type ProposalRevision,
  type ReviewCheck,
  type ReviewQueueState,
  type SourceType,
  type ValidationPurpose,
  type ValidationRecord,
} from "@/lib/agents/live/review/types";

/* ------------------------------------------------------------------ deps */

export interface ReviewOwnershipResolver {
  /** Resolves the exact owned definition -> run -> suggestion chain. Null when not owned or not linked. */
  resolvePrivateSource(input: { ownerId: string; definitionId: string; runId: string; suggestionId: string }): Promise<{
    definitionVersion: string;
    suggestionExpiresAt: string | null;
    scheduledSubmissionShared: boolean;
  } | null>;
  /** Confirms that a suggestion is a public Scout result (not any owner's private result). */
  resolvePublicSuggestion(suggestionId: string): Promise<{ suggestionExpiresAt: string | null } | null>;
}

export interface CreatorAccountResolver {
  /** Account linked to a creator wallet through verified wallet ownership only. */
  accountForWallet(wallet: string): Promise<string | null>;
}

export interface ReviewEmailChannel {
  configured: boolean;
  optedIn(recipientId: string): Promise<boolean>;
  send(item: OutboxItem): Promise<void>;
}

export type ReviewDeps = {
  store: ReviewStore;
  facts: ReviewFactsReader;
  now: () => Date;
  ids: () => string;
  gate: () => ExecutionGate;
  deployment: { chainId: number; factory: string | null };
  ownership: ReviewOwnershipResolver;
  creatorAccounts: CreatorAccountResolver;
  email: ReviewEmailChannel;
};

const noOwnership: ReviewOwnershipResolver = { async resolvePrivateSource() { return null; }, async resolvePublicSuggestion() { return null; } };
const noCreatorAccounts: CreatorAccountResolver = { async accountForWallet() { return null; } };
const noEmail: ReviewEmailChannel = { configured: false, async optedIn() { return false; }, async send() { throw new Error("Email provider is not configured."); } };

let depsOverride: Partial<ReviewDeps> | null = null;

export function setReviewDepsForTests(deps: Partial<ReviewDeps> | null) {
  if (process.env.NODE_ENV === "production") throw new Error("Review dependency test override is refused in production.");
  depsOverride = deps;
}

export function reviewDeps(): ReviewDeps {
  return {
    store: depsOverride?.store ?? getReviewStore(),
    facts: depsOverride?.facts ?? unavailableFactsReader,
    now: depsOverride?.now ?? (() => new Date()),
    ids: depsOverride?.ids ?? randomUUID,
    gate: depsOverride?.gate ?? (() => reviewExecutionGate()),
    deployment: depsOverride?.deployment ?? DEFAULT_REVIEW_DEPLOYMENT,
    ownership: depsOverride?.ownership ?? noOwnership,
    creatorAccounts: depsOverride?.creatorAccounts ?? noCreatorAccounts,
    email: depsOverride?.email ?? noEmail,
  };
}

/* ------------------------------------------------------------- helpers */

type Role = "REVIEWER" | "OWNER" | "CREATOR";

function rolesFor(principal: ReviewPrincipal, ownerId: string | null, rev: ProposalRevision): Set<Role> {
  const roles = new Set<Role>();
  if (principal.ownerId && ownerId && principal.ownerId === ownerId) roles.add("OWNER");
  const shared = rev.submittedAt != null && rev.sharingScope === "REVIEWERS_AND_CREATOR";
  if (shared && qualifiesAsReviewer(principal.reviewer)) roles.add("REVIEWER");
  const creator = rev.action.creator?.toLowerCase();
  if (shared && creator && principal.verifiedWallets.map((w) => w.toLowerCase()).includes(creator)) roles.add("CREATOR");
  return roles;
}

async function authorize(deps: ReviewDeps, tx: ReviewTx, principal: ReviewPrincipal, proposalId: string, revision: number | null, operation: string) {
  const root = tx.getRoot(proposalId);
  const rev = root ? tx.getRevision(proposalId, revision ?? root.currentRevision) : null;
  const roles = root && rev ? rolesFor(principal, root.ownerId, rev) : new Set<Role>();
  if (!root || !rev || roles.size === 0) {
    await deps.store.logSecurity({ at: deps.now().toISOString(), actor: principal.reviewer?.wallet ?? principal.ownerId, action: operation, target: proposalId, outcome: "NOT_VISIBLE" });
    throw new ReviewError("Proposal not found.", 404, "NOT_FOUND");
  }
  return { root, rev, roles };
}

function event(deps: ReviewDeps, input: Omit<AuditEvent, "sequence" | "id" | "at"> & { at?: string }): Omit<AuditEvent, "sequence"> {
  return { id: `evt_${deps.ids()}`, at: input.at ?? deps.now().toISOString(), ...input };
}

function latestValidation(tx: ReviewTx, rev: ProposalRevision): ValidationRecord | null {
  const all = tx.listValidations(rev.proposalId, rev.revision);
  return all.length ? all[all.length - 1] : null;
}

/** Latest principal-bound CREATOR_READINESS validation of this revision, or null. */
function latestCreatorReadiness(tx: ReviewTx, rev: ProposalRevision): ValidationRecord | null {
  const all = tx.listValidations(rev.proposalId, rev.revision).filter((v) => v.purpose === "CREATOR_READINESS");
  return all.length ? all[all.length - 1] : null;
}

/** Latest validation that evaluated creator readiness (never a structural refresh). */
function latestCreatorValidation(tx: ReviewTx, rev: ProposalRevision): ValidationRecord | null {
  const all = tx.listValidations(rev.proposalId, rev.revision).filter((v) => v.purpose === "CREATOR_READINESS" || v.purpose === "POST_DECISION");
  return all.length ? all[all.length - 1] : null;
}

/** The exact creator wallet, only when the authenticated principal has CREATOR visibility and holds it as a verified wallet. */
export function verifiedCreatorWallet(principal: ReviewPrincipal, roles: ReadonlySet<string>, rev: ProposalRevision): string | null {
  const creator = rev.action.creator?.toLowerCase() ?? null;
  if (!creator || !roles.has("CREATOR")) return null;
  return principal.verifiedWallets.some((w) => typeof w === "string" && w.toLowerCase() === creator) ? creator : null;
}

function terminalLifecycle(rev: ProposalRevision) {
  return rev.lifecycle === "REJECTED" || rev.lifecycle === "EXPIRED" || rev.lifecycle === "SUPERSEDED" || rev.lifecycle === "CREATED" || rev.lifecycle === "PAIR_ALREADY_EXISTS";
}

export function queueState(rev: ProposalRevision, latest: ValidationRecord | null, now: Date): ReviewQueueState {
  if (rev.lifecycle === "SUPERSEDED") return "INVALIDATED";
  if (rev.decision === "REJECTED") return "REJECTED";
  if (rev.lifecycle === "CREATED") return "APPROVED";
  if (rev.lifecycle === "PAIR_ALREADY_EXISTS") return "INVALIDATED";
  if (rev.lifecycle === "EXPIRED" || isExpired(rev.expiresAt, now)) return "EXPIRED";
  if (rev.decision === "APPROVED") {
    // A fee above the ceiling, changed configuration or invalid identity blocks the old approval pending resubmission.
    if (latest && latest.structural.some((c) => c.state === "fail" && ["activation-fee", "deployment", "creator-identity", "primary-graduated"].includes(c.id))) return "INVALIDATED";
    return "APPROVED";
  }
  return "PENDING";
}

export type Readiness = "UNSUPPORTED" | "NOT_CHECKED" | "STALE" | "BLOCKED" | "UNAVAILABLE" | "REVIEWABLE" | "LOCKED" | "READY";

/**
 * Readiness is conservative. READY requires a CREATOR_READINESS validation for this exact revision and action digest
 * that is still within its own validity window, was evaluated with execution PERMITTED and passed every check. A later
 * structural refresh neither manufactures READY nor erases a still-valid creator readiness result; an expired one is STALE.
 */
export function readiness(rev: ProposalRevision, latest: ValidationRecord | null, now: Date, creator: ValidationRecord | null = null): Readiness {
  if (rev.capability !== "SUPPORTED") return "UNSUPPORTED";
  if (!latest) return "NOT_CHECKED";
  if (now.getTime() > Date.parse(latest.validUntil)) return "STALE";
  if (latest.structural.some((c) => c.state === "fail")) return "BLOCKED";
  if (!latest.structuralPass) return "UNAVAILABLE";
  if (rev.decision !== "APPROVED") return "REVIEWABLE";
  if (latest.executionGate !== "PERMITTED") return "LOCKED";
  const c = latest.purpose === "CREATOR_READINESS" ? latest : creator;
  if (!c || c.purpose !== "CREATOR_READINESS" || c.proposalId !== rev.proposalId || c.revision !== rev.revision || c.actionDigest !== rev.actionDigest) return "NOT_CHECKED";
  if (now.getTime() > Date.parse(c.validUntil)) return "STALE";
  if (c.executionGate !== "PERMITTED") return "LOCKED";
  return c.creatorReady && c.structuralPass ? "READY" : "BLOCKED";
}

function sanitizeAction(action: ActionIdentity): ActionIdentity {
  return {
    ...action,
    baseToken: action.baseToken.toLowerCase(),
    quoteAsset: action.quoteAsset.toLowerCase(),
    creator: normalizeAddress(action.creator),
    factory: normalizeAddress(action.factory),
    feeAsset: normalizeAddress(action.feeAsset),
  };
}

async function readMarket(deps: ReviewDeps, action: ActionIdentity): Promise<MarketFacts | null> {
  try {
    return await deps.facts.market(action);
  } catch {
    return null;
  }
}

function buildValidation(deps: ReviewDeps, rev: ProposalRevision, purpose: ValidationPurpose, market: MarketFacts | null, creator: { facts: CreatorFacts | null; verified: boolean; wallet: string | null } | null): ValidationRecord {
  const now = deps.now();
  const structural: ReviewCheck[] = market
    ? structuralChecks(rev.action, market, now, deps.deployment)
    : [{ id: "facts", label: "Current DEXOMO market facts", state: "unavailable", detail: "Current eligibility checks are unavailable.", source: "chain" }];
  const gate = deps.gate();
  const creatorList = creator && market
    ? creatorChecks({ revision: rev, structural, market, creator: creator.facts, verifiedCreator: creator.verified, gate, now })
    : [];
  const structuralPass = structural.every((c) => c.state === "pass");
  const creatorReady = creatorList.length > 0 && creatorList.every((c) => c.state === "pass");
  const cap = purpose === "CREATOR_READINESS" || purpose === "POST_DECISION" ? CREATOR_READINESS_MAX_AGE_MS : STRUCTURAL_MAX_AGE_MS;
  const validUntil = new Date(Math.min(now.getTime() + cap, Date.parse(rev.expiresAt)));
  return {
    id: `val_${deps.ids()}`,
    proposalId: rev.proposalId,
    revision: rev.revision,
    actionDigest: rev.actionDigest,
    purpose,
    evaluatedCaller: creator?.wallet ?? null,
    chainId: market?.chainId ?? null,
    blockNumber: market?.blockNumber ?? null,
    blockHash: market?.blockHash ?? null,
    indexCheckpoint: market?.indexCheckpoint ?? null,
    sourceTimes: Object.fromEntries((market?.sources ?? []).map((s) => [s.name, s.freshAt])),
    checkedAt: now.toISOString(),
    validUntil: validUntil.toISOString(),
    structural,
    creator: creatorList,
    structuralPass,
    creatorReady,
    executionGate: gate.state,
    reasons: [...structural, ...creatorList].filter((c) => c.state !== "pass").map((c) => `${c.id}: ${c.detail}`),
    existingPair: market?.existingPairRead === "ok" && market.existingPairId ? { pairId: market.existingPairId } : null,
  };
}

function idempotencyKey(principal: ReviewPrincipal, proposalId: string, revision: number, operation: string, key: string) {
  return digestOf({ actor: principal.reviewer?.wallet ?? principal.ownerId, proposalId, revision, operation, key });
}

/* ------------------------------------------------------------ submission */

export type SubmitInput = {
  sourceType: SourceType;
  definitionId?: string | null;
  runId?: string | null;
  suggestionId?: string | null;
  proposerWallet?: string | null;
  baseSymbol: string;
  quoteSymbol: string;
  category: "stock_related" | "other";
  action: ActionIdentity;
  evidence: EvidencePacket;
  suggestionExpiresAt?: string | null;
  shareWithReviewers: boolean;
  scheduled?: boolean;
  approvalPolicy?: ApprovalPolicyMode;
};

export async function submitProposal(deps: ReviewDeps, principal: ReviewPrincipal, input: SubmitInput) {
  if (!input.shareWithReviewers) throw new ReviewError("Submission shares the bounded evidence/action packet with reviewers and the verified creator. Consent is required.", 400, "SHARING_CONSENT_REQUIRED");
  let ownerId: string | null = null;
  let definitionVersion: string | null = null;
  let sourceExpiresAt = input.suggestionExpiresAt ?? null;
  if (input.sourceType === "PRIVATE_SCHEDULED") {
    if (!principal.ownerId) throw new ReviewError("Sign in to submit a private proposal.", 401, "SIGN_IN_REQUIRED");
    if (!input.definitionId || !input.runId || !input.suggestionId) throw new ReviewError("Private proposals need definition, run and suggestion identity.", 400, "SOURCE_REQUIRED");
    const resolved = await deps.ownership.resolvePrivateSource({ ownerId: principal.ownerId, definitionId: input.definitionId, runId: input.runId, suggestionId: input.suggestionId });
    if (!resolved) throw new ReviewError("Agent result not found.", 404, "NOT_FOUND");
    if (input.scheduled && !resolved.scheduledSubmissionShared) throw new ReviewError("Scheduled submission requires the definition's reviewer sharing setting.", 403, "SCHEDULED_SHARING_DISABLED");
    ownerId = principal.ownerId;
    definitionVersion = resolved.definitionVersion;
    sourceExpiresAt = resolved.suggestionExpiresAt;
  } else if (input.sourceType === "MANUAL_BUILDER") {
    if (!principal.ownerId) throw new ReviewError("Sign in to submit a Pair Builder proposal.", 401, "SIGN_IN_REQUIRED");
    ownerId = principal.ownerId;
  } else {
    if (!input.suggestionId) throw new ReviewError("Public Scout proposals need the suggestion identity.", 400, "SOURCE_REQUIRED");
    // A private suggestion id can never be submitted as a public Scout result.
    const pub = await deps.ownership.resolvePublicSuggestion(input.suggestionId);
    if (!pub) throw new ReviewError("Suggestion not found.", 404, "NOT_FOUND");
    sourceExpiresAt = pub.suggestionExpiresAt;
  }
  const action = sanitizeAction(input.action);
  if (!normalizeAddress(action.baseToken) || !normalizeAddress(action.quoteAsset)) throw new ReviewError("Base and quote must be addresses.", 400, "INVALID_ASSET");
  const suggestionId = input.sourceType === "MANUAL_BUILDER" ? null : input.suggestionId ?? null;
  const proposalId = suggestionId ? `suggestion:${suggestionId}` : `manual:${deps.ids()}`;
  const existing = await deps.store.read((tx) => {
    const root = tx.getRoot(proposalId);
    return root ? { root, rev: tx.getRevision(proposalId, root.currentRevision) } : null;
  });
  if (existing) {
    // Idempotent only for the same submission scope; never attach to another owner's record.
    if (existing.root.ownerId !== ownerId || existing.root.sourceType !== input.sourceType) throw new ReviewError("Suggestion not found.", 404, "NOT_FOUND");
    return { proposalId, revision: existing.rev!.revision, created: false };
  }
  const { capability, reason } = classifyCapability(action, deps.deployment);
  const now = deps.now();
  const draft: ProposalRevision = {
    proposalId,
    revision: 1,
    sourceType: input.sourceType,
    definitionId: input.sourceType === "MANUAL_BUILDER" ? null : input.definitionId ?? null,
    definitionVersion,
    runId: input.sourceType === "MANUAL_BUILDER" ? null : input.runId ?? null,
    suggestionId,
    ownerId,
    proposerWallet: normalizeAddress(input.proposerWallet),
    baseSymbol: unreadPairSymbol(input.baseSymbol),
    quoteSymbol: unreadPairSymbol(input.quoteSymbol),
    category: input.category,
    action,
    actionDigest: digestOf(action),
    capability,
    capabilityReason: reason,
    policyVersion: REVIEW_POLICY_VERSION,
    approvalPolicy: "HUMAN_REVIEW",
    evidence: input.evidence,
    evidenceDigest: digestOf(input.evidence),
    sharingScope: "REVIEWERS_AND_CREATOR",
    submittedAt: now.toISOString(),
    createdAt: now.toISOString(),
    expiresAt: revisionExpiry(now, sourceExpiresAt ? new Date(sourceExpiresAt) : null).toISOString(),
    sourceExpiresAt,
    supersedes: null,
    supersededBy: null,
    decision: "PENDING",
    lifecycle: "ELIGIBILITY_CHECKED",
    stateVersion: 1,
    reviewerWallet: null,
    decidedAt: null,
    rejectionReasonCode: null,
    rejectionReason: null,
    // AUTO_APPROVE is never accepted as a human decision. It is kept only as a visible migration flag.
    legacy: input.approvalPolicy === "AUTO_APPROVE" ? { autoApproved: true, legacyStatus: "AUTO_APPROVE_POLICY" } : null,
  };
  const market = capability === "SUPPORTED" ? await readMarket(deps, action) : null;
  const validation = capability === "SUPPORTED" ? buildValidation(deps, draft, "SUBMISSION", market, null) : null;
  if (validation?.structuralPass) draft.lifecycle = "AWAITING_APPROVAL";
  const won = await deps.store.transaction((tx) => {
    const raced = tx.getRoot(proposalId);
    if (raced) return raced.ownerId === ownerId && raced.sourceType === input.sourceType;
    tx.putRoot({ proposalId, currentRevision: 1, ownerId, sourceType: input.sourceType, createdAt: draft.createdAt });
    tx.putRevision(draft);
    if (validation) tx.addValidation(validation);
    tx.appendEvent(event(deps, { requestId: principal.requestId, proposalId, revision: 1, actorKind: ownerId ? "OWNER" : "WORKER", actor: ownerId, authorization: null, beforeVersion: null, afterVersion: 1, action: "SUBMITTED", reason: capability === "SUPPORTED" ? null : reason, policyVersion: REVIEW_POLICY_VERSION, evidenceDigest: draft.evidenceDigest, validationId: null }));
    if (validation) tx.appendEvent(event(deps, { requestId: principal.requestId, proposalId, revision: 1, actorKind: "SYSTEM", actor: null, authorization: null, beforeVersion: 1, afterVersion: 1, action: validation.structuralPass ? "VALIDATION_COMPLETED" : "VALIDATION_FAILED", reason: validation.reasons.join("; ") || null, policyVersion: REVIEW_POLICY_VERSION, evidenceDigest: draft.evidenceDigest, validationId: validation.id }));
    return true;
  });
  if (!won) throw new ReviewError("Suggestion not found.", 404, "NOT_FOUND");
  return { proposalId, revision: 1, created: true };
}

/** Material changes create a new immutable revision. The old decision stays attached to the old revision. */
export async function reviseProposal(deps: ReviewDeps, principal: ReviewPrincipal, proposalId: string, change: { action?: Partial<ActionIdentity>; evidence?: EvidencePacket; category?: "stock_related" | "other" }) {
  const current = await deps.store.read(async (tx) => {
    const { rev, roles } = await authorize(deps, tx, principal, proposalId, null, "revise");
    if (!roles.has("OWNER")) throw new ReviewError("Only the proposal owner can revise it.", 403, "OWNER_REQUIRED");
    return rev;
  });
  const now = deps.now();
  const action = sanitizeAction({ ...current.action, ...change.action });
  const evidence = change.evidence ?? current.evidence;
  const { capability, reason } = classifyCapability(action, deps.deployment);
  const next: ProposalRevision = {
    ...current,
    revision: current.revision + 1,
    action,
    actionDigest: digestOf(action),
    capability,
    capabilityReason: reason,
    category: change.category ?? current.category,
    evidence,
    evidenceDigest: digestOf(evidence),
    submittedAt: now.toISOString(),
    createdAt: now.toISOString(),
    expiresAt: revisionExpiry(now, current.sourceExpiresAt ? new Date(current.sourceExpiresAt) : null).toISOString(),
    supersedes: current.revision,
    supersededBy: null,
    decision: "PENDING",
    lifecycle: "ELIGIBILITY_CHECKED",
    stateVersion: 1,
    reviewerWallet: null,
    decidedAt: null,
    rejectionReasonCode: null,
    rejectionReason: null,
    legacy: null,
  };
  const market = capability === "SUPPORTED" ? await readMarket(deps, action) : null;
  const validation = capability === "SUPPORTED" ? buildValidation(deps, next, "SUBMISSION", market, null) : null;
  if (validation?.structuralPass) next.lifecycle = "AWAITING_APPROVAL";
  await deps.store.transaction((tx) => {
    const root = tx.getRoot(proposalId)!;
    const old = tx.getRevision(proposalId, current.revision)!;
    if (old.stateVersion !== current.stateVersion || root.currentRevision !== current.revision) throw new ReviewError("Proposal changed. Refresh and retry.", 409, "VERSION_CONFLICT");
    tx.putRevision({ ...old, lifecycle: "SUPERSEDED", supersededBy: next.revision, stateVersion: old.stateVersion + 1 });
    tx.putRevision(next);
    tx.putRoot({ ...root, currentRevision: next.revision });
    if (validation) tx.addValidation(validation);
    const superseded = tx.appendEvent(event(deps, { requestId: principal.requestId, proposalId, revision: old.revision, actorKind: "OWNER", actor: principal.ownerId, authorization: null, beforeVersion: old.stateVersion, afterVersion: old.stateVersion + 1, action: "REVISION_SUPERSEDED", reason: `Superseded by revision ${next.revision}.`, policyVersion: REVIEW_POLICY_VERSION, evidenceDigest: old.evidenceDigest, validationId: null }));
    tx.appendEvent(event(deps, { requestId: principal.requestId, proposalId, revision: next.revision, actorKind: "OWNER", actor: principal.ownerId, authorization: null, beforeVersion: null, afterVersion: 1, action: "SUBMITTED", reason: null, policyVersion: REVIEW_POLICY_VERSION, evidenceDigest: next.evidenceDigest, validationId: validation?.id ?? null }));
    if (old.decision === "APPROVED") queueRecipients(deps, tx, old, superseded.id, "SUPERSEDED", "This approval is no longer usable: the proposal was materially changed. Open the new revision for a fresh review.");
  });
  return { proposalId, revision: next.revision };
}

/** Classify a legacy AgentPairProposal row without inventing reviewer times, evidence or creator mappings. */
export async function importLegacyProposal(deps: ReviewDeps, row: { id: string; suggestionId: string | null; status: string; approvalPolicy: string; approvedBy: string | null; baseToken: string; baseSymbol: string; quoteAsset: string; quoteSymbol: string; category: string; createdAt: Date; expiresAt: Date }) {
  const action: ActionIdentity = { kind: "PAIRFI_SECONDARY_PAIR", chainId: deps.deployment.chainId, deploymentId: null, factory: deps.deployment.factory, method: SECONDARY_PAIR_METHOD, baseToken: row.baseToken.toLowerCase(), quoteAsset: row.quoteAsset.toLowerCase(), creator: null, seedAmountRaw: null, seedDecimals: null, feeAsset: null, feeCeilingRaw: null, external: null };
  const evidence: EvidencePacket = { rationale: [], score: null, confidence: null, confidenceLabel: null, observationWindow: null, missingData: ["Legacy record: evidence packet was not captured."], sources: [], coverageGaps: ["legacy"], notes: [] };
  const capability = classifyCapability(action, deps.deployment);
  const autoApproved = row.approvalPolicy === "AUTO_APPROVE" || (row.status === "AWAITING_CREATOR" && !row.approvedBy);
  const rev: ProposalRevision = {
    proposalId: row.id, revision: 1, sourceType: row.suggestionId ? "PUBLIC_SCOUT" : "MANUAL_BUILDER", definitionId: null, definitionVersion: null, runId: null, suggestionId: row.suggestionId, ownerId: null, proposerWallet: null,
    baseSymbol: unreadPairSymbol(row.baseSymbol), quoteSymbol: unreadPairSymbol(row.quoteSymbol), category: row.category === "stock_related" ? "stock_related" : "other", action, actionDigest: digestOf(action),
    capability: capability.capability, capabilityReason: capability.reason,
    policyVersion: "legacy", approvalPolicy: row.approvalPolicy === "AUTO_APPROVE" ? "AUTO_APPROVE" : "HUMAN_REVIEW", evidence, evidenceDigest: digestOf(evidence),
    // Legacy rows have no known sharing scope; they stay out of the queue until a fresh revision is submitted.
    sharingScope: "UNKNOWN_LEGACY", submittedAt: null, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), sourceExpiresAt: null, supersedes: null, supersededBy: null,
    decision: "PENDING", lifecycle: "PROPOSED", stateVersion: 1, reviewerWallet: null, decidedAt: null, rejectionReasonCode: null, rejectionReason: null,
    legacy: { autoApproved, legacyStatus: row.status },
  };
  await deps.store.transaction((tx) => {
    if (tx.getRoot(row.id)) return;
    tx.putRoot({ proposalId: row.id, currentRevision: 1, ownerId: null, sourceType: rev.sourceType, createdAt: rev.createdAt });
    tx.putRevision(rev);
    tx.appendEvent(event(deps, { requestId: "legacy-import", proposalId: row.id, revision: 1, actorKind: "SYSTEM", actor: null, authorization: null, beforeVersion: null, afterVersion: 1, action: "LEGACY_CLASSIFIED", reason: autoApproved ? "Auto-approved legacy record requires human review." : `Legacy status ${row.status} is historical/unverified for execution.`, policyVersion: "legacy", evidenceDigest: rev.evidenceDigest, validationId: null }));
  });
  return rev;
}

/* ---------------------------------------------------------------- queue */

export const QUEUE_VIEWS = ["needs_review", "awaiting_creator", "needs_revalidation", "rejected", "expired", "completed", "unsupported", "all"] as const;
export type QueueView = (typeof QUEUE_VIEWS)[number];

export type QueueQuery = {
  view?: QueueView;
  decision?: ReviewQueueState;
  readiness?: Readiness;
  category?: string;
  sourceAgent?: string;
  chainId?: number;
  creator?: string;
  search?: string;
  limit?: number;
  cursor?: string | null;
};

function inView(view: QueueView, rev: ProposalRevision, latest: ValidationRecord | null, now: Date, creator: ValidationRecord | null = null): boolean {
  const state = queueState(rev, latest, now);
  const ready = readiness(rev, latest, now, creator);
  switch (view) {
    case "needs_review": return rev.capability === "SUPPORTED" && state === "PENDING" && !terminalLifecycle(rev);
    case "awaiting_creator": return state === "APPROVED" && rev.lifecycle === "AWAITING_CREATOR";
    case "needs_revalidation": return (state === "PENDING" || state === "APPROVED") && rev.capability === "SUPPORTED" && (ready === "STALE" || ready === "NOT_CHECKED" || ready === "UNAVAILABLE" || ready === "BLOCKED");
    case "rejected": return state === "REJECTED";
    case "expired": return state === "EXPIRED";
    case "completed": return rev.lifecycle === "CREATED" || rev.lifecycle === "PAIR_ALREADY_EXISTS";
    case "unsupported": return rev.capability !== "SUPPORTED";
    case "all": return true;
  }
}

function historyView(view: QueueView) {
  return view === "rejected" || view === "expired" || view === "completed" || view === "all";
}

function sortKey(view: QueueView, rev: Pick<ProposalRevision, "decidedAt" | "submittedAt" | "createdAt">): string {
  return historyView(view) ? rev.decidedAt ?? rev.submittedAt ?? rev.createdAt : rev.submittedAt ?? rev.createdAt;
}

type SortItem = Pick<ProposalRevision, "decidedAt" | "submittedAt" | "createdAt" | "proposalId" | "revision">;

function compare(view: QueueView, a: SortItem, b: SortItem): number {
  const ka = sortKey(view, a);
  const kb = sortKey(view, b);
  const dir = historyView(view) ? -1 : 1;
  if (ka !== kb) return ka < kb ? -dir : dir;
  if (a.proposalId !== b.proposalId) return a.proposalId < b.proposalId ? -dir : dir;
  return (a.revision - b.revision) * dir;
}

type Cursor = { v: 1; f: string; w: string; k: string; id: string; r: number };

function encodeCursor(c: Cursor) {
  return Buffer.from(JSON.stringify(c)).toString("base64url");
}

function decodeCursor(raw: string): Cursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Cursor;
    if (parsed.v !== 1 || typeof parsed.f !== "string" || typeof parsed.w !== "string" || typeof parsed.k !== "string" || typeof parsed.id !== "string" || typeof parsed.r !== "number") throw new Error("bad");
    return parsed;
  } catch {
    throw new ReviewError("Invalid cursor.", 400, "INVALID_CURSOR");
  }
}

export function queueRow(rev: ProposalRevision, latest: ValidationRecord | null, now: Date, creator: ValidationRecord | null = null) {
  return {
    proposalId: rev.proposalId,
    revision: rev.revision,
    baseSymbol: unreadPairSymbol(rev.baseSymbol),
    quoteSymbol: unreadPairSymbol(rev.quoteSymbol),
    baseToken: rev.action.baseToken,
    quoteAsset: rev.action.quoteAsset,
    chainId: rev.action.chainId,
    factory: rev.action.factory,
    actionKind: rev.action.kind,
    sourceType: rev.sourceType,
    definitionId: rev.definitionId,
    runId: rev.runId,
    creator: rev.action.creator,
    category: rev.category,
    state: queueState(rev, latest, now),
    decision: rev.decision,
    lifecycle: rev.lifecycle,
    readiness: readiness(rev, latest, now, creator),
    reasons: latest?.reasons ?? (rev.capability === "SUPPORTED" ? ["Checks have not run."] : [rev.capabilityReason ?? "UNSUPPORTED_CREATION_GATEWAY"]),
    capability: rev.capability,
    submittedAt: rev.submittedAt,
    expiresAt: rev.expiresAt,
    lastValidatedAt: latest?.checkedAt ?? null,
    reviewerOutcome: rev.decision === "PENDING" ? null : { decision: rev.decision, reviewer: rev.reviewerWallet, decidedAt: rev.decidedAt },
    legacyAutoApproval: rev.legacy?.autoApproved ?? false,
  };
}

export type QueueRow = ReturnType<typeof queueRow>;

/** Reviewer-only persisted queue. Never derived from the public suggestion feed or run counts. */
export async function listReviewQueue(deps: ReviewDeps, principal: ReviewPrincipal, query: QueueQuery) {
  requireReviewer(principal);
  const view: QueueView = query.view && (QUEUE_VIEWS as readonly string[]).includes(query.view) ? query.view : "needs_review";
  const limit = Math.min(Math.max(1, Math.floor(Number.isFinite(query.limit) ? query.limit! : QUEUE_DEFAULT_LIMIT)), QUEUE_MAX_LIMIT);
  const filters = { view, decision: query.decision ?? null, readiness: query.readiness ?? null, category: query.category ?? null, sourceAgent: query.sourceAgent ?? null, chainId: query.chainId ?? null, creator: query.creator?.toLowerCase() ?? null, search: query.search?.toLowerCase() ?? null };
  const filterDigest = digestOf(filters);
  const now = deps.now();
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  if (cursor && cursor.f !== filterDigest) throw new ReviewError("Filters changed. Start again from the first page.", 400, "CURSOR_FILTER_MISMATCH");
  const watermark = cursor ? cursor.w : now.toISOString();
  return deps.store.read((tx) => {
    const visible = tx.allRevisions().filter((rev) => rev.submittedAt != null && rev.sharingScope === "REVIEWERS_AND_CREATOR" && rev.submittedAt <= watermark);
    const withLatest = visible.map((rev) => ({ rev, latest: latestValidation(tx, rev), creator: latestCreatorReadiness(tx, rev) }));
    const matches = (rev: ProposalRevision, latest: ValidationRecord | null, creator: ValidationRecord | null) =>
      (!filters.decision || queueState(rev, latest, now) === filters.decision) &&
      (!filters.readiness || readiness(rev, latest, now, creator) === filters.readiness) &&
      (!filters.category || rev.category === filters.category) &&
      (!filters.sourceAgent || rev.definitionId === filters.sourceAgent || rev.sourceType === filters.sourceAgent) &&
      (filters.chainId == null || rev.action.chainId === filters.chainId) &&
      (!filters.creator || rev.action.creator === filters.creator) &&
      (!filters.search || rev.proposalId.toLowerCase() === filters.search || rev.action.baseToken === filters.search || rev.action.quoteAsset === filters.search);
    const scoped = withLatest.filter(({ rev, latest, creator }) => matches(rev, latest, creator));
    const counts = Object.fromEntries(QUEUE_VIEWS.map((v) => [v, scoped.filter(({ rev, latest, creator }) => inView(v, rev, latest, now, creator)).length])) as Record<QueueView, number>;
    const rows = scoped.filter(({ rev, latest, creator }) => inView(view, rev, latest, now, creator)).sort((a, b) => compare(view, a.rev, b.rev));
    let start = 0;
    if (cursor) {
      const anchor: SortItem = { proposalId: cursor.id, revision: cursor.r, submittedAt: cursor.k, decidedAt: cursor.k, createdAt: cursor.k };
      start = rows.findIndex(({ rev }) => compare(view, rev, anchor) > 0);
      if (start < 0) start = rows.length;
    }
    const page = rows.slice(start, start + limit);
    const last = page[page.length - 1];
    const nextCursor = start + limit < rows.length && last ? encodeCursor({ v: 1, f: filterDigest, w: watermark, k: sortKey(view, last.rev), id: last.rev.proposalId, r: last.rev.revision }) : null;
    return {
      view,
      rows: page.map(({ rev, latest, creator }) => queueRow(rev, latest, now, creator)),
      counts,
      countsAvailable: true,
      coverage: "complete" as const,
      snapshotAt: watermark,
      serverTime: now.toISOString(),
      nextCursor,
      limit,
    };
  });
}

/* ---------------------------------------------------------------- detail */

function isSelfReview(principal: ReviewPrincipal, rev: ProposalRevision) {
  const wallet = principal.reviewer?.wallet.toLowerCase();
  if (!wallet) return false;
  return wallet === rev.action.creator?.toLowerCase() || wallet === rev.proposerWallet?.toLowerCase() || (principal.ownerId != null && principal.ownerId === rev.ownerId);
}

function allowedActions(roles: Set<Role>, principal: ReviewPrincipal, rev: ProposalRevision, latest: ValidationRecord | null, now: Date, isCurrent: boolean) {
  const expired = isExpired(rev.expiresAt, now) || rev.lifecycle === "EXPIRED";
  const selfReview = isSelfReview(principal, rev);
  const reviewer = roles.has("REVIEWER");
  const pending = rev.decision === "PENDING" && !terminalLifecycle(rev) && !expired && isCurrent;
  const approveBlock = !reviewer ? "Reviewer role required." : selfReview ? SELF_REVIEW_MESSAGE : !pending ? "Revision is not pending review." : rev.capability !== "SUPPORTED" ? UNSUPPORTED_LABEL : !latest || !latest.structuralPass ? "Fresh passing checks are required before approval." : now.getTime() - Date.parse(latest.checkedAt) > STRUCTURAL_MAX_AGE_MS ? "Checks are stale. Refresh checks." : null;
  const rejectBlock = !reviewer ? "Reviewer role required." : selfReview ? SELF_REVIEW_MESSAGE : !pending ? "Revision is not pending review." : null;
  const openBlock = !roles.has("CREATOR") ? "Only the verified token creator can open the DEXOMO action." : rev.capability !== "SUPPORTED" ? UNSUPPORTED_LABEL : rev.decision !== "APPROVED" ? "Proposal is not approved." : expired ? "Revision expired." : !isCurrent ? "Revision was superseded." : terminalLifecycle(rev) ? "Revision is closed." : null;
  return {
    refresh: { allowed: !expired && !terminalLifecycle(rev), reason: expired ? "Revision expired." : terminalLifecycle(rev) ? "Revision is closed." : null },
    approve: { allowed: approveBlock == null, reason: approveBlock },
    reject: { allowed: rejectBlock == null, reason: rejectBlock },
    openAction: { allowed: openBlock == null, reason: openBlock },
  };
}

export function handoffPath(rev: { proposalId: string; revision: number; action: ActionIdentity }) {
  const params = new URLSearchParams({ quote: rev.action.quoteAsset.toLowerCase(), proposal: rev.proposalId, revision: String(rev.revision), chainId: String(rev.action.chainId) });
  return `/tokens/${rev.action.baseToken.toLowerCase()}?${params.toString()}#secondary-pairs`;
}

export function detailPath(proposalId: string, revision: number) {
  return `/agents/proposals/${encodeURIComponent(proposalId)}?revision=${revision}`;
}

function researchLinks(rev: ProposalRevision) {
  const ext = rev.action.external;
  if (!ext) return { discovery: null, dyor: null, watch: null };
  return {
    discovery: `/markets?chainId=${ext.chainId}&venue=${encodeURIComponent(ext.venueId)}&pool=${encodeURIComponent(ext.poolId)}`,
    dyor: ext.chainId === NATIVE_DYOR_CHAIN ? `/api/intel/dyor/${ext.chainId}/${rev.action.baseToken}` : null,
    watch: null,
  };
}

const NATIVE_DYOR_CHAIN = 46630;

/** Canonical authorized read. Never mutates storage or chain state. */
export async function getProposalDetail(deps: ReviewDeps, principal: ReviewPrincipal, proposalId: string, revision: number | null) {
  const now = deps.now();
  return deps.store.read(async (tx) => {
    const { root, rev, roles } = await authorize(deps, tx, principal, proposalId, revision, "detail");
    if (revision == null) {
      return { requiresRevision: true as const, proposalId, currentRevision: root.currentRevision, detailHref: detailPath(proposalId, root.currentRevision), serverTime: now.toISOString() };
    }
    const latest = latestValidation(tx, rev);
    const isCurrent = root.currentRevision === rev.revision;
    const recipients = new Set([principal.ownerId, ...principal.verifiedWallets.map((w) => `wallet:${w.toLowerCase()}`)].filter(Boolean) as string[]);
    const notifications = tx.listOutbox().filter((o) => o.proposalId === proposalId && o.revision === rev.revision && o.recipientKind !== "WORKER")
      .filter((o) => roles.has("REVIEWER") || recipients.has(o.recipientId))
      .map((o) => ({ id: o.id, eventType: o.eventType, channel: o.channel, state: o.state, recipient: o.recipientKind, message: o.message, readAt: o.readAt, acknowledgedAt: o.acknowledgedAt, createdAt: o.createdAt }));
    const timeline = tx.listEvents(proposalId).filter((e) => e.revision === rev.revision).map((e) => ({ id: e.id, sequence: e.sequence, at: e.at, action: e.action, actorKind: e.actorKind, actor: e.actorKind === "REVIEWER" ? e.actor : null, reason: e.reason, beforeVersion: e.beforeVersion, afterVersion: e.afterVersion, validationId: e.validationId }));
    const actions = allowedActions(roles, principal, rev, latest, now, isCurrent);
    return {
      requiresRevision: false as const,
      serverTime: now.toISOString(),
      viewer: [...roles],
      proposalId,
      revision: rev.revision,
      currentRevision: root.currentRevision,
      superseded: !isCurrent,
      successorHref: !isCurrent ? detailPath(proposalId, root.currentRevision) : null,
      stateVersion: rev.stateVersion,
      state: queueState(rev, latest, now),
      decision: rev.decision,
      lifecycle: rev.lifecycle,
      readiness: readiness(rev, latest, now, latestCreatorReadiness(tx, rev)),
      capability: rev.capability,
      capabilityReason: rev.capabilityReason,
      capabilityLabel: rev.capability === "SUPPORTED" ? null : UNSUPPORTED_LABEL,
      researchLinks: rev.capability === "SUPPORTED" ? null : researchLinks(rev),
      action: rev.action,
      actionDigest: rev.actionDigest,
      labels: { baseSymbol: unreadPairSymbol(rev.baseSymbol), quoteSymbol: unreadPairSymbol(rev.quoteSymbol) },
      category: rev.category,
      source: { sourceType: rev.sourceType, definitionId: rev.definitionId, definitionVersion: rev.definitionVersion, runId: rev.runId, suggestionId: rev.suggestionId, owned: roles.has("OWNER") },
      evidence: rev.evidence,
      evidenceDigest: rev.evidenceDigest,
      policyVersion: rev.policyVersion,
      approvalPolicy: rev.approvalPolicy,
      migrationNotice: rev.legacy?.autoApproved ? "Auto-approval is not a human review. A reviewer must decide a submitted revision." : rev.legacy ? `Legacy status ${rev.legacy.legacyStatus} is historical and unverified for execution.` : null,
      submittedAt: rev.submittedAt,
      createdAt: rev.createdAt,
      expiresAt: rev.expiresAt,
      decisionRecord: rev.decision === "PENDING" ? null : { decision: rev.decision, reviewer: rev.reviewerWallet, decidedAt: rev.decidedAt, reasonCode: rev.rejectionReasonCode, reason: rev.rejectionReason },
      latestValidation: latest,
      timeline,
      notifications,
      attempts: tx.listAttempts(proposalId).filter((a) => a.revision === rev.revision),
      allowedActions: actions,
      confirmation: APPROVAL_CONFIRMATION,
      links: { detail: detailPath(proposalId, rev.revision), handoff: actions.openAction.allowed ? handoffPath(rev) : null },
      signing: null,
    };
  });
}

export type ProposalDetail = Extract<Awaited<ReturnType<typeof getProposalDetail>>, { requiresRevision: false }>;

/* ------------------------------------------------------------ revalidate */

export async function revalidateProposal(deps: ReviewDeps, principal: ReviewPrincipal, proposalId: string, body: { revision?: unknown; purpose?: unknown }) {
  const revision = typeof body.revision === "number" ? body.revision : null;
  if (revision == null) throw new ReviewError("revision is required.", 428, "PRECONDITION_REQUIRED");
  const { rev, roles } = await deps.store.read((tx) => authorize(deps, tx, principal, proposalId, revision, "revalidate"));
  if (isExpired(rev.expiresAt, deps.now()) || rev.lifecycle === "EXPIRED") throw new ReviewError("Revision expired.", 410, "EXPIRED");
  if (terminalLifecycle(rev)) throw new ReviewError("Revision is closed.", 409, "REVISION_CLOSED");
  const market = rev.capability === "SUPPORTED" ? await readMarket(deps, rev.action) : null;
  // Creator readiness is bound to the authenticated principal: CREATOR visibility AND the exact creator wallet
  // among principal.verifiedWallets. Facts being readable is never proof of verification. Reviewer and owner
  // refreshes stay structural and can never produce creatorReady=true.
  const creatorWallet = verifiedCreatorWallet(principal, roles, rev);
  let creatorFacts: CreatorFacts | null = null;
  if (rev.decision === "APPROVED" && creatorWallet && market && deps.gate().state === "PERMITTED") {
    try { creatorFacts = await deps.facts.creator(rev.action, creatorWallet); } catch { creatorFacts = null; }
  }
  const purpose: ValidationPurpose = rev.decision === "APPROVED" && creatorWallet ? "CREATOR_READINESS" : "REFRESH";
  const validation = buildValidation(deps, rev, purpose, market, purpose === "CREATOR_READINESS" ? { facts: creatorFacts, verified: true, wallet: creatorWallet } : null);
  return deps.store.transaction((tx) => {
    // Re-check everything the async reads depended on. Any change (newer revision, supersession, decision,
    // lifecycle or version) aborts fail closed: no validation, no state change, no audit event, no notification.
    const root = tx.getRoot(proposalId);
    const current = tx.getRevision(proposalId, revision);
    const newer = tx.allRevisions().some((r) => r.proposalId === proposalId && r.revision > revision);
    if (!root || !current || newer || root.currentRevision !== revision || current.stateVersion !== rev.stateVersion || current.lifecycle !== rev.lifecycle || current.decision !== rev.decision || current.actionDigest !== rev.actionDigest || terminalLifecycle(current)) {
      throw new ReviewError("Proposal changed during revalidation. Reload the current revision and retry.", 409, "REVISION_CHANGED");
    }
    const commitNow = deps.now();
    if (isExpired(current.expiresAt, commitNow)) throw new ReviewError("Revision expired.", 410, "EXPIRED");
    const previous = latestCreatorValidation(tx, current);
    tx.addValidation(validation);
    let next = current;
    if (current.decision === "PENDING" && current.capability === "SUPPORTED") {
      const lifecycle = validation.structuralPass ? "AWAITING_APPROVAL" as const : "ELIGIBILITY_CHECKED" as const;
      if (lifecycle !== current.lifecycle) next = { ...current, lifecycle, stateVersion: current.stateVersion + 1 };
    }
    if (next !== current) tx.putRevision(next);
    const ev = tx.appendEvent(event(deps, { requestId: principal.requestId, proposalId, revision, actorKind: roles.has("REVIEWER") ? "REVIEWER" : roles.has("CREATOR") ? "CREATOR" : "OWNER", actor: principal.reviewer?.wallet ?? principal.ownerId, authorization: null, beforeVersion: current.stateVersion, afterVersion: next.stateVersion, action: validation.structuralPass ? "VALIDATION_COMPLETED" : "VALIDATION_FAILED", reason: validation.reasons.join("; ") || null, policyVersion: current.policyVersion, evidenceDigest: current.evidenceDigest, validationId: validation.id }));
    if (purpose === "CREATOR_READINESS" && current.decision === "APPROVED" && previous && previous.creatorReady !== validation.creatorReady) {
      queueRecipients(deps, tx, current, ev.id, "READINESS_CHANGED", validation.creatorReady ? "Proposal approved. Creator checks now pass." : `Proposal approved. ${firstBlocker(validation)} needs attention.`);
    }
    return { validation, stateVersion: next.stateVersion, lifecycle: next.lifecycle, readiness: readiness(next, validation, commitNow, latestCreatorReadiness(tx, next)), signing: null };
  });
}

function firstBlocker(v: ValidationRecord) {
  const blocker = [...v.structural, ...v.creator].find((c) => c.state !== "pass");
  return blocker ? blocker.label : "A check";
}

/* -------------------------------------------------------------- decisions */

export type DecisionBody = { revision?: unknown; expectedVersion?: unknown; evidenceDigest?: unknown; validationId?: unknown; idempotencyKey?: unknown; reasonCode?: unknown; reason?: unknown };

function requireReviewer(principal: ReviewPrincipal) {
  if (!principal.reviewer) throw new ReviewError("Admin reviewer session required.", 401, "SESSION_REQUIRED");
  if (!qualifiesAsReviewer(principal.reviewer)) throw new ReviewError("Requires SUPER_ADMIN or ASSET_MANAGER on chain 46630.", 403, "REVIEWER_ROLE_REQUIRED");
  return principal.reviewer;
}

function preconditions(body: DecisionBody, fields: (keyof DecisionBody)[]) {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || body[f] === "");
  if (missing.length) throw new ReviewError(`Missing decision preconditions: ${missing.join(", ")}. Reload the proposal to continue.`, 428, "PRECONDITION_REQUIRED");
  if (typeof body.revision !== "number" || !Number.isInteger(body.revision) || typeof body.expectedVersion !== "number" || typeof body.idempotencyKey !== "string") throw new ReviewError("Invalid decision envelope.", 400, "INVALID_INPUT");
}

function gateDecision(principal: ReviewPrincipal, rev: ProposalRevision, body: DecisionBody, now: Date) {
  if (isSelfReview(principal, rev)) throw new ReviewError(SELF_REVIEW_MESSAGE, 403, "SELF_REVIEW");
  if (rev.lifecycle === "SUPERSEDED") throw new ReviewError("Revision was superseded.", 409, "SUPERSEDED");
  if (isExpired(rev.expiresAt, now) || rev.lifecycle === "EXPIRED") throw new ReviewError("Revision expired.", 410, "EXPIRED");
  if (rev.decision !== "PENDING" || rev.stateVersion !== body.expectedVersion) throw new ReviewError("Proposal changed or was already decided. Reload to see the current decision.", 409, "VERSION_CONFLICT");
}

function decisionAuthorization(reviewer: NonNullable<ReviewPrincipal["reviewer"]>, idemKey: string) {
  return { wallet: reviewer.wallet, sessionRef: reviewer.sessionRef, roles: { superAdmin: reviewer.superAdmin, assetManager: reviewer.assetManager }, authority: reviewer.authority, idempotency: idemKey };
}

/** Approval changes workflow state only. It returns no signing authorization and performs no transaction. */
export async function approveProposal(deps: ReviewDeps, principal: ReviewPrincipal, proposalId: string, body: DecisionBody): Promise<unknown> {
  const reviewer = requireReviewer(principal);
  preconditions(body, ["revision", "expectedVersion", "evidenceDigest", "validationId", "idempotencyKey"]);
  const revision = body.revision as number;
  const payloadDigest = digestOf({ op: "approve", revision, expectedVersion: body.expectedVersion, evidenceDigest: body.evidenceDigest, validationId: body.validationId });
  const idemKey = idempotencyKey(principal, proposalId, revision, "approve", body.idempotencyKey as string);
  const prior = await deps.store.read((tx) => tx.getIdempotency(idemKey));
  if (prior) {
    if (prior.payloadDigest !== payloadDigest) throw new ReviewError("Idempotency key was used with a different decision.", 409, "IDEMPOTENCY_CONFLICT");
    return prior.response;
  }
  const { rev } = await deps.store.read((tx) => authorize(deps, tx, principal, proposalId, revision, "approve"));
  gateDecision(principal, rev, body, deps.now());
  if (rev.capability !== "SUPPORTED") throw new ReviewError(rev.capabilityReason ?? "DEXOMO cannot currently create this market.", 422, "UNSUPPORTED_CREATION_GATEWAY");
  if (rev.evidenceDigest !== body.evidenceDigest) throw new ReviewError("Evidence changed since review. Reload the proposal.", 409, "EVIDENCE_CHANGED");
  const reviewed = await deps.store.read((tx) => tx.getValidation(String(body.validationId)));
  if (!reviewed || reviewed.proposalId !== proposalId || reviewed.revision !== revision || reviewed.actionDigest !== rev.actionDigest || !reviewed.structuralPass) {
    throw new ReviewError("A passing validation of this exact revision is required.", 422, "DECISION_PREREQUISITES");
  }
  // Fresh structural decision validation, gathered before (not during) the conditional write.
  const market = await readMarket(deps, rev.action);
  const decisionValidation = buildValidation(deps, rev, "DECISION", market, null);
  if (!decisionValidation.structuralPass) {
    await deps.store.transaction((tx) => {
      // The market read was async: record the failed decision validation only against the unchanged current revision.
      const root = tx.getRoot(proposalId);
      const current = tx.getRevision(proposalId, revision);
      if (!root || !current || root.currentRevision !== revision || current.stateVersion !== rev.stateVersion || current.lifecycle !== rev.lifecycle || current.decision !== rev.decision || current.actionDigest !== rev.actionDigest || isExpired(current.expiresAt, deps.now())) {
        throw new ReviewError("Proposal changed during the decision checks. Reload the current revision.", 409, "REVISION_CHANGED");
      }
      tx.addValidation(decisionValidation);
      tx.appendEvent(event(deps, { requestId: principal.requestId, proposalId, revision, actorKind: "REVIEWER", actor: reviewer.wallet, authorization: null, beforeVersion: rev.stateVersion, afterVersion: rev.stateVersion, action: "VALIDATION_FAILED", reason: decisionValidation.reasons.join("; "), policyVersion: rev.policyVersion, evidenceDigest: rev.evidenceDigest, validationId: decisionValidation.id }));
    });
    throw new ReviewError("Current eligibility checks do not pass. Approval was not recorded.", market ? 422 : 503, market ? "DECISION_PREREQUISITES" : "FACTS_UNAVAILABLE", { validationId: decisionValidation.id, reasons: decisionValidation.reasons });
  }
  return deps.store.transaction((tx) => {
    const again = tx.getIdempotency(idemKey);
    if (again) {
      if (again.payloadDigest !== payloadDigest) throw new ReviewError("Idempotency key was used with a different decision.", 409, "IDEMPOTENCY_CONFLICT");
      return again.response;
    }
    const root = tx.getRoot(proposalId);
    const current = tx.getRevision(proposalId, revision);
    if (!root || !current || root.currentRevision !== revision || current.lifecycle === "SUPERSEDED") throw new ReviewError("Revision was superseded.", 409, "SUPERSEDED");
    if (terminalLifecycle(current) && current.lifecycle !== "EXPIRED" && current.decision === "PENDING") throw new ReviewError("Revision is closed.", 409, "REVISION_CLOSED");
    const commitNow = deps.now();
    // Server time at the conditional write is authoritative.
    if (isExpired(current.expiresAt, commitNow)) throw new ReviewError("Revision expired.", 410, "EXPIRED");
    if (current.stateVersion !== body.expectedVersion || current.decision !== "PENDING") throw new ReviewError("Proposal changed or was already decided. Reload to see the current decision.", 409, "VERSION_CONFLICT");
    if (commitNow.getTime() - Date.parse(decisionValidation.checkedAt) > STRUCTURAL_MAX_AGE_MS) throw new ReviewError("Decision validation became stale. Retry.", 409, "VALIDATION_STALE");
    const next: ProposalRevision = { ...current, decision: "APPROVED", lifecycle: "AWAITING_CREATOR", stateVersion: current.stateVersion + 1, reviewerWallet: reviewer.wallet, decidedAt: commitNow.toISOString() };
    tx.addValidation(decisionValidation);
    tx.checkpoint("decision.state");
    tx.putRevision(next);
    tx.checkpoint("decision.suggestion");
    if (current.suggestionId) tx.projectSuggestion(current.suggestionId, "AWAITING_CREATOR");
    tx.checkpoint("decision.audit");
    const ev = tx.appendEvent(event(deps, { at: commitNow.toISOString(), requestId: principal.requestId, proposalId, revision, actorKind: "REVIEWER", actor: reviewer.wallet, authorization: decisionAuthorization(reviewer, idemKey), beforeVersion: current.stateVersion, afterVersion: next.stateVersion, action: "APPROVED", reason: null, policyVersion: current.policyVersion, evidenceDigest: current.evidenceDigest, validationId: decisionValidation.id }));
    tx.checkpoint("decision.outbox");
    tx.putOutbox({ id: `obx_${deps.ids()}`, eventId: ev.id, recipientId: "post-decision-worker", recipientKind: "WORKER", channel: "IN_APP", eventType: "POST_DECISION_REVALIDATION", proposalId, revision, destination: "worker", message: "Post-decision revalidation", state: "PENDING", attempts: 0, leaseUntil: null, readAt: null, acknowledgedAt: null, createdAt: commitNow.toISOString() });
    const response = { proposalId, revision, decision: "APPROVED", lifecycle: next.lifecycle, stateVersion: next.stateVersion, eventId: ev.id, decidedAt: next.decidedAt, message: "Proposal approved for creator review. The creator must separately sign any transaction.", signing: null, transaction: null };
    tx.putIdempotency({ key: idemKey, actor: reviewer.wallet, proposalId, revision, operation: "approve", payloadDigest, response });
    return response;
  });
}

/** Rejection persists state and audit evidence. It never reads market facts. */
export async function rejectProposal(deps: ReviewDeps, principal: ReviewPrincipal, proposalId: string, body: DecisionBody): Promise<unknown> {
  const reviewer = requireReviewer(principal);
  preconditions(body, ["revision", "expectedVersion", "idempotencyKey"]);
  const reason = validateRejection(body.reasonCode, body.reason);
  if (!reason.ok) throw new ReviewError(reason.error, 400, "INVALID_REASON");
  const revision = body.revision as number;
  const payloadDigest = digestOf({ op: "reject", revision, expectedVersion: body.expectedVersion, code: reason.code, text: reason.text });
  const idemKey = idempotencyKey(principal, proposalId, revision, "reject", body.idempotencyKey as string);
  return deps.store.transaction(async (tx) => {
    const prior = tx.getIdempotency(idemKey);
    if (prior) {
      if (prior.payloadDigest !== payloadDigest) throw new ReviewError("Idempotency key was used with a different decision.", 409, "IDEMPOTENCY_CONFLICT");
      return prior.response;
    }
    const { root, rev } = await authorize(deps, tx, principal, proposalId, revision, "reject");
    if (root.currentRevision !== revision || rev.lifecycle === "SUPERSEDED") throw new ReviewError("Revision was superseded.", 409, "SUPERSEDED");
    if (terminalLifecycle(rev) && rev.lifecycle !== "EXPIRED" && rev.decision === "PENDING") throw new ReviewError("Revision is closed.", 409, "REVISION_CLOSED");
    const commitNow = deps.now();
    gateDecision(principal, rev, body, commitNow);
    const next: ProposalRevision = { ...rev, decision: "REJECTED", lifecycle: "REJECTED", stateVersion: rev.stateVersion + 1, reviewerWallet: reviewer.wallet, decidedAt: commitNow.toISOString(), rejectionReasonCode: reason.code, rejectionReason: reason.text };
    tx.checkpoint("decision.state");
    tx.putRevision(next);
    tx.checkpoint("decision.suggestion");
    if (rev.suggestionId) tx.projectSuggestion(rev.suggestionId, "REJECTED");
    tx.checkpoint("decision.audit");
    const ev = tx.appendEvent(event(deps, { at: commitNow.toISOString(), requestId: principal.requestId, proposalId, revision, actorKind: "REVIEWER", actor: reviewer.wallet, authorization: decisionAuthorization(reviewer, idemKey), beforeVersion: rev.stateVersion, afterVersion: next.stateVersion, action: "REJECTED", reason: `${reason.code}: ${reason.text}`, policyVersion: rev.policyVersion, evidenceDigest: rev.evidenceDigest, validationId: null }));
    tx.checkpoint("decision.outbox");
    queueRecipients(deps, tx, next, ev.id, "REJECTED", `Proposal rejected: ${reason.text}`);
    const response = { proposalId, revision, decision: "REJECTED", lifecycle: next.lifecycle, stateVersion: next.stateVersion, eventId: ev.id, decidedAt: next.decidedAt, reasonCode: reason.code, reason: reason.text, signing: null, transaction: null };
    tx.putIdempotency({ key: idemKey, actor: reviewer.wallet, proposalId, revision, operation: "reject", payloadDigest, response });
    return response;
  });
}

/** Legacy /suggestions/<id>/approve|reject: <id> is the proposal ID; the same service, no bypass. */
export async function legacyDecision(deps: ReviewDeps, principal: ReviewPrincipal, proposalId: string, action: "approve" | "reject", body: DecisionBody) {
  requireReviewer(principal);
  if (body.revision === undefined || body.expectedVersion === undefined || body.idempotencyKey === undefined) {
    throw new ReviewError("This route now requires revision, expectedVersion and idempotencyKey. Reload the review page.", 428, "PRECONDITION_REQUIRED");
  }
  return action === "approve" ? approveProposal(deps, principal, proposalId, body) : rejectProposal(deps, principal, proposalId, body);
}

/* ----------------------------------------------------- outbox and workers */

function queueRecipients(deps: ReviewDeps, tx: ReviewTx, rev: ProposalRevision, eventId: string, eventType: string, message: string) {
  const at = deps.now().toISOString();
  const add = (recipientId: string, recipientKind: OutboxItem["recipientKind"], state: OutboxItem["state"], channel: OutboxItem["channel"] = "IN_APP") => {
    tx.putOutbox({ id: `obx_${deps.ids()}`, eventId, recipientId, recipientKind, channel, eventType, proposalId: rev.proposalId, revision: rev.revision, destination: detailPath(rev.proposalId, rev.revision), message, state, attempts: 0, leaseUntil: null, readAt: null, acknowledgedAt: null, createdAt: at });
  };
  if (rev.ownerId) {
    add(rev.ownerId, "OWNER", "PENDING");
    add(rev.ownerId, "OWNER", "PENDING", "EMAIL");
  }
  // No verified creator-to-account mapping is assumed: a wallet-addressed obligation stays "Creator contact pending".
  if (rev.action.creator) add(`wallet:${rev.action.creator}`, "CREATOR_WALLET", "CONTACT_PENDING");
}

/** Durable post-decision work: revalidate the approved revision, then choose the creator message. */
export async function runPostDecisionWork(deps: ReviewDeps) {
  const work = await deps.store.read((tx) => tx.listOutbox().filter((o) => o.recipientKind === "WORKER" && o.state === "PENDING"));
  const done: string[] = [];
  /** Obsolete work (superseded, no longer APPROVED, terminal or missing) is settled once, with no notifications. */
  const settleObsolete = (item: OutboxItem) => deps.store.transaction((tx) => {
    const current = tx.listOutbox().find((o) => o.id === item.id);
    if (!current || current.state !== "PENDING") return false;
    tx.updateOutbox({ ...current, state: "OBSOLETE", attempts: current.attempts + 1 });
    return true;
  });
  const stillApprovedCurrent = (tx: ReviewTx, item: OutboxItem) => {
    const root = tx.getRoot(item.proposalId);
    const rev = tx.getRevision(item.proposalId, item.revision);
    if (!root || !rev || root.currentRevision !== item.revision || rev.decision !== "APPROVED") return null;
    if (rev.lifecycle !== "EXPIRED" && terminalLifecycle(rev)) return null;
    return rev;
  };
  for (const item of work) {
    const rev = await deps.store.read((tx) => stillApprovedCurrent(tx, item));
    if (!rev) {
      if (await settleObsolete(item)) done.push(item.id);
      continue;
    }
    const now = deps.now();
    let message: string;
    let validation: ValidationRecord | null = null;
    if (isExpired(rev.expiresAt, now)) {
      message = "This approval is no longer usable: the revision expired.";
    } else {
      const market = await readMarket(deps, rev.action);
      let creatorFacts: CreatorFacts | null = null;
      const gate = deps.gate();
      if (market && rev.action.creator && gate.state === "PERMITTED") {
        try { creatorFacts = await deps.facts.creator(rev.action, rev.action.creator); } catch { creatorFacts = null; }
      }
      // No principal here: the worker never proves creator verification, so it can never record creatorReady=true.
      validation = buildValidation(deps, rev, "POST_DECISION", market, { facts: creatorFacts, verified: false, wallet: rev.action.creator });
      if (!market) message = "Proposal approved. Current eligibility checks are unavailable.";
      else if (!validation.structuralPass) message = `Proposal approved. ${firstBlocker(validation)} needs attention.`;
      else if (gate.state !== "PERMITTED") message = "Proposal approved. Trading is locked in this preview.";
      else if (validation.creator.every((c) => c.state === "pass" || c.id === "creator-verified")) message = "Proposal approved. Connect the verified creator wallet to recheck readiness.";
      else message = `Proposal approved. ${firstBlocker({ ...validation, creator: validation.creator.filter((c) => c.id !== "creator-verified") })} needs attention.`;
    }
    const outcome = await deps.store.transaction((tx) => {
      const current = tx.listOutbox().find((o) => o.id === item.id);
      if (!current || current.state !== "PENDING") return "SKIPPED" as const;
      // Re-check after the async fact reads: only the unchanged, current, APPROVED revision gets records or messages.
      const fresh = stillApprovedCurrent(tx, item);
      if (!fresh) {
        tx.updateOutbox({ ...current, state: "OBSOLETE", attempts: current.attempts + 1 });
        return "OBSOLETE" as const;
      }
      if (fresh.stateVersion !== rev.stateVersion || fresh.lifecycle !== rev.lifecycle || fresh.actionDigest !== rev.actionDigest) {
        // Changed but still current and approved: leave the item PENDING so a later run recomputes from fresh facts.
        return "RETRY" as const;
      }
      if (validation) tx.addValidation(validation);
      queueRecipients(deps, tx, fresh, item.eventId, "APPROVED", message);
      tx.updateOutbox({ ...current, state: "DONE", attempts: current.attempts + 1 });
      return "DONE" as const;
    });
    if (outcome === "DONE" || outcome === "OBSOLETE") done.push(item.id);
  }
  return done;
}

export const MAX_EMAIL_ATTEMPTS = 5;

/** Bounded, lease-based delivery. In-app rows become available; email is honest about provider state. */
export async function deliverReviewNotifications(deps: ReviewDeps) {
  const now = deps.now();
  const pending = await deps.store.read((tx) => tx.listOutbox().filter((o) => o.recipientKind !== "WORKER" && (o.state === "PENDING" || (o.state === "FAILED" && o.channel === "EMAIL" && o.attempts < MAX_EMAIL_ATTEMPTS)) && (!o.leaseUntil || Date.parse(o.leaseUntil) <= now.getTime())));
  for (const item of pending) {
    const setState = (state: OutboxItem["state"]) => deps.store.transaction((tx) => {
      const cur = tx.listOutbox().find((o) => o.id === item.id);
      if (cur) tx.updateOutbox({ ...cur, state });
    });
    if (item.channel === "IN_APP") { await setState("AVAILABLE"); continue; }
    // No provider: label the channel unavailable and do not consume attempts.
    if (!deps.email.configured) { await setState("UNAVAILABLE"); continue; }
    if (!(await deps.email.optedIn(item.recipientId))) { await setState("UNAVAILABLE"); continue; }
    const leased = await deps.store.transaction((tx) => {
      const cur = tx.listOutbox().find((o) => o.id === item.id);
      if (!cur || (cur.leaseUntil && Date.parse(cur.leaseUntil) > now.getTime()) || cur.state === "DELIVERED") return null;
      const next = { ...cur, attempts: cur.attempts + 1, leaseUntil: new Date(now.getTime() + 60_000).toISOString() };
      tx.updateOutbox(next);
      return next;
    });
    if (!leased) continue;
    try {
      await deps.email.send(leased);
      await deps.store.transaction((tx) => tx.updateOutbox({ ...leased, state: "DELIVERED", leaseUntil: null }));
    } catch {
      await deps.store.transaction((tx) => tx.updateOutbox({ ...leased, state: "FAILED", leaseUntil: null }));
    }
  }
}

/** Idempotent expiry reconciliation. Mutations enforce expiry even before this runs. */
export async function expireDueRevisions(deps: ReviewDeps) {
  const now = deps.now();
  return deps.store.transaction((tx) => {
    const expired: string[] = [];
    for (const rev of tx.allRevisions()) {
      if (terminalLifecycle(rev) || !isExpired(rev.expiresAt, now)) continue;
      const next = { ...rev, lifecycle: "EXPIRED" as const, stateVersion: rev.stateVersion + 1 };
      tx.putRevision(next);
      const ev = tx.appendEvent(event(deps, { requestId: "expiry-reconciler", proposalId: rev.proposalId, revision: rev.revision, actorKind: "SYSTEM", actor: null, authorization: null, beforeVersion: rev.stateVersion, afterVersion: next.stateVersion, action: "EXPIRED", reason: rev.decision === "APPROVED" ? "Approved revision expired before execution." : null, policyVersion: rev.policyVersion, evidenceDigest: rev.evidenceDigest, validationId: null }));
      if (rev.submittedAt) queueRecipients(deps, tx, next, ev.id, "EXPIRED", "This proposal expired. The old approval or action is no longer usable.");
      expired.push(`${rev.proposalId}#${rev.revision}`);
    }
    return expired;
  });
}

/** Account-scoped inbox. Reading never acknowledges, approves or executes. */
export async function listReviewInbox(deps: ReviewDeps, principal: ReviewPrincipal) {
  if (!principal.ownerId) throw new ReviewError("Sign in to see notifications.", 401, "SIGN_IN_REQUIRED");
  return deps.store.read((tx) => tx.listOutbox().filter((o) => o.recipientId === principal.ownerId && o.channel === "IN_APP" && o.state === "AVAILABLE").map((o) => ({ id: o.id, eventType: o.eventType, proposalId: o.proposalId, revision: o.revision, href: o.destination, message: o.message, readAt: o.readAt, acknowledgedAt: o.acknowledgedAt, createdAt: o.createdAt })));
}

export async function markReviewNotification(deps: ReviewDeps, principal: ReviewPrincipal, id: string, input: { read?: boolean; acknowledge?: boolean }) {
  if (!principal.ownerId) throw new ReviewError("Sign in to update notifications.", 401, "SIGN_IN_REQUIRED");
  return deps.store.transaction((tx) => {
    const item = tx.listOutbox().find((o) => o.id === id && o.recipientId === principal.ownerId);
    if (!item) throw new ReviewError("Notification not found.", 404, "NOT_FOUND");
    const now = deps.now().toISOString();
    const next = { ...item, readAt: input.read === true ? item.readAt ?? now : input.read === false ? null : item.readAt, acknowledgedAt: input.acknowledge ? item.acknowledgedAt ?? now : item.acknowledgedAt };
    tx.updateOutbox(next);
    if (input.acknowledge && !item.acknowledgedAt) tx.appendEvent(event(deps, { requestId: principal.requestId, proposalId: item.proposalId, revision: item.revision, actorKind: item.recipientKind === "OWNER" ? "OWNER" : "CREATOR", actor: principal.ownerId, authorization: null, beforeVersion: null, afterVersion: null, action: "CREATOR_ACKNOWLEDGED", reason: null, policyVersion: null, evidenceDigest: null, validationId: null }));
    return { id, readAt: next.readAt, acknowledgedAt: next.acknowledgedAt, signing: null };
  });
}

/** Creator packets come only from verified wallet ownership. Pending wallet obligations bind to that account. */
export async function listCreatorPackets(deps: ReviewDeps, principal: ReviewPrincipal) {
  if (!principal.ownerId) throw new ReviewError("Sign in to see creator proposals.", 401, "SIGN_IN_REQUIRED");
  const wallets = principal.verifiedWallets.map((w) => w.toLowerCase());
  const now = deps.now();
  return deps.store.transaction((tx) => {
    for (const pending of tx.listOutbox().filter((o) => o.state === "CONTACT_PENDING" && wallets.includes(o.recipientId.replace(/^wallet:/, "")))) {
      tx.putOutbox({ ...pending, id: `obx_${deps.ids()}`, recipientId: principal.ownerId!, recipientKind: "CREATOR_ACCOUNT", state: "AVAILABLE" });
      tx.updateOutbox({ ...pending, state: "BOUND" });
    }
    const packets = tx.allRevisions().filter((rev) => rev.submittedAt && rev.sharingScope === "REVIEWERS_AND_CREATOR" && rev.action.creator && wallets.includes(rev.action.creator));
    return packets.map((rev) => {
      const latest = latestValidation(tx, rev);
      const state = queueState(rev, latest, now);
      return { proposalId: rev.proposalId, revision: rev.revision, baseSymbol: unreadPairSymbol(rev.baseSymbol), quoteSymbol: unreadPairSymbol(rev.quoteSymbol), baseToken: rev.action.baseToken, quoteAsset: rev.action.quoteAsset, state, decision: rev.decision, expiresAt: rev.expiresAt, href: detailPath(rev.proposalId, rev.revision), actionAvailable: state === "APPROVED" && rev.capability === "SUPPORTED" && !terminalLifecycle(rev) };
    });
  });
}

/* --------------------------------------------------------------- handoff */

export type HandoffParams = { revision?: number | null; chainId?: number | null; baseToken?: string | null; quoteAsset?: string | null; seedAmountRaw?: string | null; wallet?: string | null };

export type PlanStep = { id: string; kind: "ALLOWANCE" | "FACTORY"; token: string | null; spender: string | null; amountRaw: string | null; method: "approve" | typeof SECONDARY_PAIR_METHOD; args: Record<string, string> };

/**
 * Exact DEXOMO action resolution, in the specified gate order. Query parameters are navigation
 * context only; the server-resolved revision supplies identity. This never signs or submits.
 */
export async function openHandoff(deps: ReviewDeps, principal: ReviewPrincipal, proposalId: string, params: HandoffParams) {
  if (params.revision == null) {
    const root = await deps.store.read(async (tx) => (await authorize(deps, tx, principal, proposalId, null, "handoff")).root);
    return { kind: "REVISION_REQUIRED" as const, canSign: false, message: "Inspect the current revision before opening its action.", detailHref: detailPath(proposalId, root.currentRevision), plan: null };
  }
  const revision = params.revision;
  const { rev, roles } = await deps.store.read((tx) => authorize(deps, tx, principal, proposalId, revision, "handoff"));
  const mismatches: string[] = [];
  if (params.chainId !== rev.action.chainId) mismatches.push("chain");
  if (normalizeAddress(params.baseToken) !== rev.action.baseToken) mismatches.push("token");
  if (normalizeAddress(params.quoteAsset) !== rev.action.quoteAsset) mismatches.push("quote");
  if (params.seedAmountRaw != null && params.seedAmountRaw !== rev.action.seedAmountRaw) mismatches.push("seed");
  const base = { proposalId, revision: rev.revision, actionDigest: rev.actionDigest, action: rev.action, detailHref: detailPath(proposalId, rev.revision), secondaryPairHref: rev.capability === "SUPPORTED" ? handoffPath(rev) : null };
  if (mismatches.length) return { ...base, kind: "MISMATCH" as const, canSign: false, message: LINK_MISMATCH_MESSAGE, mismatches, plan: null };
  if (rev.capability !== "SUPPORTED") return { ...base, kind: "UNSUPPORTED" as const, canSign: false, message: `${UNSUPPORTED_LABEL}. DEXOMO cannot currently create this market.`, reason: "UNSUPPORTED_CREATION_GATEWAY", researchLinks: researchLinks(rev), plan: null };
  const gate = deps.gate();
  if (gate.state !== "PERMITTED") {
    // Hosted lock first: no write executor, execution simulation, allowance preparation or signing flow.
    return { ...base, kind: "LOCKED" as const, canSign: false, message: HOSTED_LOCK_MESSAGE, decision: rev.decision, plan: null };
  }
  const now = deps.now();
  const blocked = (message: string) => ({ ...base, kind: "BLOCKED" as const, canSign: false, message, plan: null });
  if (!roles.has("CREATOR")) return blocked("Only the verified token creator can open this DEXOMO action.");
  if (rev.decision !== "APPROVED") return blocked(rev.decision === "REJECTED" ? "Proposal rejected." : "Proposal is awaiting human review.");
  if (isExpired(rev.expiresAt, now) || terminalLifecycle(rev)) return blocked(rev.lifecycle === "SUPERSEDED" ? "Revision was superseded." : "This approval is no longer usable.");
  const wallet = normalizeAddress(params.wallet);
  if (!wallet || wallet !== rev.action.creator || !principal.verifiedWallets.map((w) => w.toLowerCase()).includes(wallet)) return blocked("Connect creator wallet.");
  const market = await readMarket(deps, rev.action);
  let creatorFacts: CreatorFacts | null = null;
  if (market) {
    try { creatorFacts = await deps.facts.creator(rev.action, wallet); } catch { creatorFacts = null; }
  }
  const validation = buildValidation(deps, rev, "CREATOR_READINESS", market, { facts: creatorFacts, verified: true, wallet });
  await deps.store.transaction((tx) => {
    tx.addValidation(validation);
    tx.appendEvent(event(deps, { requestId: principal.requestId, proposalId, revision: rev.revision, actorKind: "CREATOR", actor: wallet, authorization: null, beforeVersion: rev.stateVersion, afterVersion: rev.stateVersion, action: "HANDOFF_OPENED", reason: validation.reasons.join("; ") || null, policyVersion: rev.policyVersion, evidenceDigest: rev.evidenceDigest, validationId: validation.id }));
  });
  const failing = validation.creator.filter((c) => c.state !== "pass");
  const allowanceOnly = failing.length > 0 && failing.every((c) => c.id === "simulation") && creatorFacts?.simulation === "ALLOWANCE_REQUIRED";
  const ready = validation.structuralPass && market != null && creatorFacts != null && (validation.creatorReady || allowanceOnly);
  return {
    ...base,
    kind: ready ? ("READY" as const) : ("BLOCKED" as const),
    canSign: ready,
    allowanceRequired: allowanceOnly,
    message: ready ? "Review each step. Every allowance and the factory call need a separate wallet confirmation." : `${firstBlocker(validation)} needs attention.`,
    readinessCheckedAt: validation.checkedAt,
    readinessValidUntil: validation.validUntil,
    validationId: validation.id,
    checks: validation.creator,
    plan: ready ? creatorPlan(rev, market!, creatorFacts!) : null,
  };
}

/** Exact steps with bounded amounts. No unlimited allowance. Each step is its own wallet confirmation. */
export function creatorPlan(rev: ProposalRevision, market: MarketFacts, creator: CreatorFacts): PlanStep[] {
  const factory = rev.action.factory!;
  const steps: PlanStep[] = [];
  const allowance = (token: string) => creator.allowances.find((a) => a.token.toLowerCase() === token && a.spender.toLowerCase() === factory)?.amount ?? "0";
  const seed = BigInt(rev.action.seedAmountRaw ?? "0");
  if (BigInt(allowance(rev.action.baseToken)) < seed) steps.push({ id: "allowance-base", kind: "ALLOWANCE", token: rev.action.baseToken, spender: factory, amountRaw: seed.toString(), method: "approve", args: { spender: factory, amount: seed.toString() } });
  const fee = BigInt(market.activationFee ?? "0");
  if (fee > 0n && BigInt(allowance(rev.action.quoteAsset)) < fee) steps.push({ id: "allowance-fee", kind: "ALLOWANCE", token: rev.action.quoteAsset, spender: factory, amountRaw: fee.toString(), method: "approve", args: { spender: factory, amount: fee.toString() } });
  steps.push({ id: "factory", kind: "FACTORY", token: null, spender: null, amountRaw: null, method: SECONDARY_PAIR_METHOD, args: { baseToken: rev.action.baseToken, quoteAsset: rev.action.quoteAsset, seedAmount: seed.toString() } });
  return steps;
}

/* ------------------------------------------------------- creator execution */

export interface CreatorWalletDriver {
  account(): Promise<{ address: string | null; chainId: number | null }>;
  simulate(step: PlanStep): Promise<"pass" | "ALLOWANCE_REQUIRED" | "fail">;
  /** Shows one wallet confirmation. Only the user can confirm it. */
  confirm(step: PlanStep, expected: { account: string; chainId: number }): Promise<{ kind: "rejected" } | { kind: "account-changed" } | { kind: "submitted"; txHash: string }>;
  receipt(txHash: string): Promise<{ status: "success" | "reverted" | "pending" }>;
}

/**
 * Runs the creator's explicitly requested steps one at a time. Before every wallet prompt it
 * re-reads the execution gate, decision, expiry, account and chain. Locked: the driver is never called.
 */
export async function executeCreatorSteps(deps: ReviewDeps, principal: ReviewPrincipal, proposalId: string, revision: number, driver: CreatorWalletDriver) {
  const attemptId = `att_${deps.ids()}`;
  const record = (attempt: ExecutionAttempt) => deps.store.transaction((tx) => tx.putAttempt(attempt));
  let attempt: ExecutionAttempt | null = null;
  for (let index = 0; index < 4; index += 1) {
    if (deps.gate().state !== "PERMITTED") return { outcome: "LOCKED" as const, attempt, message: HOSTED_LOCK_MESSAGE };
    const { rev } = await deps.store.read((tx) => authorize(deps, tx, principal, proposalId, revision, "execute"));
    const account = await driver.account();
    if (account.chainId !== rev.action.chainId) return { outcome: "STOPPED" as const, attempt, message: "Switch network." };
    const handoff = await openHandoff(deps, principal, proposalId, { revision, chainId: rev.action.chainId, baseToken: rev.action.baseToken, quoteAsset: rev.action.quoteAsset, wallet: account.address });
    if (!handoff.canSign || !handoff.plan) return { outcome: "STOPPED" as const, attempt, message: handoff.message };
    attempt ??= { id: attemptId, proposalId, revision, actionDigest: rev.actionDigest, creatorWallet: account.address!, chainId: rev.action.chainId, factory: rev.action.factory, steps: [], outcome: "UNSIGNED", pairId: null, history: [{ at: deps.now().toISOString(), outcome: "UNSIGNED", detail: "Creator opened the action." }] };
    const step = handoff.plan[0];
    const simulated = await driver.simulate(step);
    if (simulated === "ALLOWANCE_REQUIRED") return { outcome: "STOPPED" as const, attempt, message: "ALLOWANCE_REQUIRED" };
    if (simulated === "fail") return { outcome: "STOPPED" as const, attempt, message: "Simulation failed. No wallet prompt was shown." };
    const result = await driver.confirm(step, { account: account.address!, chainId: rev.action.chainId });
    if (result.kind !== "submitted") {
      const detail = result.kind === "rejected" ? "Creator dismissed the wallet prompt. The proposal is unchanged." : "Wallet account changed. Revalidation is required.";
      attempt = { ...attempt, outcome: "CANCELLED", steps: [...attempt.steps, { kind: step.kind, spender: step.spender, txHash: null, state: "CANCELLED" }], history: [...attempt.history, { at: deps.now().toISOString(), outcome: "CANCELLED", detail }] };
      await record(attempt);
      return { outcome: "CANCELLED" as const, attempt, message: result.kind === "rejected" ? "Wallet prompt dismissed. The proposal was not rejected." : "Wallet account changed. Checks must run again." };
    }
    attempt = { ...attempt, outcome: "PENDING", steps: [...attempt.steps, { kind: step.kind, spender: step.spender, txHash: result.txHash, state: "SUBMITTED" }], history: [...attempt.history, { at: deps.now().toISOString(), outcome: "PENDING", detail: `${step.id} submitted ${result.txHash}.` }] };
    await record(attempt);
    const receipt = await driver.receipt(result.txHash);
    if (receipt.status !== "success") {
      const outcome = receipt.status === "pending" ? "PENDING" : "FAILED";
      attempt = { ...attempt, outcome, history: [...attempt.history, { at: deps.now().toISOString(), outcome, detail: `${step.id} receipt ${receipt.status}.` }] };
      await record(attempt);
      return { outcome, attempt, message: receipt.status === "pending" ? "Transaction submitted; waiting for receipt." : "Transaction reverted." };
    }
    const confirmedSteps: ExecutionAttempt["steps"] = attempt.steps.map((s, i, all): ExecutionAttempt["steps"][number] => (i === all.length - 1 ? { ...s, state: "CONFIRMED" } : s));
    attempt = { ...attempt, steps: confirmedSteps };
    await record(attempt);
    if (step.kind === "FACTORY") return { outcome: "FACTORY_SUBMITTED" as const, attempt, message: "Factory transaction confirmed. Verifying the PairCreated event." };
  }
  return { outcome: "STOPPED" as const, attempt, message: "Too many steps." };
}

export type ReceiptObservation = {
  txHash: string;
  chainId: number;
  to: string | null;
  from: string | null;
  status: "success" | "reverted" | "pending" | "unknown";
  canonical: boolean;
  pairCreated: { factory: string; baseToken: string; quoteAsset: string; creator: string; pairId: string } | null;
  indexing: "ok" | "pending" | "failed";
};

/** CREATED requires a verified receipt and matching PairCreated identity for the recorded attempt. */
export async function reconcileExecution(deps: ReviewDeps, attemptId: string, receipt: ReceiptObservation) {
  return deps.store.transaction((tx) => {
    const attempt = tx.getAttempt(attemptId);
    if (!attempt) throw new ReviewError("Execution attempt not found.", 404, "NOT_FOUND");
    const rev = tx.getRevision(attempt.proposalId, attempt.revision)!;
    const recorded = attempt.steps.some((s) => s.kind === "FACTORY" && s.txHash === receipt.txHash);
    const at = deps.now().toISOString();
    const pc = receipt.pairCreated;
    const factory = rev.action.factory;
    const matches = Boolean(pc && factory && receipt.chainId === rev.action.chainId && pc.factory.toLowerCase() === factory && receipt.to?.toLowerCase() === factory && pc.baseToken.toLowerCase() === rev.action.baseToken && pc.quoteAsset.toLowerCase() === rev.action.quoteAsset && pc.creator.toLowerCase() === attempt.creatorWallet.toLowerCase() && receipt.from?.toLowerCase() === attempt.creatorWallet.toLowerCase());
    let outcome: ExecutionAttempt["outcome"];
    let detail: string;
    if (!recorded) { outcome = "UNVERIFIED"; detail = "Hash is not a recorded factory step of this attempt."; }
    else if (!receipt.canonical) { outcome = "REORGED"; detail = "Receipt is no longer canonical."; }
    else if (receipt.status === "pending" || receipt.status === "unknown") { outcome = "PENDING"; detail = "Receipt pending."; }
    else if (receipt.status === "reverted") { outcome = "FAILED"; detail = "Transaction reverted."; }
    else if (!matches) { outcome = "UNVERIFIED"; detail = "Receipt does not contain the matching PairCreated identity."; }
    else if (receipt.indexing !== "ok") { outcome = "CONFIRMED_INDEXING"; detail = "Transaction confirmed; market data updating."; }
    else { outcome = "CONFIRMED"; detail = "PairCreated verified."; }
    const confirmed = outcome === "CONFIRMED" || outcome === "CONFIRMED_INDEXING";
    // Unrelated hashes never overwrite a recorded attempt's history.
    if (recorded) tx.putAttempt({ ...attempt, outcome, pairId: confirmed ? pc!.pairId : outcome === "REORGED" ? null : attempt.pairId, history: [...attempt.history, { at, outcome, detail }] });
    const reconcileEvent = (action: string, reason: string, after: number) => tx.appendEvent(event(deps, { requestId: `reconcile:${attemptId}:${receipt.txHash}`, proposalId: rev.proposalId, revision: rev.revision, actorKind: "SYSTEM", actor: null, authorization: null, beforeVersion: rev.stateVersion, afterVersion: after, action, reason, policyVersion: rev.policyVersion, evidenceDigest: rev.evidenceDigest, validationId: null }));
    if (confirmed && rev.lifecycle !== "CREATED") {
      tx.putRevision({ ...rev, lifecycle: "CREATED", stateVersion: rev.stateVersion + 1 });
      const ev = reconcileEvent("VERIFIED_RECEIPT", `${receipt.txHash} -> /pairs/${pc!.pairId}`, rev.stateVersion + 1);
      queueRecipients(deps, tx, rev, ev.id, "CREATED", `Created from this proposal: /pairs/${pc!.pairId}`);
    } else if (outcome === "REORGED" && rev.lifecycle === "CREATED") {
      tx.putRevision({ ...rev, lifecycle: "AWAITING_CREATOR", stateVersion: rev.stateVersion + 1 });
      reconcileEvent("EXECUTION_REORGED", detail, rev.stateVersion + 1);
    } else {
      reconcileEvent(recorded ? "EXECUTION_RECONCILED" : "UNVERIFIED_OBSERVATION", `${outcome}: ${detail}`, rev.stateVersion);
    }
    return { outcome, detail, pairHref: confirmed ? `/pairs/${pc!.pairId}` : null };
  });
}

/** An independently existing pair is linked, never attributed to this proposal. */
export async function observeExistingPair(deps: ReviewDeps, proposalId: string, revision: number, pairId: string) {
  return deps.store.transaction((tx) => {
    const rev = tx.getRevision(proposalId, revision);
    if (!rev) throw new ReviewError("Proposal not found.", 404, "NOT_FOUND");
    const verified = tx.listAttempts(proposalId).some((a) => a.revision === revision && (a.outcome === "CONFIRMED" || a.outcome === "CONFIRMED_INDEXING") && a.pairId === pairId);
    if (verified && rev.lifecycle === "CREATED") return { outcome: "CREATED", label: "Created from this proposal", pairHref: `/pairs/${pairId}` };
    const seen = tx.listEvents(proposalId).some((e) => e.revision === revision && e.action === "INDEPENDENT_PAIR_OBSERVED" && e.reason?.includes(pairId));
    if (seen || rev.lifecycle === "PAIR_ALREADY_EXISTS") return { outcome: "PAIR_ALREADY_EXISTS", label: "Pair already exists", pairHref: `/pairs/${pairId}` };
    // Rejected/expired history is preserved; only an open revision moves to PAIR_ALREADY_EXISTS.
    const keep = rev.lifecycle === "REJECTED" || rev.lifecycle === "EXPIRED" || rev.lifecycle === "SUPERSEDED" || isExpired(rev.expiresAt, deps.now());
    const next = keep ? rev : { ...rev, lifecycle: "PAIR_ALREADY_EXISTS" as const, stateVersion: rev.stateVersion + 1 };
    if (!keep) tx.putRevision(next);
    const ev = tx.appendEvent(event(deps, { requestId: `observe:${pairId}`, proposalId, revision, actorKind: "SYSTEM", actor: null, authorization: null, beforeVersion: rev.stateVersion, afterVersion: next.stateVersion, action: "INDEPENDENT_PAIR_OBSERVED", reason: `Pair ${pairId} exists independently of this proposal.`, policyVersion: rev.policyVersion, evidenceDigest: rev.evidenceDigest, validationId: null }));
    if (rev.submittedAt) queueRecipients(deps, tx, next, ev.id, "PAIR_ALREADY_EXISTS", `A matching pair already exists: /pairs/${pairId}. It was not created from this proposal.`);
    return { outcome: "PAIR_ALREADY_EXISTS", label: "Pair already exists", pairHref: `/pairs/${pairId}` };
  });
}

/* ------------------------------------------------------ owned result join */

/**
 * Exact owned result join: definition → run → suggestion → proposal revision. Never uses
 * run.suggestionIds[0] or reconstructs a placeholder RECORDED row; an unknown join returns null.
 */
export async function resolveOwnedResult(deps: ReviewDeps, principal: ReviewPrincipal, ref: { definitionId: string; runId: string; suggestionId: string }) {
  if (!principal.ownerId) throw new ReviewError("Sign in required.", 401, "SESSION_REQUIRED");
  return deps.store.read((tx) => {
    const now = deps.now();
    const matches = tx.allRevisions().filter((r) => r.ownerId === principal.ownerId && r.definitionId === ref.definitionId && r.runId === ref.runId && r.suggestionId === ref.suggestionId);
    if (!matches.length) return null;
    const rev = matches.sort((a, b) => b.revision - a.revision)[0];
    const latest = latestValidation(tx, rev);
    return { proposalId: rev.proposalId, revision: rev.revision, decision: rev.decision, state: queueState(rev, latest, now), detailHref: detailPath(rev.proposalId, rev.revision) };
  });
}
