/**
 * Client-safe owner feedback model (no Prisma / agents DB).
 * Persistence lives in lib/agents/feedback.ts (server only).
 */
export const FEEDBACK_RECORD = "owner-feedback";
export const FEEDBACK_MARK_CAP = 100;
export const FEEDBACK_PRIVACY_COPY =
  "This only changes alerts on your account. DEXOMO does not use it to train shared models.";

export const FEEDBACK_LOGIC_VERSIONS = ["pool-watcher.v1", "new-launch-filter.v1"] as const;
export type FeedbackLogicVersion = (typeof FEEDBACK_LOGIC_VERSIONS)[number];

export const FEEDBACK_ACTIONS = [
  "useful",
  "not_useful",
  "mute_agent",
  "unmute_agent",
  "mute_signal",
  "unmute_signal",
] as const;
export type FeedbackAction = (typeof FEEDBACK_ACTIONS)[number];
export type FeedbackMark = "useful" | "not_useful";

export type OwnerFeedback = {
  record: typeof FEEDBACK_RECORD;
  marks: Record<string, FeedbackMark>;
  muteAgent: boolean;
  mutedLogicVersions: FeedbackLogicVersion[];
};

const SUGGESTION_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const AGENT_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

export type OwnerFeedbackReader = {
  read(agentId: string): Promise<OwnerFeedback>;
};

export function emptyOwnerFeedback(): OwnerFeedback {
  return { record: FEEDBACK_RECORD, marks: {}, muteAgent: false, mutedLogicVersions: [] };
}

export function feedbackActivityId(agentId: string): string {
  return `owner-feedback:${agentId}`;
}

export function knownLogicVersion(evidence: Record<string, unknown> | null | undefined): FeedbackLogicVersion | null {
  const version = logicVersionFromSignalData(evidence);
  return isFeedbackLogicVersion(version) ? version : null;
}

/** Notification rows the inbox can match to a suggestion. Capped at the inbox page size. */
export function inboxSuggestionPairs(records: readonly unknown[]): { suggestionId: string; agentId: string }[] {
  const pairs: { suggestionId: string; agentId: string }[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    if (!record || typeof record !== "object" || Array.isArray(record)) continue;
    const row = record as Record<string, unknown>;
    const suggestionId = typeof row.suggestionId === "string" ? row.suggestionId.trim() : "";
    const agentId = typeof row.agentId === "string" ? row.agentId.trim() : "";
    if (!SUGGESTION_ID.test(suggestionId) || !AGENT_ID.test(agentId)) continue;
    const key = `${agentId}\0${suggestionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ suggestionId, agentId });
    if (pairs.length >= 50) break;
  }
  return pairs;
}

/**
 * Known logic versions for inbox mute-this-signal.
 * A suggestion that belongs to a different agent, or has no known version, is null.
 */
export function indexLogicVersions(
  pairs: readonly { suggestionId: string; agentId: string }[],
  suggestions: readonly { id: string; definitionId: string | null; signalData: unknown }[],
): Map<string, FeedbackLogicVersion | null> {
  const byId = new Map(suggestions.map((row) => [row.id, row]));
  const versions = new Map<string, FeedbackLogicVersion | null>();
  for (const pair of pairs) {
    const row = byId.get(pair.suggestionId);
    if (!row || row.definitionId !== pair.agentId) {
      versions.set(pair.suggestionId, null);
      continue;
    }
    versions.set(pair.suggestionId, knownLogicVersion(jsonRecord(row.signalData)));
  }
  return versions;
}

/** One feedback document per agent, from the AgentActivity JSON row. Missing rows stay empty. */
export function indexOwnerFeedback(
  agentIds: readonly string[],
  activities: readonly { agentId: string; metadata?: unknown; payload?: unknown }[],
): Record<string, OwnerFeedback> {
  const byAgent = new Map<string, OwnerFeedback>();
  for (const row of activities) {
    if (!AGENT_ID.test(row.agentId)) continue;
    byAgent.set(row.agentId, parseOwnerFeedback(row.metadata ?? row.payload));
  }
  const feedback: Record<string, OwnerFeedback> = {};
  for (const agentId of agentIds) {
    if (!AGENT_ID.test(agentId) || feedback[agentId]) continue;
    feedback[agentId] = byAgent.get(agentId) ?? emptyOwnerFeedback();
  }
  return feedback;
}

function jsonRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function isFeedbackLogicVersion(value: string | null | undefined): value is FeedbackLogicVersion {
  return typeof value === "string" && (FEEDBACK_LOGIC_VERSIONS as readonly string[]).includes(value);
}

export function logicVersionFromSignalData(signalData: unknown): string | null {
  if (!signalData || typeof signalData !== "object" || Array.isArray(signalData)) return null;
  const value = (signalData as Record<string, unknown>).agentLogicVersion;
  return typeof value === "string" ? value : null;
}

export function isOwnerFeedbackActivity(event: { id: string; metadata?: Record<string, unknown> | null }): boolean {
  if (event.id.startsWith("owner-feedback:")) return true;
  return event.metadata?.record === FEEDBACK_RECORD;
}

export function parseOwnerFeedback(value: unknown): OwnerFeedback {
  const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const marks: Record<string, FeedbackMark> = {};
  const rawMarks = row.marks;
  if (rawMarks && typeof rawMarks === "object" && !Array.isArray(rawMarks)) {
    for (const [id, mark] of Object.entries(rawMarks)) {
      if (!SUGGESTION_ID.test(id) || (mark !== "useful" && mark !== "not_useful")) continue;
      marks[id] = mark;
      if (Object.keys(marks).length >= FEEDBACK_MARK_CAP) break;
    }
  }
  const versions = Array.isArray(row.mutedLogicVersions)
    ? row.mutedLogicVersions.filter((item): item is FeedbackLogicVersion => isFeedbackLogicVersion(typeof item === "string" ? item : null))
    : [];
  return {
    record: FEEDBACK_RECORD,
    marks,
    muteAgent: row.muteAgent === true,
    mutedLogicVersions: [...new Set(versions)],
  };
}

export function applyFeedbackAction(
  current: OwnerFeedback,
  action: FeedbackAction,
  suggestionId: string,
  logicVersion: string | null,
): { ok: true; feedback: OwnerFeedback } | { ok: false; reason: string } {
  const next = parseOwnerFeedback(current);
  if (action === "useful" || action === "not_useful") {
    const marks = { ...next.marks };
    delete marks[suggestionId];
    marks[suggestionId] = action;
    const ids = Object.keys(marks);
    while (ids.length > FEEDBACK_MARK_CAP) {
      const drop = ids.shift();
      if (drop) delete marks[drop];
    }
    next.marks = marks;
    return { ok: true, feedback: next };
  }
  if (action === "mute_agent") {
    next.muteAgent = true;
    return { ok: true, feedback: next };
  }
  if (action === "unmute_agent") {
    next.muteAgent = false;
    return { ok: true, feedback: next };
  }
  if (!isFeedbackLogicVersion(logicVersion)) {
    return { ok: false, reason: "This signal cannot be muted." };
  }
  const versions = new Set(next.mutedLogicVersions);
  if (action === "mute_signal") versions.add(logicVersion);
  else versions.delete(logicVersion);
  next.mutedLogicVersions = [...versions];
  return { ok: true, feedback: next };
}

/** True when this owner has muted the agent or this suggestion's logic version. */
export function notificationMuted(feedback: OwnerFeedback, signalData: unknown): boolean {
  if (feedback.muteAgent) return true;
  const version = logicVersionFromSignalData(signalData);
  return isFeedbackLogicVersion(version) && feedback.mutedLogicVersions.includes(version);
}

export function isFeedbackAction(value: unknown): value is FeedbackAction {
  return typeof value === "string" && (FEEDBACK_ACTIONS as readonly string[]).includes(value);
}

export const FEEDBACK_SUGGESTION_ID = SUGGESTION_ID;
export const FEEDBACK_AGENT_ID = AGENT_ID;
