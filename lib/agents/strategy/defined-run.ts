import type { AgentRunHandoff } from "@/lib/agents/definitions/executor";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";
import { createRobinhoodObservationProvider } from "@/lib/agents/strategy/chain-provider";
import { strategyDefinitionFromRecord } from "@/lib/agents/strategy/from-definition";
import { createStrategyScheduler } from "@/lib/agents/strategy/index";
import { PrismaStrategyStore } from "@/lib/agents/strategy/prisma-store";
import { MemoryStrategyStore, type StrategyStore } from "@/lib/agents/strategy/store";
import { StrategyRejectedError, type AgentRun } from "@/lib/agents/strategy/types";

/** Runs a product agent through the strategy engine. It does not sign or submit a transaction. */
export async function executeDefinedAgentRun(handoff: AgentRunHandoff): Promise<AgentRun> {
  const record = await (await getAgentDefinitionStore()).getDefinition(handoff.ownerId, handoff.agentId);
  if (!record) throw new StrategyRejectedError("Agent not found.");
  const definition = strategyDefinitionFromRecord(record);
  const store: StrategyStore = process.env.AGENTS_DATABASE_URL?.trim() ? new PrismaStrategyStore() : new MemoryStrategyStore();
  if (!(await store.getDefinition(definition.id))) await store.saveDefinition(definition);
  return createStrategyScheduler({
    store,
    provider: createRobinhoodObservationProvider(),
  }).runNow(definition.id);
}
