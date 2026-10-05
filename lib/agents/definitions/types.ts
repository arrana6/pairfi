import type { ActivityKind } from "@/lib/agents/definitions/activity";
import type { SchedulePresetId } from "@/lib/agents/definitions/schedule";
import type { StrategyConfig } from "@/lib/agents/definitions/strategy";

export const TEMPLATE_IDS = [
  "new-launch-hunter",
  "whale-watcher",
  "momentum-scout",
  "rwa-scout",
  "pair-hunter",
  "custom",
] as const;

export type TemplateId = (typeof TEMPLATE_IDS)[number];

export const SIGNAL_CATEGORIES = [
  "new_launch",
  "liquidity",
  "volume",
  "volume_growth",
  "holder_growth",
  "wallet_accumulation",
  "whale_activity",
  "momentum",
  "rwa",
  "tokenized_stock",
  "pair_availability",
  "pairfi_market",
  "age",
  "confidence",
] as const;

export type SignalCategory = (typeof SIGNAL_CATEGORIES)[number];

export const SIGNAL_LABELS: Record<SignalCategory, string> = {
  new_launch: "New launch",
  liquidity: "Liquidity",
  volume: "Volume",
  volume_growth: "Volume growth",
  holder_growth: "Holder growth",
  wallet_accumulation: "Wallet accumulation",
  whale_activity: "Whale activity",
  momentum: "Momentum",
  rwa: "RWA",
  tokenized_stock: "Tokenized stock",
  pair_availability: "Pair availability",
  pairfi_market: "PairFi market",
  age: "Age",
  confidence: "Confidence",
};

export const RUN_STATUSES = ["requested", "running", "completed", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  requested: "Requested",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
};

export const RUN_STATUS_DB = {
  requested: "REQUESTED",
  running: "RUNNING",
  completed: "COMPLETED",
  failed: "FAILED",
} as const;

export type AgentDraft = {
  templateId: TemplateId;
  name: string;
  instructions: string;
  strategyConfig: StrategyConfig;
  schedulePreset: SchedulePresetId;
  enabled: boolean;
  ownerWallet: string | null;
};

export type AgentDefinitionRecord = {
  id: string;
  ownerId: string;
  ownerWallet: string | null;
  name: string;
  template: TemplateId;
  instructions: string;
  strategyConfig: StrategyConfig;
  schedulePreset: SchedulePresetId;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
};

export type AgentRunRecord = {
  id: string;
  agentId: string;
  startedAt: string;
  completedAt: string | null;
  status: RunStatus;
  scannedAssets: number;
  scannedPools: number;
  scannedWallets: number;
  signalsGenerated: number;
  suggestionsCreated: number;
  errorSummary: string | null;
  metadata: Record<string, unknown>;
};

export type AgentActivityRecord = {
  id: string;
  agentId: string;
  kind: ActivityKind;
  createdAt: string;
  metadata: Record<string, unknown>;
};

export type RelatedItem = {
  id: string;
  title: string;
  createdAt: string;
};

export type AgentRelatedReadModel = {
  discoveries: readonly RelatedItem[];
  suggestions: readonly RelatedItem[];
  proposals: readonly RelatedItem[];
};

/** Agent C fills this when it can attach real discoveries, suggestions, and proposals. */
export interface AgentRelatedReader {
  read(agentId: string): Promise<AgentRelatedReadModel>;
}

export const emptyAgentRelatedReader: AgentRelatedReader = {
  async read() {
    return { discoveries: [], suggestions: [], proposals: [] };
  },
};
