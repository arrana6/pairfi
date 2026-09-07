import { prisma } from "@/lib/db";
import { D, PERIOD_SECONDS, pct, toNumber, type Dec } from "./math";

export type RelativePerformance = {
  period: string;
  tokenReturn: number | null;
  quoteReturn: number | null;
  relativeReturn: number | null;
  start: { timestamp: string; priceUsd: string; quoteUsd: string } | null;
  end: { timestamp: string; priceUsd: string; quoteUsd: string } | null;
  insufficientData: boolean;
};

/**
 * relative return = token return − quote return, both measured in USD over the same window.
 * Uses stored snapshots (never recomputed from current values alone).
 */
export async function relativePerformance(pairId: string, period: string): Promise<RelativePerformance> {
  const pair = await prisma.pair.findUnique({ where: { pairId }, include: { quote: true } });
  if (!pair) return empty(period);

  const now = new Date();
  const endPriceUsd = pair.priceUsd;
  const endQuoteUsd = pair.quote.priceUsd ?? D(0);

  let startPriceUsd: Dec | null = null;
  let startQuoteUsd: Dec | null = null;
  let startTs: Date | null = null;

  if (period === "launch") {
    if (pair.launchPriceUsd && pair.launchQuoteUsd) {
      startPriceUsd = pair.launchPriceUsd;
      startQuoteUsd = pair.launchQuoteUsd;
      startTs = pair.createdAt;
    }
  } else {
    const seconds = PERIOD_SECONDS[period];
    if (!seconds) return empty(period);
    const from = new Date(now.getTime() - seconds * 1000);
    // the latest snapshot at or before the window start; fall back to the first snapshot inside the window
    const before = await prisma.priceSnapshot.findFirst({
      where: { pairId, bucket: "1m", timestamp: { lte: from } },
      orderBy: { timestamp: "desc" },
    });
    const snap =
      before ??
      (await prisma.priceSnapshot.findFirst({
        where: { pairId, bucket: "1m", timestamp: { gt: from } },
        orderBy: { timestamp: "asc" },
      }));
    if (snap) {
      startPriceUsd = snap.closeUsd;
      startQuoteUsd = snap.quoteUsd;
      startTs = snap.timestamp;
    }
    if (!snap && pair.createdAt > from && pair.launchPriceUsd && pair.launchQuoteUsd) {
      // market is younger than the window: measure since launch
      startPriceUsd = pair.launchPriceUsd;
      startQuoteUsd = pair.launchQuoteUsd;
      startTs = pair.createdAt;
    }
  }

  if (!startPriceUsd || !startQuoteUsd || !startTs || startPriceUsd.isZero() || startQuoteUsd.isZero()) {
    return empty(period);
  }

  const tokenReturn = pct(startPriceUsd, endPriceUsd);
  const quoteReturn = pct(startQuoteUsd, endQuoteUsd);
  const relative = tokenReturn && quoteReturn ? tokenReturn.minus(quoteReturn) : null;

  return {
    period,
    tokenReturn: tokenReturn ? toNumber(tokenReturn) : null,
    quoteReturn: quoteReturn ? toNumber(quoteReturn) : null,
    relativeReturn: relative ? toNumber(relative) : null,
    start: { timestamp: startTs.toISOString(), priceUsd: startPriceUsd.toString(), quoteUsd: startQuoteUsd.toString() },
    end: { timestamp: now.toISOString(), priceUsd: endPriceUsd.toString(), quoteUsd: endQuoteUsd.toString() },
    insufficientData: false,
  };
}

function empty(period: string): RelativePerformance {
  return { period, tokenReturn: null, quoteReturn: null, relativeReturn: null, start: null, end: null, insufficientData: true };
}

/**
 * Normalized series (both start at 100) for the relative performance chart, built from 1h snapshots
 * (1m for short windows).
 */
export async function normalizedSeries(pairId: string, period: string) {
  const seconds = period === "launch" ? null : PERIOD_SECONDS[period];
  const bucket = !seconds || seconds > 86_400 ? "1h" : seconds > 14_400 ? "5m" : "1m";
  const from = seconds ? new Date(Date.now() - seconds * 1000) : new Date(0);
  const snaps = await prisma.priceSnapshot.findMany({
    where: { pairId, bucket, timestamp: { gte: from } },
    orderBy: { timestamp: "asc" },
  });
  if (snaps.length < 2) return { bucket, points: [] as { t: string; token: number; quote: number }[] };
  const base = snaps[0];
  if (base.closeUsd.isZero() || base.quoteUsd.isZero()) return { bucket, points: [] };
  const points = snaps.map((s) => ({
    t: s.timestamp.toISOString(),
    token: toNumber(s.closeUsd.div(base.closeUsd).mul(100)),
    quote: toNumber(s.quoteUsd.div(base.quoteUsd).mul(100)),
  }));
  return { bucket, points };
}

/** Pearson correlation of hourly USD returns. Requires at least 24 observations. */
export async function correlation(pairId: string): Promise<{ value: number; samples: number; label: string } | null> {
  const snaps = await prisma.priceSnapshot.findMany({
    where: { pairId, bucket: "1h" },
    orderBy: { timestamp: "asc" },
    take: 24 * 30,
  });
  if (snaps.length < 25) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 1; i < snaps.length; i++) {
    const p0 = toNumber(snaps[i - 1].closeUsd);
    const p1 = toNumber(snaps[i].closeUsd);
    const q0 = toNumber(snaps[i - 1].quoteUsd);
    const q1 = toNumber(snaps[i].quoteUsd);
    if (p0 > 0 && q0 > 0) {
      xs.push(p1 / p0 - 1);
      ys.push(q1 / q0 - 1);
    }
  }
  if (xs.length < 24) return null;
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  if (dx === 0 || dy === 0) return null;
  const value = num / Math.sqrt(dx * dy);
  const abs = Math.abs(value);
  const label = abs >= 0.7 ? "High" : abs >= 0.4 ? "Moderate" : "Low";
  return { value, samples: xs.length, label };
}
