import { AsyncLocalStorage } from "node:async_hooks";
import type { AgentRun } from "@/lib/agents/strategy/types";
export const strategyRunAttempt = new AsyncLocalStorage<AgentRun>();
