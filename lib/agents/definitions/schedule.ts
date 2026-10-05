export const SCHEDULE_PRESETS = [
  { id: "every-5-minutes", label: "every 5 minutes", db: "EVERY_5_MINUTES", intervalMs: 5 * 60 * 1000 },
  { id: "every-15-minutes", label: "every 15 minutes", db: "EVERY_15_MINUTES", intervalMs: 15 * 60 * 1000 },
  { id: "hourly", label: "hourly", db: "HOURLY", intervalMs: 60 * 60 * 1000 },
  { id: "every-6-hours", label: "every 6 hours", db: "EVERY_6_HOURS", intervalMs: 6 * 60 * 60 * 1000 },
  { id: "daily", label: "daily", db: "DAILY", intervalMs: 24 * 60 * 60 * 1000 },
] as const;

export type SchedulePresetId = (typeof SCHEDULE_PRESETS)[number]["id"];
export type SchedulePresetDb = (typeof SCHEDULE_PRESETS)[number]["db"];

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; issues: string[] };

const BY_ID = new Map(SCHEDULE_PRESETS.map((preset) => [preset.id, preset]));
const BY_DB = new Map(SCHEDULE_PRESETS.map((preset) => [preset.db, preset]));

export function schedulePreset(id: SchedulePresetId) {
  const preset = BY_ID.get(id);
  if (!preset) throw new Error("Unknown schedule preset.");
  return preset;
}

export function scheduleLabel(id: SchedulePresetId): string {
  return schedulePreset(id).label;
}

export function scheduleIntervalMs(id: SchedulePresetId): number {
  return schedulePreset(id).intervalMs;
}

export function scheduleDbValue(id: SchedulePresetId): SchedulePresetDb {
  return schedulePreset(id).db;
}

export function scheduleIdFromDb(value: string): SchedulePresetId | null {
  return BY_DB.get(value as SchedulePresetDb)?.id ?? null;
}

/** Preset ids and their exact labels. Anything else, including cron text, is rejected. */
export function parseSchedulePreset(input: unknown): ValidationResult<SchedulePresetId> {
  if (typeof input !== "string") return { ok: false, issues: ["Choose a schedule preset."] };
  const normalized = input.trim().toLowerCase();
  const match = SCHEDULE_PRESETS.find((preset) => preset.id === normalized || preset.label === normalized);
  if (!match) return { ok: false, issues: ["Choose a schedule preset. Arbitrary cron text is not available."] };
  return { ok: true, value: match.id };
}

export function nextRunAt(now: Date, id: SchedulePresetId): string {
  return new Date(now.getTime() + scheduleIntervalMs(id)).toISOString();
}
