import { parseName } from "@/lib/agents/definitions/draft";
import type { SchedulePresetId } from "@/lib/agents/definitions/schedule";
import type { StrategyConfig } from "@/lib/agents/definitions/strategy";
import { getTemplate, templateDbValue } from "@/lib/agents/definitions/templates";
import type { TemplateId } from "@/lib/agents/definitions/types";
import { compileStrategy } from "@/lib/agents/strategy/compile";
import type { StrategyType } from "@/lib/agents/strategy/types";
import { previewInstruction, type InstructionPreview } from "@/lib/terminal/instruction-preview";
import { withMarketScope, type MarketScope } from "@/lib/terminal/market-scope";

export type WatchId = "momentum" | "whales" | "liquidity" | "volume" | "new-buyers" | "risk" | "social" | "custom";

export type WatchPreset = {
  id: WatchId;
  label: string;
  detail: string;
  supported: boolean;
  unavailable?: string;
};

export const WATCH_PRESETS: readonly WatchPreset[] = [
  {
    id: "momentum",
    label: "Pool Watcher",
    detail: "Uses the Momentum Scout engine on this market: volume, liquidity, and the attached window. This agent is stored in pairfi_agents, not the browser Watchlist.",
    supported: true,
  },
  {
    id: "whales",
    label: "Watch Whales",
    detail: "Uses the Whale Watcher template: accumulation, distribution, and wallet activity.",
    supported: true,
  },
  {
    id: "liquidity",
    label: "Watch Liquidity",
    detail: "Uses liquidity health. A separate liquidity-drop percentage is not a supported filter.",
    supported: true,
  },
  {
    id: "volume",
    label: "Watch Volume",
    detail: "Uses volume growth. A 15-minute doubling rule is not a supported signal.",
    supported: true,
  },
  {
    id: "new-buyers",
    label: "Watch New Buyers",
    detail: "Uses holder growth. A separate new-buyer feed is not available.",
    supported: true,
  },
  {
    id: "risk",
    label: "Watch Risk",
    detail: "Uses liquidity health and wallet distribution. A risk score is not available.",
    supported: true,
  },
  {
    id: "social",
    label: "Watch Social",
    detail: "Social and sentiment signals are not available.",
    supported: false,
    unavailable: "Social and sentiment signals are not available. PairFi will not save a watch that pretends to read posts.",
  },
  {
    id: "custom",
    label: "Custom Watch",
    detail: "Write a watch in your own words. Only signals the existing compiler accepts are saved.",
    supported: true,
  },
];

export type AgentDraftBody = {
  templateId: TemplateId;
  name: string;
  instructions: string;
  strategyConfig: StrategyConfig;
  schedulePreset: SchedulePresetId;
  enabled: true;
};

const CUSTOM_BODIES: Record<"liquidity" | "volume" | "new-buyers" | "risk", { name: string; instructions: string }> = {
  liquidity: {
    name: "Liquidity watch",
    instructions: "Watch healthy liquidity on Robinhood Chain assets.",
  },
  volume: {
    name: "Volume growth watch",
    instructions: "Watch increasing volume and volume growth on Robinhood Chain assets.",
  },
  "new-buyers": {
    name: "Holder growth watch",
    instructions: "Watch growing holders and holder growth on Robinhood Chain assets. Holder growth is the supported signal for this watch.",
  },
  risk: {
    name: "Liquidity and distribution watch",
    instructions: "Watch healthy liquidity and distribution on Robinhood Chain assets. This watch uses liquidity health and distribution.",
  },
};

export function presetDraft(id: WatchId, scope: MarketScope): { ok: true; draft: AgentDraftBody } | { ok: false; reason: string } {
  const preset = WATCH_PRESETS.find((item) => item.id === id);
  if (!preset?.supported || id === "custom" || id === "social") {
    return { ok: false, reason: preset?.unavailable ?? "This watch cannot be saved from a preset." };
  }
  if (id === "momentum" || id === "whales") {
    const template = getTemplate(id === "momentum" ? "momentum-scout" : "whale-watcher");
    return finishDraft({
      templateId: template.id,
      name: scopedName(id === "momentum" ? "Pool Watcher" : template.title, scope),
      instructions: withMarketScope(template.instructions, scope),
      strategyConfig: template.strategyConfig,
      schedulePreset: template.schedulePreset,
      strategyType: templateDbValue(template.id),
    });
  }
  const body = CUSTOM_BODIES[id];
  const instructions = withMarketScope(body.instructions, scope);
  const preview = previewInstruction(body.instructions, scope);
  if (!preview.ok || !preview.templateId || !preview.strategyConfig) {
    return { ok: false, reason: preview.reason ?? "This watch did not match a supported signal." };
  }
  return finishDraft({
    templateId: preview.templateId,
    name: scopedName(body.name, scope),
    instructions,
    strategyConfig: preview.strategyConfig,
    schedulePreset: "hourly",
    strategyType: templateDbValue(preview.templateId),
  });
}

export function customDraft(input: {
  text: string;
  scope: MarketScope | null;
  preview: InstructionPreview;
}): { ok: true; draft: AgentDraftBody } | { ok: false; reason: string } {
  if (!input.preview.ok || !input.preview.templateId || !input.preview.strategyConfig) {
    return { ok: false, reason: input.preview.reason ?? "This instruction did not match a supported signal." };
  }
  const template = getTemplate(input.preview.templateId);
  const name = input.scope ? scopedName(template.title, input.scope) : template.title;
  return finishDraft({
    templateId: input.preview.templateId,
    name,
    instructions: withMarketScope(input.text, input.scope),
    strategyConfig: input.preview.strategyConfig,
    schedulePreset: template.schedulePreset,
    strategyType: templateDbValue(input.preview.templateId),
  });
}

function finishDraft(input: Omit<AgentDraftBody, "enabled"> & { strategyType: StrategyType }): { ok: true; draft: AgentDraftBody } | { ok: false; reason: string } {
  const name = parseName(input.name);
  if (!name.ok) return { ok: false, reason: name.issues[0] ?? "Enter a name." };
  const compiled = compileStrategy({ strategyType: input.strategyType, instructions: input.instructions });
  if (!compiled.ok) return { ok: false, reason: compiled.reason };
  return {
    ok: true,
    draft: {
      templateId: input.templateId,
      name: name.value,
      instructions: input.instructions,
      strategyConfig: input.strategyConfig,
      schedulePreset: input.schedulePreset,
      enabled: true,
    },
  };
}

function scopedName(title: string, scope: MarketScope): string {
  const suffix = ` · ${scope.pairLabel}`;
  const room = 80 - suffix.length;
  const head = room > 0 ? title.slice(0, room) : title.slice(0, 80);
  return room > 0 ? `${head}${suffix}` : head;
}
