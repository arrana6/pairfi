/**
 * Browser draft persistence for the create-agent flow.
 * Stores only a validated draft. Invalid, blocked, or secret-bearing payloads are dropped.
 * This is not agent execution storage and does not scan.
 */
import { parseDraft } from "@/lib/agents/definitions/draft";
import type { SchedulePresetId } from "@/lib/agents/definitions/schedule";
import type { StrategyConfig } from "@/lib/agents/definitions/strategy";
import type { TemplateId } from "@/lib/agents/definitions/types";

export const CREATE_DRAFT_STORAGE_KEY = "pairfi.agents.create-draft.v1";

export type CreateDraftRecord = {
  version: 1;
  step: 1 | 2 | 3 | 4 | 5;
  templateId: TemplateId;
  name: string;
  instructions: string;
  strategy: StrategyConfig;
  schedulePreset: SchedulePresetId;
  enabled: boolean;
};

type DraftStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/** Drop drafts that carry signing material, bearer tokens, or database URLs. */
const BLOCKED = /private[\s_-]*key|Bearer\s|postgres(?:ql)?:\/\//i;

export function parseCreateDraftRecord(input: unknown): CreateDraftRecord | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  if (record.version !== 1) return null;
  const step = record.step;
  if (step !== 1 && step !== 2 && step !== 3 && step !== 4 && step !== 5) return null;
  const parsed = parseDraft({
    templateId: record.templateId,
    name: record.name,
    instructions: record.instructions,
    strategyConfig: record.strategy,
    schedulePreset: record.schedulePreset,
    enabled: record.enabled,
  });
  if (!parsed.ok) return null;
  const serialized = JSON.stringify(record);
  if (BLOCKED.test(serialized)) return null;
  return {
    version: 1,
    step,
    templateId: parsed.value.templateId,
    name: parsed.value.name,
    instructions: parsed.value.instructions,
    strategy: parsed.value.strategyConfig,
    schedulePreset: parsed.value.schedulePreset,
    enabled: parsed.value.enabled,
  };
}

export function readCreateDraft(storage: DraftStorage | null | undefined): CreateDraftRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CREATE_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    return parseCreateDraftRecord(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function writeCreateDraft(storage: DraftStorage | null | undefined, input: unknown): boolean {
  if (!storage) return false;
  const parsed = parseCreateDraftRecord(input);
  if (!parsed) return false;
  try {
    storage.setItem(CREATE_DRAFT_STORAGE_KEY, JSON.stringify(parsed));
    return true;
  } catch {
    return false;
  }
}

export function clearCreateDraft(storage: DraftStorage | null | undefined): void {
  if (!storage) return;
  try {
    storage.removeItem(CREATE_DRAFT_STORAGE_KEY);
  } catch {
    // Storage can be unavailable; the in-memory form stays usable.
  }
}

export function browserDraftStorage(): DraftStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

let snapshotRaw: string | null | undefined;
let snapshotValue: CreateDraftRecord | null = null;

/** Cached snapshot for useSyncExternalStore. Same stored text returns the same object. */
export function readCreateDraftSnapshot(storage: DraftStorage | null | undefined = browserDraftStorage()): CreateDraftRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CREATE_DRAFT_STORAGE_KEY);
    if (raw === snapshotRaw) return snapshotValue;
    snapshotRaw = raw;
    snapshotValue = raw ? parseCreateDraftRecord(JSON.parse(raw) as unknown) : null;
    return snapshotValue;
  } catch {
    snapshotRaw = undefined;
    snapshotValue = null;
    return null;
  }
}

export function subscribeCreateDraft(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const listener = () => {
    snapshotRaw = undefined;
    onStoreChange();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}
