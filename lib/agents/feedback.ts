/**
 * Owner feedback v0 lives on one AgentActivity row per agent.
 * metadata and payload hold the same JSON document. There is no new table.
 *
 * Limits:
 * - Mute is checked only inside persistSuggestionNotification. A host running an
 *   older build of that function does not gate until that build is updated.
 * - Existing AgentNotification and AgentEmailDelivery rows are left in place.
 * - Suggestions without agentLogicVersion are covered only by mute-this-agent.
 * - The mark map keeps at most 100 suggestion ids. A new id drops the oldest.
 * - This document is not exported, aggregated, or copied into Discovery.
 *
 * Client UI must import from `@/lib/agents/feedback-model` so Prisma never
 * enters the browser bundle.
 */
import type { Prisma } from "@/lib/generated/prisma/client";
import { agentsDatabase, withAgentsTransaction, type AgentsDatabase } from "@/lib/agents/db";
import { isAuthenticatedOwnerId } from "@/lib/auth/privy-session";
import {
  FEEDBACK_AGENT_ID,
  FEEDBACK_SUGGESTION_ID,
  applyFeedbackAction,
  emptyOwnerFeedback,
  feedbackActivityId,
  isFeedbackAction,
  logicVersionFromSignalData,
  parseOwnerFeedback,
  type OwnerFeedback,
  type OwnerFeedbackReader,
} from "@/lib/agents/feedback-model";

export * from "@/lib/agents/feedback-model";

export async function readOwnerFeedback(db: AgentsDatabase, agentId: string): Promise<OwnerFeedback> {
  const row = await db.agentActivity.findUnique({ where: { id: feedbackActivityId(agentId) } });
  if (!row) return emptyOwnerFeedback();
  return parseOwnerFeedback(row.metadata ?? row.payload);
}

export function durableFeedbackReader(): OwnerFeedbackReader {
  return { read: (agentId) => readOwnerFeedback(agentsDatabase(), agentId) };
}

export async function recordOwnerFeedback(
  ownerId: string,
  agentId: string,
  input: { suggestionId?: unknown; action?: unknown },
): Promise<{ status: number; body: { ownerFeedback: OwnerFeedback } | { error: string } }> {
  if (!isAuthenticatedOwnerId(ownerId)) return { status: 401, body: { error: "Sign in required." } };
  if (!FEEDBACK_AGENT_ID.test(agentId)) return { status: 404, body: { error: "Agent not found." } };
  const suggestionId = typeof input.suggestionId === "string" ? input.suggestionId.trim() : "";
  if (!isFeedbackAction(input.action) || !FEEDBACK_SUGGESTION_ID.test(suggestionId)) {
    return { status: 400, body: { error: "Feedback action is invalid." } };
  }
  const action = input.action;
  return withAgentsTransaction(async (db) => {
    const agent = await db.agentDefinition.findFirst({ where: { id: agentId, ownerId } });
    if (!agent) return { status: 404, body: { error: "Agent not found." } };
    const suggestion = await db.agentSuggestion.findUnique({ where: { id: suggestionId } });
    if (!suggestion || suggestion.definitionId !== agentId) return { status: 404, body: { error: "Suggestion not found." } };
    const applied = applyFeedbackAction(
      await readOwnerFeedback(db, agentId),
      action,
      suggestionId,
      logicVersionFromSignalData(suggestion.signalData),
    );
    if (!applied.ok) return { status: 400, body: { error: applied.reason } };
    const json = applied.feedback as Prisma.InputJsonValue;
    await db.agentActivity.upsert({
      where: { id: feedbackActivityId(agentId) },
      create: {
        id: feedbackActivityId(agentId),
        agentId,
        kind: "AGENT_UPDATED",
        summary: "",
        payload: json,
        metadata: json,
      },
      update: { payload: json, metadata: json },
    });
    return { status: 200, body: { ownerFeedback: applied.feedback } };
  });
}
