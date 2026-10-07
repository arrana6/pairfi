import { createRobinhoodObservationProvider } from "@/lib/agents/strategy/chain-provider";
import type { ObservationProvider } from "@/lib/agents/strategy/observations";
import { createPairBuilderGateway, type PairProposalGateway } from "@/lib/agents/strategy/proposals";
import { PrismaStrategyStore } from "@/lib/agents/strategy/prisma-store";
import { StrategyScheduler } from "@/lib/agents/strategy/scheduler";
import { MemoryStrategyStore, type StrategyStore } from "@/lib/agents/strategy/store";

export function createStrategyScheduler(input: {
  store?: StrategyStore;
  provider?: ObservationProvider;
  gateway?: PairProposalGateway;
  now?: () => Date;
  backoffMs?: (attempt: number) => number;
} = {}): StrategyScheduler {
  return new StrategyScheduler(
    input.store ?? new MemoryStrategyStore(),
    input.provider ?? createRobinhoodObservationProvider(),
    input.gateway ?? createPairBuilderGateway(),
    input.now,
    input.backoffMs,
  );
}

/** Persists definitions, runs, signals, suggestions, and activity in the agents database. */
export function createDurableStrategyScheduler(input: Omit<Parameters<typeof createStrategyScheduler>[0], "store"> = {}): StrategyScheduler {
  return createStrategyScheduler({ ...input, store: new PrismaStrategyStore() });
}
