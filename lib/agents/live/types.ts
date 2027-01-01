/** Application-layer agent records. These are not DEXOMO protocol state. */

export const SUGGESTION_STATUSES = [
  "SUGGESTED",
  "REVIEWING",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
  "NOT_ELIGIBLE",
  "AWAITING_CREATOR",
  "CREATED",
] as const;

export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

export const PROPOSAL_STATUSES = [
  "PROPOSED",
  "ELIGIBILITY_CHECKED",
  "AWAITING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "AWAITING_CREATOR",
  "READY_TO_CREATE",
  "CREATED",
  "EXPIRED",
] as const;

export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export type AgentKind = "PAIR_SCOUT" | "DYOR" | "PAIR_BUILDER";
export type PairCategory = "stock_related" | "other";
export type ConfidenceLabel = "low" | "medium" | "high";
export type EligibilityLabel = "Eligible now" | "Not eligible yet";

export const SUGGESTION_SUBJECTS = ["TOKEN", "PAIR", "POOL", "WALLET", "RELATIONSHIP"] as const;
export type SuggestionSubject = (typeof SUGGESTION_SUBJECTS)[number];

export const SUGGESTED_ACTIONS = ["WATCH", "INVESTIGATE", "AVOID", "OPPORTUNITY", "PROPOSE_PAIR"] as const;
export type SuggestedAction = (typeof SUGGESTED_ACTIONS)[number];

export type AgentSuggestion = {
  id: string;
  agentType: AgentKind;
  baseToken: string;
  baseSymbol: string;
  quoteAsset: string;
  quoteSymbol: string;
  category: PairCategory;
  score: number;
  confidence: number;
  confidenceLabel: ConfidenceLabel;
  rationale: string[];
  signalData: Record<string, unknown>;
  status: SuggestionStatus;
  eligibility: EligibilityLabel;
  eligibilityReason: string | null;
  creator: string;
  pairId: string | null;
  createdAt: string;
  expiresAt: string;
  /** Present for strategy-engine suggestions. Pair Scout rows stay relationship opportunities. */
  subjectKind?: SuggestionSubject;
  subjectRef?: string;
  suggestedAction?: SuggestedAction;
  definitionId?: string | null;
  runId?: string | null;
};

export function isSuggestionSubject(value: string | null | undefined): value is SuggestionSubject {
  return typeof value === "string" && (SUGGESTION_SUBJECTS as readonly string[]).includes(value);
}

export function isSuggestedAction(value: string | null | undefined): value is SuggestedAction {
  return typeof value === "string" && (SUGGESTED_ACTIONS as readonly string[]).includes(value);
}

export function isAgentAddress(value: string | null | undefined): value is string {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

export function normalizeAgentAddress(value: string | null | undefined): string | null {
  if (!isAgentAddress(value)) return null;
  return value.toLowerCase();
}

const TERMINAL_SUGGESTION = new Set<SuggestionStatus>(["CREATED", "REJECTED"]);

export function withSuggestionExpiry<T extends { status: SuggestionStatus; expiresAt: string }>(row: T, now: Date): T {
  if (TERMINAL_SUGGESTION.has(row.status)) return row;
  if (Date.parse(row.expiresAt) <= now.getTime()) return { ...row, status: "EXPIRED" };
  return row;
}

/** Missing symbols stay unavailable. Agents do not invent TOKEN or QUOTE tickers. */
export function unreadPairSymbol(value: string | null | undefined): string {
  const text = value?.trim();
  return text ? text : "Symbol unavailable";
}
