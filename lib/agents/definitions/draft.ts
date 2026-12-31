import { parseSchedulePreset, type ValidationResult } from "@/lib/agents/definitions/schedule";
import { parseStrategyConfig } from "@/lib/agents/definitions/strategy";
import { getTemplate } from "@/lib/agents/definitions/templates";
import type { AgentDraft, TemplateId } from "@/lib/agents/definitions/types";
import { resolveProductTemplateId } from "@/lib/agents/new-launch-filter";

const NAME_MAX = 80;
const INSTRUCTIONS_MAX = 4000;
const DRAFT_KEYS = new Set(["templateId", "name", "instructions", "strategyConfig", "schedulePreset", "enabled", "ownerWallet"]);
const BLOCKED_KEYS = new Set(["sql", "query", "code", "cron", "script", "statement"]);
const WALLET = /^0x[a-f0-9]{40}$/;

export function parseName(input: unknown): ValidationResult<string> {
  if (typeof input !== "string") return { ok: false, issues: ["Enter a name."] };
  const name = input.trim();
  if (!name) return { ok: false, issues: ["Enter a name."] };
  if (name.length > NAME_MAX) return { ok: false, issues: [`Name must be ${NAME_MAX} characters or fewer.`] };
  if (/[\u0000-\u001F]/.test(name)) return { ok: false, issues: ["Name cannot include control characters."] };
  return { ok: true, value: name };
}

/** Stores the instruction text the user wrote. Leading and trailing space is removed. Wording is unchanged. */
export function parseInstructions(input: unknown): ValidationResult<string> {
  if (typeof input !== "string") return { ok: false, issues: ["Enter instructions."] };
  const instructions = input.trim();
  if (!instructions) return { ok: false, issues: ["Enter instructions."] };
  if (instructions.length > INSTRUCTIONS_MAX) {
    return { ok: false, issues: [`Instructions must be ${INSTRUCTIONS_MAX} characters or fewer.`] };
  }
  return { ok: true, value: instructions };
}

export function parseOwnerWallet(input: unknown): ValidationResult<string | null> {
  if (input == null || input === "") return { ok: true, value: null };
  if (typeof input !== "string" || !WALLET.test(input.trim().toLowerCase())) {
    return { ok: false, issues: ["Owner wallet must be an address string, or be left empty."] };
  }
  return { ok: true, value: input.trim().toLowerCase() };
}

export function parseTemplateId(input: unknown): ValidationResult<TemplateId> {
  if (typeof input === "string") {
    const resolved = resolveProductTemplateId(input);
    if (resolved) return { ok: true, value: resolved };
  }
  return { ok: false, issues: ["Choose a template."] };
}

export function parseDraft(input: unknown): ValidationResult<AgentDraft> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, issues: ["Agent configuration is invalid."] };
  }
  const record = input as Record<string, unknown>;
  const issues: string[] = [];
  for (const key of Object.keys(record)) {
    if (BLOCKED_KEYS.has(key.toLowerCase())) {
      issues.push("Agent configuration cannot include executable code.");
      continue;
    }
    if (!DRAFT_KEYS.has(key)) issues.push(`Unknown agent field: ${key}.`);
  }
  const templateId = parseTemplateId(record.templateId);
  const name = parseName(record.name);
  const instructions = parseInstructions(record.instructions);
  const strategyConfig = parseStrategyConfig(record.strategyConfig);
  const schedulePreset = parseSchedulePreset(record.schedulePreset);
  const ownerWallet = parseOwnerWallet(record.ownerWallet);
  if (typeof record.enabled !== "boolean") issues.push("Choose whether the agent is enabled.");
  for (const result of [templateId, name, instructions, strategyConfig, schedulePreset, ownerWallet]) {
    if (!result.ok) issues.push(...result.issues);
  }
  if (
    issues.length ||
    !templateId.ok ||
    !name.ok ||
    !instructions.ok ||
    !strategyConfig.ok ||
    !schedulePreset.ok ||
    !ownerWallet.ok ||
    typeof record.enabled !== "boolean"
  ) {
    return { ok: false, issues };
  }
  getTemplate(templateId.value);
  return {
    ok: true,
    value: {
      templateId: templateId.value,
      name: name.value,
      instructions: instructions.value,
      strategyConfig: strategyConfig.value,
      schedulePreset: schedulePreset.value,
      enabled: record.enabled,
      ownerWallet: ownerWallet.value,
    },
  };
}
