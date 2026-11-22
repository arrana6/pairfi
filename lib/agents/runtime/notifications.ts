import type { Prisma } from "@/lib/generated/prisma/client";
import { isSelfPair } from "@/lib/agents/asset-identity";
import { agentsDatabase, withAgentsTransaction, type AgentsDatabase } from "@/lib/agents/db";
import { notificationMuted, readOwnerFeedback } from "@/lib/agents/feedback";
import { notificationTarget } from "@/lib/agents/pool-watcher";
import type { AgentSuggestion } from "@/lib/agents/live/types";
import { isAuthenticatedOwnerId } from "@/lib/auth/privy-session";
import { randomUUID } from "node:crypto";

export function qualifyingSuggestion(s: AgentSuggestion) {
  return !isSelfPair(s) && s.status === "SUGGESTED" && s.score >= 70 && s.confidence >= 40 &&
    ["OPPORTUNITY", "PROPOSE_PAIR", "AVOID"].includes(s.suggestedAction ?? "");
}

/** Called inside the same transaction as the suggestion. Completion itself never notifies. */
export async function persistSuggestionNotification(db: AgentsDatabase, s: AgentSuggestion) {
  if (!s.definitionId || !qualifyingSuggestion(s)) return;
  const agent = await db.agentDefinition.findUnique({ where: { id: s.definitionId } });
  if (!agent || !isAuthenticatedOwnerId(agent.ownerId)) return;
  if (notificationMuted(await readOwnerFeedback(db, agent.id), s.signalData)) return;
  const id = `suggestion:${s.id}`;
  const summary = s.rationale.slice(0, 2).join(" ").slice(0, 500) || `${s.suggestedAction}: ${s.baseSymbol}`;
  const reviewPath = `/agents/my/${encodeURIComponent(agent.id)}?suggestion=${encodeURIComponent(s.id)}`;
  const deepLink = notificationTarget(s.signalData, reviewPath);
  await db.agentNotification.createMany({ skipDuplicates: true, data: {
    id, ownerId: agent.ownerId, agentId: agent.id, suggestionId: s.id, subjectRef: s.subjectRef ?? s.baseToken,
    market: `${s.baseSymbol}/${s.quoteSymbol}`, score: s.score, summary, deepLink, createdAt: new Date(s.createdAt),
  } });
  const preference = await db.agentNotificationPreference.findUnique({ where: { ownerId: agent.ownerId } });
  if (!preference?.emailEnabled || !preference.verifiedEmail) return;
  const payload: AgentEmail = { agentName: agent.name, market: `${s.baseSymbol}/${s.quoteSymbol}`, score: s.score, whyNow: summary, reviewPath };
  await db.agentEmailDelivery.createMany({ skipDuplicates: true, data: {
    id, notificationId: id, ownerId: agent.ownerId, recipient: preference.verifiedEmail, payload: payload as Prisma.InputJsonValue,
  } });
}

export async function listNotifications(ownerId: string, before?: Date) {
  return agentsDatabase().agentNotification.findMany({
    where: { ownerId, ...(before ? { createdAt: { lt: before } } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
  });
}
export async function readNotification(ownerId: string, id: string, read: boolean) {
  return (await agentsDatabase().agentNotification.updateMany({ where: { id, ownerId }, data: { readAt: read ? new Date() : null } })).count === 1;
}

export type AgentEmail = { agentName: string; market: string; score: number; whyNow: string; reviewPath: string };
/** The provider must honor the persistent idempotencyKey, including after a lost acknowledgement. */
export interface AgentEmailProvider {
  send(input: { recipient: string; email: AgentEmail; idempotencyKey: string }): Promise<void>;
}

/** No provider means durable pending rows, with no attempts consumed. */
export async function deliverAgentEmails(provider?: AgentEmailProvider, now = new Date()) {
  if (!provider) return 0;
  const db = agentsDatabase();
  const pending = await db.agentEmailDelivery.findMany({ where: { OR: [
    { status: "PENDING", nextAttemptAt: { lte: now } }, { status: "SENDING", leaseUntil: { lte: now } },
  ] }, orderBy: { nextAttemptAt: "asc" }, take: 20 });
  let delivered = 0;
  for (const row of pending) {
    if (row.attempts >= 5) {
      await db.agentEmailDelivery.updateMany({ where: { id: row.id, status: row.status, claimToken: row.claimToken, attempts: row.attempts }, data: { status: "FAILED", leaseUntil: null, lastError: "Delivery attempt limit reached." } });
      continue;
    }
    const claimToken = randomUUID();
    const claimed = await db.agentEmailDelivery.updateMany({ where: { id: row.id, status: row.status, claimToken: row.claimToken, attempts: row.attempts }, data: {
      status: "SENDING", claimToken, attempts: { increment: 1 }, leaseUntil: new Date(now.getTime() + 60_000),
    } });
    if (!claimed.count) continue;
    try {
      const preference = await db.agentNotificationPreference.findUnique({ where: { ownerId: row.ownerId } });
      if (!preference?.emailEnabled || preference.verifiedEmail !== row.recipient) {
        await db.agentEmailDelivery.updateMany({ where: { id: row.id, claimToken }, data: { status: "CANCELLED", leaseUntil: null } });
        continue;
      }
      await provider.send({ recipient: row.recipient, email: row.payload as AgentEmail, idempotencyKey: row.id });
      await db.agentEmailDelivery.updateMany({ where: { id: row.id, claimToken }, data: { status: "DELIVERED", deliveredAt: new Date(), leaseUntil: null, lastError: null } });
      delivered++;
    } catch {
      const attempts = row.attempts + 1;
      await db.agentEmailDelivery.updateMany({ where: { id: row.id, claimToken }, data: {
        status: attempts >= 5 ? "FAILED" : "PENDING", leaseUntil: null, claimToken: null, lastError: "Email provider failed.",
        nextAttemptAt: new Date(now.getTime() + Math.min(3_600_000, 60_000 * 2 ** attempts)),
      } });
    }
  }
  return delivered;
}

/** Trusted identity adapter only; there is deliberately no arbitrary-email HTTP setter. */
export async function setVerifiedAgentEmail(ownerId: string, verifiedEmail: string, enabled: boolean) {
  if (!isAuthenticatedOwnerId(ownerId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedEmail)) throw new Error("Verified identity required.");
  await withAgentsTransaction(async (db) => {
    await db.agentNotificationPreference.upsert({ where: { ownerId }, create: { ownerId, verifiedEmail, emailEnabled: enabled }, update: { verifiedEmail, emailEnabled: enabled } });
  });
}
