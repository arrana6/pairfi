/**
 * Historical V2 metrics from durable events.
 * Supported: raw token0 and token1 volume, swap count, sync count, and the
 * last reserves in a candle when a Sync was stored.
 * Unavailable: USD, decimal-adjusted price, buy/sell side, and liquidity valuation.
 * The live indexer does not import this module.
 */
import { bucketStartUtc } from "./candles";
import type { HistoricalV2EventDraft } from "./historical-store";
import { WriterConfigError } from "./writer-controls";

export const HISTORICAL_V2_METRIC_CURSOR_ID = "4663:uniswap-v2-events-metrics";
export const HISTORICAL_METRIC_INTERVALS = ["5m", "1h", "1d"] as const;
export const HISTORICAL_METRIC_BATCH = 200n;
export const HISTORICAL_METRIC_MAX_WINDOWS = 20;
export const HISTORICAL_METRIC_MAX_SPAN = 2_000n;

export type HistoricalMetricInterval = (typeof HISTORICAL_METRIC_INTERVALS)[number];

export type HistoricalMetricBucket = {
  chainId: number;
  poolAddress: string;
  interval: HistoricalMetricInterval;
  openTime: Date;
  swapCount: number;
  volume0: string;
  volume1: string;
  syncCount: number;
  reserve0Close: string | null;
  reserve1Close: string | null;
};

export type HistoricalMetricCursor = {
  id: typeof HISTORICAL_V2_METRIC_CURSOR_ID;
  lastBlock: bigint;
  since: Date | null;
  through: Date;
};

export type MetricPlanBlock =
  | "event-coverage-behind"
  | "metric-gap"
  | "metric-ahead"
  | null;

export type MetricPlan = {
  from: bigint;
  to: bigint;
  blocked: MetricPlanBlock;
  done: boolean;
};

export type MetricControls = {
  from: bigint;
  to: bigint;
  maxWindows: number;
};

const RAW = /^(0|[1-9][0-9]*)$/;

function requiredBlock(value: string | undefined, name: string): bigint {
  if (!value || !/^[0-9]+$/.test(value)) {
    throw new WriterConfigError(`${name} is required and must be a non-negative integer block.`);
  }
  return BigInt(value);
}

export function resolveHistoricalMetricControls(env: Record<string, string | undefined>): MetricControls {
  if (env.DISCOVERY_HISTORICAL_METRICS !== "1") {
    throw new WriterConfigError(
      "Historical V2 metrics are off. Refusing to start. Set DISCOVERY_HISTORICAL_METRICS=1 only for one explicit invocation.",
    );
  }
  const from = requiredBlock(env.DISCOVERY_METRICS_FROM, "DISCOVERY_METRICS_FROM");
  const to = requiredBlock(env.DISCOVERY_METRICS_TO, "DISCOVERY_METRICS_TO");
  if (to < from) throw new WriterConfigError("DISCOVERY_METRICS_TO is below DISCOVERY_METRICS_FROM.");
  if (to - from + 1n > HISTORICAL_METRIC_MAX_SPAN) {
    throw new WriterConfigError(`Historical metrics span exceeds ${HISTORICAL_METRIC_MAX_SPAN.toString()} blocks.`);
  }
  const raw = env.DISCOVERY_METRICS_MAX_WINDOWS;
  if (!raw || !/^[0-9]+$/.test(raw)) {
    throw new WriterConfigError(`DISCOVERY_METRICS_MAX_WINDOWS is required and must be an integer from 1 to ${HISTORICAL_METRIC_MAX_WINDOWS}.`);
  }
  const maxWindows = Number(raw);
  if (maxWindows < 1 || maxWindows > HISTORICAL_METRIC_MAX_WINDOWS) {
    throw new WriterConfigError(`DISCOVERY_METRICS_MAX_WINDOWS is required and must be an integer from 1 to ${HISTORICAL_METRIC_MAX_WINDOWS}.`);
  }
  return { from, to, maxWindows };
}

/** The next metric block is the event start, or one past the metric cursor. It cannot skip or pass events. */
export function planHistoricalV2Metrics(input: {
  eventStart: bigint | null;
  eventLast: bigint | null;
  metricLast: bigint | null;
  requestedFrom: bigint;
  requestedTo: bigint;
  batch?: bigint;
}): MetricPlan {
  const batch = input.batch && input.batch > 0n ? input.batch : HISTORICAL_METRIC_BATCH;
  const base = { from: input.requestedFrom, to: input.requestedFrom };
  if (input.eventStart == null || input.eventLast == null) {
    return { ...base, blocked: "event-coverage-behind", done: false };
  }
  if (input.metricLast != null && input.metricLast > input.eventLast) {
    return { ...base, blocked: "metric-ahead", done: false };
  }
  const next = input.metricLast == null ? input.eventStart : input.metricLast + 1n;
  if (next > input.eventLast) return { from: next, to: input.eventLast, blocked: null, done: true };
  if (input.requestedFrom !== next) return { ...base, blocked: "metric-gap", done: false };
  const target = input.requestedTo < input.eventLast ? input.requestedTo : input.eventLast;
  if (next > target) return { from: next, to: target, blocked: null, done: true };
  const last = next + batch - 1n;
  const to = last < target ? last : target;
  return { from: next, to, blocked: null, done: false };
}

function addRaw(left: string, right: string): string {
  return (BigInt(left) + BigInt(right)).toString();
}

function raw(value: string | null, label: string): string {
  if (value == null) throw new Error(`Historical metric refused a missing ${label}.`);
  const trimmed = value.trim();
  if (RAW.test(trimmed)) return trimmed;
  if (/^\d+\.0+$/.test(trimmed)) return trimmed.slice(0, trimmed.indexOf(".")) || "0";
  throw new Error(`Historical metric refused a non-integer ${label}.`);
}

type BucketState = HistoricalMetricBucket;

/**
 * Deterministic block and log order. Transaction index is not stored.
 * Log index is the block log order, so it is the order used here.
 * A bucket with no Sync leaves reserves null. Volumes of zero mean no token movement.
 */
export function aggregateHistoricalV2Metrics(events: readonly HistoricalV2EventDraft[]): HistoricalMetricBucket[] {
  const ordered = [...events].sort((a, b) => {
    if (a.blockNumber !== b.blockNumber) return a.blockNumber < b.blockNumber ? -1 : 1;
    return a.logIndex - b.logIndex;
  });
  const buckets = new Map<string, BucketState>();
  for (const event of ordered) {
    const pool = event.poolAddress.toLowerCase();
    for (const interval of HISTORICAL_METRIC_INTERVALS) {
      const openTime = bucketStartUtc(event.timestamp, interval);
      if (!openTime) throw new Error(`Historical metric interval ${interval} is not supported.`);
      const key = `${event.chainId}:${pool}:${interval}:${openTime.toISOString()}`;
      const bucket = buckets.get(key) ?? {
        chainId: event.chainId,
        poolAddress: pool,
        interval,
        openTime,
        swapCount: 0,
        volume0: "0",
        volume1: "0",
        syncCount: 0,
        reserve0Close: null,
        reserve1Close: null,
      };
      if (event.kind === "swap") {
        bucket.swapCount += 1;
        bucket.volume0 = addRaw(bucket.volume0, addRaw(raw(event.amount0In, "amount0In"), raw(event.amount0Out, "amount0Out")));
        bucket.volume1 = addRaw(bucket.volume1, addRaw(raw(event.amount1In, "amount1In"), raw(event.amount1Out, "amount1Out")));
      } else {
        bucket.syncCount += 1;
        bucket.reserve0Close = raw(event.reserve0, "reserve0");
        bucket.reserve1Close = raw(event.reserve1, "reserve1");
      }
      buckets.set(key, bucket);
    }
  }
  return [...buckets.values()].sort((a, b) => {
    if (a.poolAddress !== b.poolAddress) return a.poolAddress < b.poolAddress ? -1 : 1;
    if (a.interval !== b.interval) return a.interval < b.interval ? -1 : 1;
    return a.openTime.getTime() - b.openTime.getTime();
  });
}

export type MetricLoopInput = {
  controls: MetricControls;
  eventStart: bigint | null;
  eventLast: bigint | null;
  metricLast: bigint | null;
  maxWindows: number;
  deriveWindow: (from: bigint, to: bigint) => Promise<"derived" | "empty" | "unverified">;
};

export type MetricLoopReport = {
  stop: "completed-range" | "caught-up-to-events" | "max-windows" | "event-coverage-behind" | "metric-gap" | "metric-ahead" | "unverified";
  from: bigint | null;
  to: bigint | null;
  windows: number;
  metricLast: bigint | null;
  eventLast: bigint | null;
  metricsComplete: boolean;
  priceQuoteAvailable: false;
  usdAvailable: false;
  sideAvailable: false;
};

/** Stops on the first gap or unverified window. Empty verified windows advance by the caller's commit. */
export async function runHistoricalMetricsLoop(input: MetricLoopInput): Promise<MetricLoopReport> {
  let metricLast = input.metricLast;
  let windows = 0;
  let cursor = input.controls.from;
  for (;;) {
    const plan = planHistoricalV2Metrics({
      eventStart: input.eventStart,
      eventLast: input.eventLast,
      metricLast,
      requestedFrom: cursor,
      requestedTo: input.controls.to,
    });
    if (plan.blocked) {
      return report(plan.blocked, metricLast, input, windows);
    }
    if (plan.done) {
      const caughtUp = input.eventLast != null && metricLast != null && metricLast >= input.eventLast;
      const finished = metricLast != null && metricLast >= input.controls.to && input.eventLast != null && input.controls.to <= input.eventLast;
      return report(finished ? "completed-range" : caughtUp ? "caught-up-to-events" : "caught-up-to-events", metricLast, input, windows);
    }
    if (windows >= input.maxWindows) return report("max-windows", metricLast, input, windows);
    windows += 1;
    const outcome = await input.deriveWindow(plan.from, plan.to);
    if (outcome === "unverified") return report("unverified", metricLast, input, windows);
    metricLast = plan.to;
    cursor = plan.to + 1n;
  }
}

function report(
  stop: MetricLoopReport["stop"],
  metricLast: bigint | null,
  input: MetricLoopInput,
  windows: number,
): MetricLoopReport {
  const finished = stop === "completed-range";
  return {
    stop,
    from: input.eventStart,
    to: metricLast,
    windows,
    metricLast,
    eventLast: input.eventLast,
    metricsComplete: finished,
    priceQuoteAvailable: false,
    usdAvailable: false,
    sideAvailable: false,
  };
}
