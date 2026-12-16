/** Server defaults fit a constrained Preview; these are budgets, not extra capacity. */
export const DISCOVERY_CHART_INTERVALS = ["5m", "1h", "1d"] as const;
export type StorageMode = "normal" | "pressure" | "critical";
export type StoragePolicy = ReturnType<typeof discoveryStoragePolicy>;
function number(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}
export function discoveryStoragePolicy() {
  const softMb = number("DISCOVERY_STORAGE_SOFT_LIMIT_MB", 400, 32, 1_000_000);
  return {
    rawHours: number("DISCOVERY_RAW_SWAP_RETENTION_HOURS", 2, 0, 24),
    candleHours: {
      "5m": number("DISCOVERY_CANDLE_5M_HOURS", 48, 1, 168),
      "1h": number("DISCOVERY_CANDLE_1H_HOURS", 168, 1, 720),
      "1d": number("DISCOVERY_CANDLE_1D_HOURS", 720, 24, 2160),
    },
    metricHours: 26, // Complete five-minute buckets for 24h, plus overlap/maintenance slack.
    softBytes: softMb * 1024 ** 2,
    criticalBytes: (softMb + number("DISCOVERY_STORAGE_RESERVE_MB", 32, 1, 1024)) * 1024 ** 2,
    batch: Math.floor(number("DISCOVERY_RETENTION_BATCH", 500, 1, 2000)),
    cadenceMs: number("DISCOVERY_RETENTION_INTERVAL_SECONDS", 30, 10, 3600) * 1000,
    enabled: process.env.DISCOVERY_RETENTION_ENABLED !== "0",
    fullBackoffMs: number("DISCOVERY_STORAGE_FULL_BACKOFF_SECONDS", 300, 60, 3600) * 1000,
  };
}
export function modeForBytes(bytes: number, policy = discoveryStoragePolicy()): StorageMode {
  return bytes >= policy.criticalBytes ? "critical" : bytes >= policy.softBytes ? "pressure" : "normal";
}
export function derivedWrites(mode: StorageMode) {
  return { metrics: mode !== "critical", swaps: mode === "normal", candles: mode === "normal", snapshots: false };
}

/**
 * Ingest filter for raw swap rows. This is not cleanup: DISCOVERY_RETENTION_ENABLED
 * does not change it. Swaps older than rawHours are not inserted. rawHours 0 inserts none.
 */
export function selectRawSwapsForPersist<T extends { timestamp: Date }>(
  swaps: readonly T[],
  now: Date,
  policy = discoveryStoragePolicy(),
): T[] {
  if (policy.rawHours <= 0) return [];
  const cutoff = now.getTime() - policy.rawHours * 3_600_000;
  return swaps.filter((swap) => swap.timestamp.getTime() >= cutoff);
}
