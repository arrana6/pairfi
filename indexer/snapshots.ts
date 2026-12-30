import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { BUCKETS, bucketStart } from "@/lib/analytics/math";
import { snapshotWritePlan, type HistoryGapStamp } from "@/lib/indexer/chart-gaps";

const TRADE_BUCKETS = Object.keys(BUCKETS);

/**
 * Update OHLC buckets for every resolution on each trade. Snapshots are the historical record; analytics
 * are never recomputed from current values alone.
 */
export async function recordTradeSnapshot(
  pairId: string,
  ts: Date,
  priceQuote: Prisma.Decimal,
  priceUsd: Prisma.Decimal,
  quoteUsd: Prisma.Decimal,
  valueUsd: Prisma.Decimal,
) {
  const pair = await prisma.pair.findUnique({
    where: { pairId },
    select: { marketCapUsd: true, liquidityUsd: true },
  });
  const gaps = await loadGaps(pairId);
  for (const bucket of TRADE_BUCKETS) {
    const start = bucketStart(ts, bucket);
    if (snapshotWritePlan(bucket, start, gaps) === "skip-gapped") continue;
    const key = { pairId_bucket_timestamp: { pairId, bucket, timestamp: start } };
    const existing = await prisma.priceSnapshot.findUnique({ where: key });
    if (!existing) {
      await prisma.priceSnapshot.create({
        data: {
          pairId,
          bucket,
          timestamp: start,
          open: priceQuote,
          high: priceQuote,
          low: priceQuote,
          close: priceQuote,
          closeUsd: priceUsd,
          quoteUsd,
          volumeUsd: valueUsd,
          marketCapUsd: pair?.marketCapUsd ?? 0,
          liquidityUsd: pair?.liquidityUsd ?? 0,
          trades: 1,
        },
      });
    } else {
      await prisma.priceSnapshot.update({
        where: key,
        data: {
          high: priceQuote.gt(existing.high) ? priceQuote : existing.high,
          low: priceQuote.lt(existing.low) ? priceQuote : existing.low,
          close: priceQuote,
          closeUsd: priceUsd,
          quoteUsd,
          volumeUsd: { increment: valueUsd },
          marketCapUsd: pair?.marketCapUsd ?? 0,
          liquidityUsd: pair?.liquidityUsd ?? 0,
          trades: { increment: 1 },
        },
      });
    }
  }
}

/**
 * Heartbeat snapshot: written once per minute for each active pair so charts and relative-performance
 * queries have a point even when no trade happened (quote asset USD price may have moved).
 */
export async function recordHeartbeat(
  pairId: string,
  ts: Date,
  priceQuote: Prisma.Decimal,
  priceUsd: Prisma.Decimal,
  quoteUsd: Prisma.Decimal,
  marketCapUsd: Prisma.Decimal,
  liquidityUsd: Prisma.Decimal,
) {
  const gaps = await loadGaps(pairId);
  for (const bucket of ["1m", "5m", "15m", "1h", "4h", "1d"]) {
    const start = bucketStart(ts, bucket);
    if (snapshotWritePlan(bucket, start, gaps) === "skip-gapped") continue;
    const key = { pairId_bucket_timestamp: { pairId, bucket, timestamp: start } };
    const existing = await prisma.priceSnapshot.findUnique({ where: key });
    if (!existing) {
      await prisma.priceSnapshot.create({
        data: {
          pairId,
          bucket,
          timestamp: start,
          open: priceQuote,
          high: priceQuote,
          low: priceQuote,
          close: priceQuote,
          closeUsd: priceUsd,
          quoteUsd,
          marketCapUsd,
          liquidityUsd,
          trades: 0,
        },
      });
    } else {
      await prisma.priceSnapshot.update({
        where: key,
        data: { closeUsd: priceUsd, quoteUsd, marketCapUsd, liquidityUsd },
      });
    }
  }
}

async function loadGaps(pairId: string): Promise<HistoryGapStamp[]> {
  return prisma.priceHistoryGap.findMany({ where: { pairId }, select: { bucket: true, openTime: true } });
}
