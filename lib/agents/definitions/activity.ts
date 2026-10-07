export const ACTIVITY_KINDS = [
  "AGENT_CREATED",
  "AGENT_UPDATED",
  "AGENT_PAUSED",
  "AGENT_RESUMED",
  "RUN_STARTED",
  "RUN_COMPLETED",
  "RUN_FAILED",
  "SIGNAL_FOUND",
  "SUGGESTION_CREATED",
  "PROPOSAL_CREATED",
] as const;

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

const LABELS: Record<ActivityKind, string> = {
  AGENT_CREATED: "Agent created",
  AGENT_UPDATED: "Agent updated",
  AGENT_PAUSED: "Agent paused",
  AGENT_RESUMED: "Agent resumed",
  RUN_STARTED: "Run started",
  RUN_COMPLETED: "Run completed",
  RUN_FAILED: "Run failed",
  SIGNAL_FOUND: "Signal found",
  SUGGESTION_CREATED: "Suggestion created",
  PROPOSAL_CREATED: "Proposal created",
};

export function activityLabel(kind: string): string | null {
  if ((ACTIVITY_KINDS as readonly string[]).includes(kind)) return LABELS[kind as ActivityKind];
  return null;
}

export function isActivityKind(kind: string): kind is ActivityKind {
  return activityLabel(kind) != null;
}
