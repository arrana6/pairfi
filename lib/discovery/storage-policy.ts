/** Server defaults fit a constrained Preview; these are budgets, not extra capacity. */
/** Intervals written from swaps. 6h is not stored. */
export const DISCOVERY_STORED_INTERVALS = ["5m", "1h", "1d"] as const;
/** Chart requests. 6h is rolled up from stored 1h candles at read time. */
export const DISCOVERY_CHART_INTERVALS = ["5m", "1h", "6h", "1d"] as const;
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
    /**
     * observe: compute budgets and do not delete rows.
     * apply: existing bounded purge of raw swaps, old candles, old metric buckets, and liquidity snapshots.
     * Receipts are never purged. They are the idempotency record (tx, block, log index, side).
     */
    evidenceMode: process.env.DISCOVERY_EVIDENCE_RETENTION_MODE === "apply" ? "apply" as const : "observe" as const,
    fullBackoffMs: number("DISCOVERY_STORAGE_FULL_BACKOFF_SECONDS", 300, 60, 3600) * 1000,
  };
}

/**
 * Planning numbers. Raw size and swap rate are the 2026-09-22 measurement.
 * Header size is 40 MiB / 92,557 stored canonical rows (~432 bytes).
 * Block rate is the 2026-11-23 12:16Z sample: head +533 in one minute.
 * These functions describe a future bound. They do not delete rows.
 */
export const EVIDENCE_PLAN_RATES = {
  swapsPerHour: 10_788,
  rawBytes: 933,
  receiptBytes: 180,
  headerBytes: 432,
  blocksPerMinute: 533,
} as const;

export function estimateEvidenceFootprint(swapsPerHour = EVIDENCE_PLAN_RATES.swapsPerHour) {
  const rawBytes = EVIDENCE_PLAN_RATES.rawBytes;
  const receiptBytes = EVIDENCE_PLAN_RATES.receiptBytes;
  const headerBytes = EVIDENCE_PLAN_RATES.headerBytes;
  const mib = (rows: number, bytes: number) => (rows * bytes) / 1024 ** 2;
  const blocksPerDay = EVIDENCE_PLAN_RATES.blocksPerMinute * 60 * 24;
  const headerRowsPerDay = blocksPerDay * 2;
  return {
    rawTwoHoursMiB: mib(swapsPerHour * 2, rawBytes),
    rawDayMiB: mib(swapsPerHour * 24, rawBytes),
    receiptsPerDayMiB: mib(swapsPerHour * 24, receiptBytes),
    receiptsPerYearGiB: mib(swapsPerHour * 24 * 365, receiptBytes) / 1024,
    headersPerDayMiB: mib(headerRowsPerDay, headerBytes),
    headersPerYearGiB: mib(headerRowsPerDay * 365, headerBytes) / 1024,
    receiptsHot30dMiB: mib(swapsPerHour * 24 * 30, receiptBytes),
    headersHot30dGiB: mib(headerRowsPerDay * 30, headerBytes) / 1024,
  };
}

/**
 * Bound what a future archival job would be allowed to move.
 * executes and purgeExistingRows stay false. No caller may delete from this plan.
 * Receipts stay the idempotency record (chain, tx, log index, side, block).
 * Canonical headers stay the reorg record (number, hash, parent hash).
 */
export function evidenceArchivalPlan() {
  return {
    executes: false as const,
    purgeExistingRows: false as const,
    evidenceMode: "observe" as const,
    rawHours: 2,
    candleHours: { "5m": 48, "1h": 168, "1d": 720 },
    receipts: {
      hotHours: 24 * 30,
      keptColumns: ["chainId", "txHash", "logIndex", "side", "blockNumber"] as const,
      quantities: "Amounts and prices stay on the 2h raw swap tape and on retained candles. Receipts do not store amounts.",
      reorgBlocks: 64,
      cold: "append-only copy of idempotency keys after 30d, outside the hot table",
    },
    headers: {
      reorgTail: 64,
      confirmations: 8,
      hotDays: 30,
      coldAnchorEveryBlocks: 1_000,
      cold: "one hash anchor per 1,000 blocks after the 30d hot window",
    },
  };
}

/** Observe mode and this plan never delete. Apply still does not touch receipts or canonical headers. */
export function retentionDeletesTable(table: "DiscoveredSwap" | "DiscoveredCandle" | "DiscoveryMetricBucket" | "LiquiditySnapshot" | "DiscoverySwapReceipt" | "CanonicalBlock"): boolean {
  if (table === "DiscoverySwapReceipt" || table === "CanonicalBlock") return false;
  return discoveryStoragePolicy().evidenceMode === "apply";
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
