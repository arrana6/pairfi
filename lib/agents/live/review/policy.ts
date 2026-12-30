import { SECONDARY_PAIR_METHOD } from "@/lib/agents/live/builder/strategy";
import type { ActionIdentity, Capability, ReviewCheck } from "@/lib/agents/live/review/types";

export const REVIEW_POLICY_VERSION = "agents-review-v1";
export const NATIVE_REVIEW_CHAIN_ID = 46630;
export const REVISION_TTL_MS = 24 * 60 * 60 * 1000;
export const STRUCTURAL_MAX_AGE_MS = 60_000;
export const CREATOR_READINESS_MAX_AGE_MS = 60_000;
export const EVIDENCE_MAX_AGE_MS = 15 * 60_000;
export const QUEUE_DEFAULT_LIMIT = 25;
export const QUEUE_MAX_LIMIT = 100;
export const REASON_MAX_CHARS = 280;
export const APPROVAL_CONFIRMATION = "Approve this proposal for creator review. The creator must separately sign any transaction.";
export const SELF_REVIEW_MESSAGE = "Another reviewer is required.";
export const LINK_MISMATCH_MESSAGE = "This link does not match the reviewed proposal";
export const HOSTED_LOCK_MESSAGE = "Trading is locked in this preview";
export const UNSUPPORTED_LABEL = "Research only — creation unavailable";

export const REJECTION_REASON_CODES = [
  "INSUFFICIENT_EVIDENCE",
  "MARKET_NOT_SUITABLE",
  "POLICY",
  "DUPLICATE",
  "UNSUPPORTED_CREATION_GATEWAY",
  "LEGACY_RECORD",
  "OTHER",
] as const;
export type RejectionReasonCode = (typeof REJECTION_REASON_CODES)[number];

/** Earlier of the source suggestion's expiry and 24h after proposal creation. Never extended. */
export function revisionExpiry(createdAt: Date, suggestionExpiresAt: Date | null): Date {
  const cap = createdAt.getTime() + REVISION_TTL_MS;
  if (!suggestionExpiresAt || Number.isNaN(suggestionExpiresAt.getTime())) return new Date(cap);
  return new Date(Math.min(cap, suggestionExpiresAt.getTime()));
}

/** At now == expiresAt the revision is expired. */
export function isExpired(expiresAt: string, now: Date): boolean {
  return now.getTime() >= Date.parse(expiresAt);
}

export function validateRejection(code: unknown, text: unknown): { ok: true; code: RejectionReasonCode; text: string } | { ok: false; error: string } {
  if (typeof code !== "string" || !(REJECTION_REASON_CODES as readonly string[]).includes(code)) return { ok: false, error: "A rejection reason code is required." };
  if (typeof text !== "string") return { ok: false, error: "A rejection explanation is required." };
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: "Rejection explanation cannot be blank." };
  if ([...text].length > REASON_MAX_CHARS) return { ok: false, error: `Rejection explanation must be at most ${REASON_MAX_CHARS} characters.` };
  return { ok: true, code: code as RejectionReasonCode, text: trimmed };
}

export function normalizeAddress(value: unknown): string | null {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value) ? value.toLowerCase() : null;
}

/** Only an exactly identified native secondary pair on the configured deployment is supported. */
export function classifyCapability(action: ActionIdentity, deployment: { chainId: number; factory: string | null }): { capability: Capability; reason: string | null } {
  const unsupported = (reason: string) => ({ capability: "UNSUPPORTED_CREATION_GATEWAY" as const, reason });
  if (action.kind !== "PAIRFI_SECONDARY_PAIR") return unsupported(`No DEXOMO creation gateway exists for ${action.kind.toLowerCase().replace(/_/g, " ")} opportunities.`);
  if (action.external) return unsupported("External pool subjects are research only.");
  if (action.chainId !== deployment.chainId) return unsupported(`Chain ${action.chainId} is not the configured DEXOMO deployment chain.`);
  if (!action.factory) return unsupported("No DEXOMO factory is identified for this action.");
  // A missing deployment configuration is an outage (structural check unavailable), not a capability verdict.
  if (deployment.factory && action.factory.toLowerCase() !== deployment.factory.toLowerCase()) return unsupported("Factory is not the configured DEXOMO native factory.");
  if (action.method !== SECONDARY_PAIR_METHOD) return unsupported(`Only ${SECONDARY_PAIR_METHOD} is supported.`);
  const base = normalizeAddress(action.baseToken);
  const quote = normalizeAddress(action.quoteAsset);
  if (!base || !quote || base === quote) return unsupported("Base and quote must be two distinct addresses.");
  return { capability: "SUPPORTED", reason: null };
}

export function check(id: string, label: string, state: ReviewCheck["state"], detail: string, source: string | null = null): ReviewCheck {
  return { id, label, state, detail, source };
}

export function bigintOrNull(value: string | null | undefined): bigint | null {
  if (value == null || value === "") return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}
