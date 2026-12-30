import type { AgentsDatabase } from "@/lib/agents/db";

export const MAX_ACTIVE_AGENTS = 5;
export const RUN_NOW_INTERVAL_MS = 60_000;
export class AgentLimitError extends Error {
  readonly status = 429;
}

export async function lockAgentOwner(db: AgentsDatabase, ownerId: string, now = new Date()) {
  await db.agentOwnerRuntime.upsert({ where: { ownerId }, create: { ownerId }, update: { updatedAt: now } });
}

export async function checkActiveLimit(db: AgentsDatabase, ownerId: string, excluding?: string) {
  const active = await db.agentDefinition.count({ where: { ownerId, enabled: true, ...(excluding ? { id: { not: excluding } } : {}) } });
  if (active >= MAX_ACTIVE_AGENTS) throw new AgentLimitError("The free plan supports up to 5 active agents. Pause an agent first.");
}
