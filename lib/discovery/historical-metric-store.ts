/**
 * Fenced persistence for historical V2 raw metrics.
 * Buckets are replaced from the verified event set. They are not incremented.
 */
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/discovery/db";
import {
  assertDiscoveryFencePresent,
  currentWriterFence,
  guardWriterFence,
  WriterFenceRequired,
} from "@/lib/discovery/writer-fence";
import {
  HISTORICAL_V2_METRIC_CURSOR_ID,
  type HistoricalMetricBucket,
  type HistoricalMetricCursor,
  type HistoricalMetricInterval,
} from "./historical-metrics";

/** Page size kept for callers. Reconstruction no longer stops at this count. */
export const HISTORICAL_METRIC_PAGE = 1_000;
/**
 * Former in-process reconstruction cap. It is not a rewind abort.
 * Aggregation runs in PostgreSQL and returns one bucket row.
 */
export const HISTORICAL_METRIC_MAX_EVENTS = 100_000;

type Sql = Prisma.TransactionClient;

const EVENT_PROJECTOR = "discovery:4663:uniswap-v2-events";
const LIVE_PROJECTOR = "discovery:4663:uniswap-v2";

export async function historicalMetricTablePresent(tx: Sql): Promise<boolean> {
  const [row] = await tx.$queryRaw<Array<{ rel: string | null }>>`
    SELECT to_regclass('public."HistoricalV2MetricBucket"')::text AS rel`;
  return Boolean(row?.rel);
}

export async function countUnverifiedHistoricalEvents(
  tx: Sql,
  input: { chainId: number; fromBlock: bigint; toBlock: bigint },
): Promise<number> {
  const [row] = await tx.$queryRaw<Array<{ count: number }>>`
    SELECT COUNT(*)::int AS count
    FROM "HistoricalV2Event" AS event
    WHERE event."chainId" = ${input.chainId}
      AND event."blockNumber" >= ${input.fromBlock}
      AND event."blockNumber" <= ${input.toBlock}
      AND (
        NOT EXISTS (
          SELECT 1 FROM "CanonicalBlock" AS canonical
          WHERE canonical.projector = ${EVENT_PROJECTOR}
            AND canonical."chainId" = event."chainId"
            AND canonical.number = event."blockNumber"
            AND canonical.hash = event."blockHash"
        )
        OR EXISTS (
          SELECT 1 FROM "CanonicalBlock" AS live
          WHERE live.projector = ${LIVE_PROJECTOR}
            AND live."chainId" = event."chainId"
            AND live.number = event."blockNumber"
            AND live.hash <> event."blockHash"
        )
      )`;
  return Number(row?.count ?? 0);
}

const INTERVAL_MS: Record<string, number> = { "5m": 300_000, "1h": 3_600_000, "1d": 86_400_000 };

export async function canonicalBlockTimestamp(tx: Sql, blockNumber: bigint): Promise<Date | null> {
  const [row] = await tx.$queryRaw<Array<{ blockTimestamp: Date | null }>>`
    SELECT "blockTimestamp" FROM "CanonicalBlock"
    WHERE projector = ${EVENT_PROJECTOR} AND "chainId" = 4663 AND number = ${blockNumber}`;
  return row?.blockTimestamp ? new Date(row.blockTimestamp) : null;
}

type CandleKey = Pick<HistoricalMetricBucket, "chainId" | "poolAddress" | "interval" | "openTime">;
type StoredBucket = HistoricalMetricBucket & { firstBlock: bigint; lastBlock: bigint };

function candleEnd(bucket: CandleKey): Date {
  return new Date(bucket.openTime.getTime() + (INTERVAL_MS[bucket.interval] ?? 0));
}

async function touchedMetricBuckets(tx: Sql, fromBlock: bigint, toBlock: bigint): Promise<CandleKey[]> {
  const rows = await tx.$queryRaw<Array<{ poolAddress: string; interval: string; openTime: Date }>>`
    SELECT DISTINCT event."poolAddress" AS "poolAddress", spec.interval,
      (to_timestamp(
        (floor(extract(epoch FROM (event.timestamp AT TIME ZONE 'UTC')))::bigint / spec.seconds) * spec.seconds
      ) AT TIME ZONE 'UTC') AS "openTime"
    FROM "HistoricalV2Event" AS event
    JOIN "CanonicalBlock" AS canonical
      ON canonical.projector = ${EVENT_PROJECTOR}
      AND canonical."chainId" = event."chainId"
      AND canonical.number = event."blockNumber"
      AND canonical.hash = event."blockHash"
    JOIN (
      SELECT '5m'::text AS interval, 300::bigint AS seconds
      UNION ALL SELECT '1h', 3600
      UNION ALL SELECT '1d', 86400
    ) AS spec ON true
    WHERE event."chainId" = 4663
      AND event."blockNumber" >= ${fromBlock}
      AND event."blockNumber" <= ${toBlock}`;
  const buckets: CandleKey[] = [];
  for (const row of rows) {
    if (row.interval !== "5m" && row.interval !== "1h" && row.interval !== "1d") {
      throw new Error(`Historical metric interval ${row.interval} is not supported.`);
    }
    buckets.push({
      chainId: 4663,
      poolAddress: row.poolAddress,
      interval: row.interval as HistoricalMetricInterval,
      openTime: new Date(row.openTime),
    });
  }
  return buckets;
}

function integerText(value: string, label: string): string {
  const trimmed = value.trim();
  if (/^(0|[1-9][0-9]*)$/.test(trimmed)) return trimmed;
  if (/^\d+\.0+$/.test(trimmed)) return trimmed.slice(0, trimmed.indexOf(".")) || "0";
  throw new Error(`Historical metric refused a non-integer ${label}.`);
}

type FoldRow = {
  swapCount: bigint;
  volume0: string;
  volume1: string;
  syncCount: bigint;
  badSwaps: bigint;
  badSyncs: bigint;
  reserve0: string | null;
  reserve1: string | null;
  firstBlock: bigint | null;
};

/**
 * Rebuilds one pool candle in PostgreSQL. The client receives one aggregate row.
 * `maxEvents` is accepted and ignored so a candle above the old 100,000-event
 * cap cannot roll back canonical rewind.
 */
export async function foldCandleMetrics(
  tx: Sql,
  bucket: CandleKey,
  fromBlock: bigint,
  toBlock: bigint,
  _maxEvents = HISTORICAL_METRIC_MAX_EVENTS,
): Promise<StoredBucket | null> {
  const end = candleEnd(bucket);
  const [row] = await tx.$queryRaw<FoldRow[]>`
    SELECT
      COUNT(*) FILTER (WHERE event.kind = 'swap')::bigint AS "swapCount",
      COALESCE(SUM(CASE WHEN event.kind = 'swap' THEN event."amount0In" + event."amount0Out" ELSE 0 END), 0)::text AS volume0,
      COALESCE(SUM(CASE WHEN event.kind = 'swap' THEN event."amount1In" + event."amount1Out" ELSE 0 END), 0)::text AS volume1,
      COUNT(*) FILTER (WHERE event.kind = 'sync')::bigint AS "syncCount",
      COUNT(*) FILTER (
        WHERE event.kind = 'swap' AND (
          event."amount0In" IS NULL OR event."amount1In" IS NULL
          OR event."amount0Out" IS NULL OR event."amount1Out" IS NULL
        )
      )::bigint AS "badSwaps",
      COUNT(*) FILTER (
        WHERE event.kind = 'sync' AND (event.reserve0 IS NULL OR event.reserve1 IS NULL)
      )::bigint AS "badSyncs",
      (
        SELECT later.reserve0::text
        FROM "HistoricalV2Event" AS later
        JOIN "CanonicalBlock" AS later_canonical
          ON later_canonical.projector = ${EVENT_PROJECTOR}
          AND later_canonical."chainId" = later."chainId"
          AND later_canonical.number = later."blockNumber"
          AND later_canonical.hash = later."blockHash"
        WHERE later."chainId" = ${bucket.chainId}
          AND later."poolAddress" = ${bucket.poolAddress}
          AND later.kind = 'sync'
          AND later."blockNumber" >= ${fromBlock}
          AND later."blockNumber" <= ${toBlock}
          AND later.timestamp >= ${bucket.openTime}
          AND later.timestamp < ${end}
        ORDER BY later."blockNumber" DESC, later."logIndex" DESC
        LIMIT 1
      ) AS reserve0,
      (
        SELECT later.reserve1::text
        FROM "HistoricalV2Event" AS later
        JOIN "CanonicalBlock" AS later_canonical
          ON later_canonical.projector = ${EVENT_PROJECTOR}
          AND later_canonical."chainId" = later."chainId"
          AND later_canonical.number = later."blockNumber"
          AND later_canonical.hash = later."blockHash"
        WHERE later."chainId" = ${bucket.chainId}
          AND later."poolAddress" = ${bucket.poolAddress}
          AND later.kind = 'sync'
          AND later."blockNumber" >= ${fromBlock}
          AND later."blockNumber" <= ${toBlock}
          AND later.timestamp >= ${bucket.openTime}
          AND later.timestamp < ${end}
        ORDER BY later."blockNumber" DESC, later."logIndex" DESC
        LIMIT 1
      ) AS reserve1,
      MIN(event."blockNumber") AS "firstBlock"
    FROM "HistoricalV2Event" AS event
    JOIN "CanonicalBlock" AS canonical
      ON canonical.projector = ${EVENT_PROJECTOR}
      AND canonical."chainId" = event."chainId"
      AND canonical.number = event."blockNumber"
      AND canonical.hash = event."blockHash"
    WHERE event."chainId" = ${bucket.chainId}
      AND event."poolAddress" = ${bucket.poolAddress}
      AND event."blockNumber" >= ${fromBlock}
      AND event."blockNumber" <= ${toBlock}
      AND event.timestamp >= ${bucket.openTime}
      AND event.timestamp < ${end}`;
  const swapCount = BigInt(row?.swapCount ?? 0);
  const syncCount = BigInt(row?.syncCount ?? 0);
  if (swapCount + syncCount === 0n) return null;
  if (BigInt(row?.badSwaps ?? 0) > 0n || BigInt(row?.badSyncs ?? 0) > 0n) {
    throw new Error(
      `Historical metric reconstruction for ${bucket.poolAddress} ${bucket.interval} has a swap or sync with a null amount. The metric cursor was not moved.`,
    );
  }
  if (swapCount > BigInt(Number.MAX_SAFE_INTEGER) || syncCount > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(
      `Historical metric reconstruction for ${bucket.poolAddress} ${bucket.interval} exceeds a JavaScript-safe count. The metric cursor was not moved.`,
    );
  }
  const reserve0 = syncCount === 0n ? null : integerText(String(row?.reserve0), "reserve0");
  const reserve1 = syncCount === 0n ? null : integerText(String(row?.reserve1), "reserve1");
  return {
    chainId: bucket.chainId,
    poolAddress: bucket.poolAddress,
    interval: bucket.interval,
    openTime: bucket.openTime,
    swapCount: Number(swapCount),
    volume0: integerText(String(row?.volume0 ?? "0"), "volume0"),
    volume1: integerText(String(row?.volume1 ?? "0"), "volume1"),
    syncCount: Number(syncCount),
    reserve0Close: reserve0,
    reserve1Close: reserve1,
    firstBlock: BigInt(row?.firstBlock ?? fromBlock),
    lastBlock: toBlock,
  };
}

async function readStoredSpan(tx: Sql, bucket: CandleKey): Promise<{ firstBlock: bigint; lastBlock: bigint } | null> {
  const [row] = await tx.$queryRaw<Array<{ firstBlock: bigint; lastBlock: bigint }>>`
    SELECT "firstBlock", "lastBlock" FROM "HistoricalV2MetricBucket"
    WHERE "chainId" = ${bucket.chainId}
      AND "poolAddress" = ${bucket.poolAddress}
      AND interval = ${bucket.interval}
      AND "openTime" = ${bucket.openTime}`;
  return row ? { firstBlock: BigInt(row.firstBlock), lastBlock: BigInt(row.lastBlock) } : null;
}

async function deleteBucket(tx: Sql, bucket: CandleKey): Promise<void> {
  await tx.$executeRaw`
    DELETE FROM "HistoricalV2MetricBucket"
    WHERE "chainId" = ${bucket.chainId}
      AND "poolAddress" = ${bucket.poolAddress}
      AND interval = ${bucket.interval}
      AND "openTime" = ${bucket.openTime}`;
}

async function replaceBuckets(tx: Sql, buckets: readonly StoredBucket[]): Promise<void> {
  for (const bucket of buckets) {
    await deleteBucket(tx, bucket);
    await tx.$executeRaw`
      INSERT INTO "HistoricalV2MetricBucket" (
        "chainId", "poolAddress", interval, "openTime", "swapCount", volume0, volume1, "syncCount",
        "reserve0Close", "reserve1Close", "firstBlock", "lastBlock"
      ) VALUES (
        ${bucket.chainId}, ${bucket.poolAddress}, ${bucket.interval}, ${bucket.openTime}, ${bucket.swapCount},
        ${bucket.volume0}, ${bucket.volume1}, ${bucket.syncCount}, ${bucket.reserve0Close}, ${bucket.reserve1Close},
        ${bucket.firstBlock}, ${bucket.lastBlock}
      )`;
  }
}

export async function readHistoricalMetricCursor(tx: Sql): Promise<HistoricalMetricCursor | null> {
  const [row] = await tx.$queryRaw<Array<{ lastBlock: bigint; since: Date | null; through: Date }>>`
    SELECT "lastBlock", since, through FROM "DiscoveryMetricCursor" WHERE id = ${HISTORICAL_V2_METRIC_CURSOR_ID}`;
  if (!row) return null;
  return {
    id: HISTORICAL_V2_METRIC_CURSOR_ID,
    lastBlock: BigInt(row.lastBlock),
    since: row.since ? new Date(row.since) : null,
    through: new Date(row.through),
  };
}

async function writeMetricCursor(tx: Sql, cursor: HistoricalMetricCursor): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO "DiscoveryMetricCursor" (id, "lastBlock", since, through)
    VALUES (${cursor.id}, ${cursor.lastBlock}, ${cursor.since}, ${cursor.through})
    ON CONFLICT (id) DO UPDATE SET
      "lastBlock" = EXCLUDED."lastBlock",
      since = EXCLUDED.since,
      through = EXCLUDED.through`;
}

/**
 * Replaces every bucket touched by the verified events in the range, then advances
 * the historical metric cursor. An unverified event throws before either write.
 */
export async function commitHistoricalMetricsWindow(input: {
  fromBlock: bigint;
  toBlock: bigint;
  eventLast: bigint;
  maxEvents?: number;
}): Promise<{ outcome: "derived" | "empty"; cursor: HistoricalMetricCursor }> {
  if (input.toBlock > input.eventLast) {
    throw new Error("Historical metrics cannot pass verified event coverage.");
  }
  assertDiscoveryFencePresent();
  const fence = currentWriterFence();
  if (!fence) throw new WriterFenceRequired("Historical metrics require a claimed writer fence.");
  return prisma.$transaction(async (tx) => {
    await guardWriterFence(tx, fence);
    const unverified = await countUnverifiedHistoricalEvents(tx, { chainId: 4663, fromBlock: input.fromBlock, toBlock: input.toBlock });
    if (unverified > 0) {
      throw new Error("Historical metrics refused unverified events. The metric cursor was not moved.");
    }
    const through = await canonicalBlockTimestamp(tx, input.toBlock);
    if (!through) throw new Error("Historical metrics refused a window end without a canonical block timestamp.");
    const [windowCount] = await tx.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count FROM "HistoricalV2Event"
      WHERE "chainId" = 4663 AND "blockNumber" >= ${input.fromBlock} AND "blockNumber" <= ${input.toBlock}`;
    const eventCount = BigInt(windowCount?.count ?? 0);
    const touched = await touchedMetricBuckets(tx, input.fromBlock, input.toBlock);
    const previous = await readHistoricalMetricCursor(tx);
    const coverageEnd = previous && input.toBlock <= previous.lastBlock ? previous.lastBlock : input.toBlock;
    const rebuilt: StoredBucket[] = [];
    for (const bucket of touched) {
      const existing = await readStoredSpan(tx, bucket);
      const fromBlock = existing?.firstBlock ?? input.fromBlock;
      const folded = await foldCandleMetrics(tx, bucket, fromBlock, coverageEnd, input.maxEvents);
      if (folded) rebuilt.push(folded);
      else if (existing) await deleteBucket(tx, bucket);
    }
    if (previous && input.toBlock <= previous.lastBlock) {
      await replaceBuckets(tx, rebuilt);
      await guardWriterFence(tx, fence);
      return { outcome: eventCount > 0n ? "derived" : "empty", cursor: previous };
    }
    if (previous && previous.lastBlock + 1n !== input.fromBlock) {
      throw new Error("Historical metrics refused a gap in front of the metric cursor.");
    }
    if (!previous) {
      const [checkpoint] = await tx.$queryRaw<Array<{ startBlock: bigint }>>`
        SELECT "startBlock" FROM "DiscoveryIndexerState"
        WHERE id = ${"4663:uniswap-v2-events"}`;
      if (!checkpoint || BigInt(checkpoint.startBlock) !== input.fromBlock) {
        throw new Error("Historical metrics must start at the event coverage start.");
      }
    }
    await replaceBuckets(tx, rebuilt);
    const [earliestRow] = await tx.$queryRaw<Array<{ since: Date | null }>>`
      SELECT MIN(timestamp) AS since FROM "HistoricalV2Event"
      WHERE "chainId" = 4663 AND "blockNumber" >= ${input.fromBlock} AND "blockNumber" <= ${input.toBlock}`;
    const cursor: HistoricalMetricCursor = {
      id: HISTORICAL_V2_METRIC_CURSOR_ID,
      lastBlock: input.toBlock,
      since: previous?.since ?? (earliestRow?.since ? new Date(earliestRow.since) : null),
      through,
    };
    await writeMetricCursor(tx, cursor);
    await guardWriterFence(tx, fence);
    return { outcome: eventCount > 0n ? "derived" : "empty", cursor };
  }, { timeout: 120_000, maxWait: 5_000 });
}

/** Recalculates only buckets that extend past the ancestor. Earlier candles stay stored. */
export async function rewindHistoricalV2Metrics(
  tx: Sql,
  input: { chainId: number; ancestorNumber: bigint; maxEvents?: number },
): Promise<void> {
  if (!(await historicalMetricTablePresent(tx))) return;
  await tx.$executeRaw`
    DELETE FROM "HistoricalV2MetricBucket"
    WHERE "chainId" = ${input.chainId} AND "firstBlock" > ${input.ancestorNumber}`;
  const affected = await tx.$queryRaw<Array<{ poolAddress: string; interval: HistoricalMetricBucket["interval"]; openTime: Date; firstBlock: bigint }>>`
    SELECT "poolAddress", interval, "openTime", "firstBlock"
    FROM "HistoricalV2MetricBucket"
    WHERE "chainId" = ${input.chainId} AND "lastBlock" > ${input.ancestorNumber}`;
  const rebuilt: StoredBucket[] = [];
  for (const row of affected) {
    const bucket: CandleKey = {
      chainId: input.chainId,
      poolAddress: row.poolAddress,
      interval: row.interval,
      openTime: new Date(row.openTime),
    };
    const folded = await foldCandleMetrics(tx, bucket, BigInt(row.firstBlock), input.ancestorNumber, input.maxEvents);
    if (!folded) await deleteBucket(tx, bucket);
    else rebuilt.push(folded);
  }
  await replaceBuckets(tx, rebuilt);
  const through = await canonicalBlockTimestamp(tx, input.ancestorNumber);
  if (!through) {
    throw new Error(
      "Historical metric rewind requires the ancestor canonical timestamp. The metric cursor was not removed.",
    );
  }
  await tx.$executeRaw`DELETE FROM "DiscoveryMetricCursor" WHERE id = ${HISTORICAL_V2_METRIC_CURSOR_ID}`;
  const [sinceRow] = await tx.$queryRaw<Array<{ since: Date | null }>>`
    SELECT MIN(timestamp) AS since FROM "HistoricalV2Event"
    WHERE "chainId" = ${input.chainId} AND "blockNumber" <= ${input.ancestorNumber}`;
  await writeMetricCursor(tx, {
    id: HISTORICAL_V2_METRIC_CURSOR_ID,
    lastBlock: input.ancestorNumber,
    since: sinceRow?.since ? new Date(sinceRow.since) : null,
    through,
  });
}
