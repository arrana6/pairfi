import type { Prisma } from "@/lib/generated/prisma/client";
import { addPlain, formatPlain, parsePlain } from "@/lib/decimal-plain";
import { assertDiscoveryFencePresent, guardBoundWriterFence } from "@/lib/discovery/writer-fence";
import { aggregateDiscoveryCandles, bucketStartUtc } from "./candles";
import { DISCOVERY_STORED_INTERVALS } from "./storage-policy";
import type { DiscoveryCandleRecord, DiscoverySwapRecord } from "./types";

const INTERVAL_MS: Record<string, number> = { "5m": 300_000, "1h": 3_600_000, "1d": 86_400_000 };

export type RebuildSwap = {
  marketId: string;
  blockNumber: bigint;
  logIndex: number;
  timestamp: Date;
  side: string;
  quoteAmount?: string | null;
  baseAmount?: string | null;
  priceQuote?: string | null;
  priceUsd?: string | null;
};

export type RebuiltMetric = {
  marketId: string;
  openTime: Date;
  quoteAmount: string;
  trades: number;
  buys: number;
  sells: number;
  status: "complete";
};

export type IncompleteAggregate = {
  marketId: string;
  interval: "5m" | "1h" | "1d" | "metric";
  openTime: Date;
  reason: "insufficient-swap-coverage";
};

export type RebuildResult = {
  metrics: RebuiltMetric[];
  candles: DiscoveryCandleRecord[];
  incomplete: IncompleteAggregate[];
};

function numericText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "object" && "toString" in value && typeof value.toString === "function") {
    const text = value.toString();
    return text && text !== "[object Object]" ? text : null;
  }
  return null;
}

function requireAmount(value: string | null | undefined, label: string): string {
  const text = numericText(value);
  if (text == null || !/^\d+(\.\d+)?$/.test(text)) {
    throw new Error(`Refusing to rebuild a ${label} from a non-canonical amount.`);
  }
  return text;
}

function addAmount(left: string, right: string): string {
  const a = parsePlain(left);
  const b = parsePlain(right);
  if (!a || !b) throw new Error("Refusing to rebuild a quote amount from a non-canonical amount.");
  return formatPlain(addPlain(a, b));
}

/** The bucket whose window extends strictly past the ancestor timestamp. */
export function overlappingOpen(orphanNotBefore: Date, interval: string): Date | null {
  const size = INTERVAL_MS[interval];
  if (!size) return null;
  const instant = orphanNotBefore.getTime();
  const open = Math.floor(instant / size) * size;
  if (open + size > instant) return new Date(open);
  return null;
}

/**
 * Rebuilds overlapping 5-minute metrics and chart candles from retained swaps.
 * Orphaned blocks are ignored. Missing coverage stays incomplete and emits no totals.
 */
export function rebuildOverlappingAggregates(input: {
  orphanNotBefore: Date;
  ancestorBlock: bigint;
  coverageSince: Date | null;
  marketIds: string[];
  swaps: RebuildSwap[];
}): RebuildResult {
  const retained = input.swaps
    .filter((swap) => swap.blockNumber <= input.ancestorBlock)
    .sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
  const markets = [...new Set([...input.marketIds, ...retained.map((swap) => swap.marketId)])];
  const metrics: RebuiltMetric[] = [];
  const candles: DiscoveryCandleRecord[] = [];
  const incomplete: IncompleteAggregate[] = [];
  const metricOpen = overlappingOpen(input.orphanNotBefore, "5m");
  for (const marketId of markets) {
    const marketSwaps = retained.filter((swap) => swap.marketId === marketId);
    if (metricOpen) {
      const covered = input.coverageSince != null && input.coverageSince.getTime() <= metricOpen.getTime();
      const inWindow = marketSwaps.filter((swap) => {
        const time = swap.timestamp.getTime();
        return time >= metricOpen.getTime() && time < metricOpen.getTime() + INTERVAL_MS["5m"]!;
      });
      if (!covered || inWindow.some((swap) => numericText(swap.quoteAmount) == null)) {
        incomplete.push({ marketId, interval: "metric", openTime: metricOpen, reason: "insufficient-swap-coverage" });
      } else if (inWindow.length) {
        let quote = "0";
        let buys = 0;
        let sells = 0;
        for (const swap of inWindow) {
          quote = addAmount(quote, requireAmount(swap.quoteAmount, "quote amount"));
          if (swap.side === "BUY") buys += 1;
          else if (swap.side === "SELL") sells += 1;
          else throw new Error("Refusing to rebuild a metric from an unknown trade side.");
        }
        metrics.push({
          marketId,
          openTime: metricOpen,
          quoteAmount: quote,
          trades: inWindow.length,
          buys,
          sells,
          status: "complete",
        });
      }
    }
    for (const interval of DISCOVERY_STORED_INTERVALS) {
      const open = overlappingOpen(input.orphanNotBefore, interval);
      if (!open) continue;
      const covered = input.coverageSince != null && input.coverageSince.getTime() <= open.getTime();
      const inWindow = marketSwaps.filter((swap) => {
        const start = bucketStartUtc(swap.timestamp, interval);
        return start?.getTime() === open.getTime();
      });
      if (!covered || inWindow.some((swap) => numericText(swap.priceQuote) == null || numericText(swap.baseAmount) == null || numericText(swap.quoteAmount) == null)) {
        incomplete.push({ marketId, interval, openTime: open, reason: "insufficient-swap-coverage" });
        continue;
      }
      if (!inWindow.length) continue;
      if (inWindow.some((swap) => swap.side !== "BUY" && swap.side !== "SELL")) {
        throw new Error("Refusing to rebuild a candle from an unknown trade side.");
      }
      const rows: DiscoverySwapRecord[] = inWindow.map((swap) => ({
        id: `${marketId}:${swap.blockNumber.toString()}:${swap.logIndex}`,
        marketId,
        blockNumber: swap.blockNumber,
        logIndex: swap.logIndex,
        timestamp: swap.timestamp,
        side: swap.side === "BUY" ? "BUY" : "SELL",
        quoteAmount: requireAmount(swap.quoteAmount, "quote amount"),
        baseAmount: requireAmount(swap.baseAmount, "base amount"),
        priceQuote: requireAmount(swap.priceQuote, "price"),
        priceUsd: numericText(swap.priceUsd),
        txHash: "retained",
        trader: null,
        sender: null,
        amount0: "0",
        amount1: "0",
        sqrtPriceX96: null,
        liquidity: null,
      }));
      candles.push(...aggregateDiscoveryCandles(rows, interval, (swap) => ({
        base: swap.baseAmount,
        quote: swap.quoteAmount,
        usd: null,
      })).filter((candle) => candle.openTime.getTime() === open.getTime()));
    }
  }
  return { metrics, candles, incomplete };
}

type RebuildTx = {
  $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
};

/** Replaces rebuilt rows. A second call with the same inputs does not add totals. */
export async function replaceRebuiltAggregates(tx: RebuildTx, result: RebuildResult): Promise<void> {
  assertDiscoveryFencePresent();
  await guardBoundWriterFence(tx as Prisma.TransactionClient);
  for (const metric of result.metrics) {
    if (metric.status !== "complete") throw new Error("Refusing to store an incomplete metric as a complete total.");
    await tx.$executeRaw`
      INSERT INTO "DiscoveryMetricBucket" ("marketId","openTime","quoteAmount",trades,buys,sells)
      VALUES (${metric.marketId}, ${metric.openTime}, ${metric.quoteAmount}, ${metric.trades}, ${metric.buys}, ${metric.sells})
      ON CONFLICT ("marketId","openTime") DO UPDATE SET
        "quoteAmount" = excluded."quoteAmount",
        trades = excluded.trades,
        buys = excluded.buys,
        sells = excluded.sells`;
  }
  for (const candle of result.candles) {
    await tx.$executeRaw`
      INSERT INTO "DiscoveredCandle"
        ("marketId",interval,"openTime",open,high,low,close,"openUsd","highUsd","lowUsd","closeUsd",
         "volumeBase","volumeQuote","volumeUsd","txCount","buyCount","sellCount")
      VALUES
        (${candle.marketId}, ${candle.interval}, ${candle.openTime}, ${candle.open}, ${candle.high}, ${candle.low}, ${candle.close},
         ${candle.openUsd}, ${candle.highUsd}, ${candle.lowUsd}, ${candle.closeUsd}, ${candle.volumeBase}, ${candle.volumeQuote},
         ${candle.volumeUsd}, ${candle.txCount}, ${candle.buyCount}, ${candle.sellCount})
      ON CONFLICT ("marketId",interval,"openTime") DO UPDATE SET
        open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close,
        "openUsd" = excluded."openUsd", "highUsd" = excluded."highUsd", "lowUsd" = excluded."lowUsd", "closeUsd" = excluded."closeUsd",
        "volumeBase" = excluded."volumeBase", "volumeQuote" = excluded."volumeQuote", "volumeUsd" = excluded."volumeUsd",
        "txCount" = excluded."txCount", "buyCount" = excluded."buyCount", "sellCount" = excluded."sellCount"`;
  }
}
