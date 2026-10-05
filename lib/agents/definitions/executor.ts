import type { SchedulePresetId } from "@/lib/agents/definitions/schedule";
import type { StrategyCompilation, StrategyConfig } from "@/lib/agents/definitions/strategy";
import type { TemplateId } from "@/lib/agents/definitions/types";

/** Payload Agent C can accept. This layer records the request and does not scan or trade. */
export type AgentRunHandoff = {
  runId: string;
  agentId: string;
  ownerId: string;
  template: TemplateId;
  instructions: string;
  strategyConfig: StrategyConfig;
  schedulePreset: SchedulePresetId;
  compilation: StrategyCompilation;
};

export interface AgentRunWorker {
  acceptRun(handoff: AgentRunHandoff): Promise<void>;
}

export const noopAgentRunWorker: AgentRunWorker = {
  async acceptRun() {},
};
