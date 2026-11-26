import { prisma, Prisma } from "@/lib/db";
import { discoveryProjector, type CanonicalHeader } from "@/lib/indexer/canonical";
import { aggregateDiscoveryCandles } from "./candles";
import { candleReplayPlan, gapsForOrphan, type HistoryGap } from "./history-gap";
import { checkpointId, swapId } from "./identity";
import { restoreMarketFields, type RetainedLiquidityState, type RetainedSwapState } from "./market-state";
import { isUsdPegQuote, unsignedHumanAmount } from "./pricing";
import type { DiscoveryCandleRecord, DiscoverySwapRecord } from "./types";

function rawIdentity(chainId: number, txHash: string, logIndex: number): string {
  return swapId(chainId, txHash, logIndex);
}

/** Removes discovery facts above the ancestor. Candles are replaced from retained swaps or suppressed. */
export async function rewindDiscoveryCanonical(input: { chainId: number; venueId: string; ancestor: CanonicalHeader }) {
  const projector = discoveryProjector(input.chainId, input.venueId);
  await prisma.$transaction(async (tx) => {
    const receipts = await tx.discoverySwapReceipt.findMany({
      where: { chainId: input.chainId, marketId: { startsWith: `${input.chainId}:${input.venueId}:` }, blockNumber: { gt: input.ancestor.number } },
    });
    const raw = await tx.discoveredSwap.findMany({
      where: {
        blockNumber: { gt: input.ancestor.number },
        market: { chainId: input.chainId, venueId: input.venueId },
        OR: [{ chainId: input.chainId }, { chainId: null }],
      },
    });
    const rawKeys = new Set(raw.map((row) => rawIdentity(row.chainId ?? input.chainId, row.txHash, row.logIndex)));
    for (const row of raw) {
      if (row.chainId != null && row.chainId !== input.chainId) throw new Error("Raw swap chain does not match the discovery rewind.");
    }
    const rawMissing = receipts.some((row) => !rawKeys.has(rawIdentity(row.chainId, row.txHash, row.logIndex)));
    const marketIds = [...new Set([...raw.map((row) => row.marketId), ...receipts.map((row) => row.marketId)])];
    const stamps = raw.map((row) => row.timestamp);
    const from = stamps.length ? stamps.reduce((min, value) => (value < min ? value : min)) : null;
    const to = stamps.length ? stamps.reduce((max, value) => (value > max ? value : max)) : null;
    const counts = new Map<string, { trade: number; buy: number; sell: number }>();
    for (const row of receipts) {
      const current = counts.get(row.marketId) ?? { trade: 0, buy: 0, sell: 0 };
      current.trade += 1;
      if (row.side === "BUY") current.buy += 1;
      if (row.side === "SELL") current.sell += 1;
      counts.set(row.marketId, current);
    }
    for (const [id, count] of counts) {
      await tx.discoveredMarket.update({
        where: { id },
        data: {
          tradeCount: { decrement: count.trade },
          buyCount: { decrement: count.buy },
          sellCount: { decrement: count.sell },
        },
      });
    }
    if (receipts.length) {
      await tx.discoverySwapReceipt.deleteMany({
        where: { OR: receipts.map((row) => ({ chainId: row.chainId, txHash: row.txHash, logIndex: row.logIndex })) },
      });
    }
    if (raw.length) await tx.discoveredSwap.deleteMany({ where: { id: { in: raw.map((row) => row.id) } } });
    const gaps: HistoryGap[] = [];
    if (from && to && marketIds.length) {
      const plan = candleReplayPlan(rawMissing);
      for (const marketId of marketIds) gaps.push(...gapsForOrphan(marketId, from, to, plan === "suppress" ? "raw-swap-unavailable" : "rebuilt"));
      const opens = gaps.filter((gap) => gap.interval !== "state");
      if (opens.length) {
        await tx.discoveredCandle.deleteMany({
          where: { OR: opens.map((gap) => ({ marketId: gap.marketId, interval: gap.interval, openTime: gap.openTime })) },
        });
        await tx.discoveryMetricBucket.deleteMany({
          where: { OR: gaps.filter((gap) => gap.interval === "5m").map((gap) => ({ marketId: gap.marketId, openTime: gap.openTime })) },
        });
      }
      if (plan === "suppress") {
        for (const gap of gaps) {
          await tx.discoveryHistoryGap.upsert({
            where: { marketId_interval_openTime: { marketId: gap.marketId, interval: gap.interval, openTime: gap.openTime } },
            create: { id: `${gap.marketId}:${gap.interval}:${gap.openTime.toISOString()}`, ...gap },
            update: { reason: gap.reason },
          });
        }
      } else {
        const windowStart = gaps.reduce((min, gap) => (gap.openTime < min ? gap.openTime : min), gaps[0]!.openTime);
        await tx.discoveryHistoryGap.deleteMany({ where: { marketId: { in: marketIds }, openTime: { gte: windowStart } } });
        await rebuildRetainedCandles(tx, marketIds, input.ancestor.number, windowStart, to);
      }
      await tx.liquiditySnapshot.deleteMany({ where: { marketId: { in: marketIds }, blockNumber: { gt: input.ancestor.number } } });
    }
    for (const marketId of marketIds) await restoreMarketState(tx, marketId, input.ancestor.number, rawMissing);
    await tx.canonicalBlock.deleteMany({ where: { projector, chainId: input.chainId, number: { gt: input.ancestor.number } } });
    const id = checkpointId(input.chainId, input.venueId);
    await tx.discoveryIndexerState.update({
      where: { id },
      data: {
        lastBlock: input.ancestor.number,
        safeBlock: input.ancestor.number,
        lastBlockHash: input.ancestor.hash,
        lastParentHash: input.ancestor.parentHash,
      },
    });
    await tx.discoveryMetricCursor.updateMany({ where: { id }, data: { lastBlock: input.ancestor.number } });
  }, { timeout: 30_000, maxWait: 5_000 });
}

async function restoreMarketState(tx: Prisma.TransactionClient, marketId: string, ancestor: bigint, rawMissing: boolean) {
  const [latest, snapshot, market] = await Promise.all([
    tx.discoveredSwap.findFirst({
      where: { marketId, blockNumber: { lte: ancestor } },
      orderBy: [{ blockNumber: "desc" }, { logIndex: "desc" }],
    }),
    tx.liquiditySnapshot.findFirst({
      where: { marketId, blockNumber: { lte: ancestor } },
      orderBy: { blockNumber: "desc" },
    }),
    tx.discoveredMarket.findUnique({
      where: { id: marketId },
      include: { quoteAsset: { select: { decimals: true, normalizedAddress: true } } },
    }),
  ]);
  const quoteUsd = market && isUsdPegQuote(market.quoteAsset.normalizedAddress) ? "1" : null;
  const swap: RetainedSwapState | null = latest
    ? {
        sqrtPriceX96: latest.sqrtPriceX96,
        liquidity: latest.liquidity,
        priceQuote: latest.priceQuote?.toFixed() ?? null,
        priceUsd: latest.priceUsd?.toFixed() ?? null,
        timestamp: latest.timestamp,
        blockNumber: latest.blockNumber,
        tick: null,
      }
    : null;
  const liquidity: RetainedLiquidityState | null = snapshot
    ? {
        source: snapshot.source,
        reserveBase: snapshot.reserveBase?.toFixed(0) ?? null,
        reserveQuote: snapshot.reserveQuote?.toFixed(0) ?? null,
        liquidity: snapshot.liquidity,
        blockNumber: snapshot.blockNumber,
      }
    : null;
  const restored = restoreMarketFields({
    swap,
    liquidity,
    quoteDecimals: market?.quoteAsset.decimals ?? null,
    quoteUsd,
    rawMissing,
  });
  await tx.discoveredMarket.update({
    where: { id: marketId },
    data: {
      sqrtPriceX96: restored.sqrtPriceX96,
      tick: restored.tick,
      liquidity: restored.liquidity,
      priceQuote: restored.priceQuote,
      priceUsd: restored.priceUsd,
      liquidityUsd: restored.liquidityUsd,
      lastSwapAt: restored.lastSwapAt,
      lastSwapBlock: restored.lastSwapBlock,
    },
  });
  if (!restored.proven) {
    await tx.discoveryHistoryGap.upsert({
      where: { marketId_interval_openTime: { marketId, interval: "state", openTime: new Date(0) } },
      create: { id: `${marketId}:state:unavailable`, marketId, interval: "state", openTime: new Date(0), reason: "market-state-unproven" },
      update: { reason: "market-state-unproven" },
    });
    return;
  }
  await tx.discoveryHistoryGap.deleteMany({ where: { marketId, interval: "state" } });
}

async function rebuildRetainedCandles(tx: Prisma.TransactionClient, marketIds: string[], ancestor: bigint, from: Date, to: Date) {
  const markets = await tx.discoveredMarket.findMany({
    where: { id: { in: marketIds } },
    include: { baseAsset: true, quoteAsset: true },
  });
  const swaps = await tx.discoveredSwap.findMany({
    where: { marketId: { in: marketIds }, blockNumber: { lte: ancestor }, timestamp: { gte: from, lte: to } },
    orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
  });
  const records: DiscoveryCandleRecord[] = [];
  for (const market of markets) {
    if (market.baseAsset.decimals == null || market.quoteAsset.decimals == null) {
      const gaps = gapsForOrphan(market.id, from, to, "token-decimals-unavailable");
      for (const gap of gaps) {
        await tx.discoveryHistoryGap.upsert({
          where: { marketId_interval_openTime: { marketId: gap.marketId, interval: gap.interval, openTime: gap.openTime } },
          create: { id: `${gap.marketId}:${gap.interval}:${gap.openTime.toISOString()}`, ...gap },
          update: { reason: gap.reason },
        });
      }
      continue;
    }
    const baseDecimals = market.baseAsset.decimals;
    const quoteDecimals = market.quoteAsset.decimals;
    const rows: DiscoverySwapRecord[] = swaps.filter((row) => row.marketId === market.id).map((row) => ({
      id: row.id,
      marketId: row.marketId,
      txHash: row.txHash,
      logIndex: row.logIndex,
      blockNumber: row.blockNumber,
      timestamp: row.timestamp,
      trader: row.trader,
      sender: row.sender,
      amount0: row.amount0.toFixed(0),
      amount1: row.amount1.toFixed(0),
      baseAmount: row.baseAmount.toFixed(0),
      quoteAmount: row.quoteAmount.toFixed(0),
      priceQuote: row.priceQuote.toFixed(),
      priceUsd: row.priceUsd?.toFixed() ?? null,
      side: row.side as DiscoverySwapRecord["side"],
      sqrtPriceX96: row.sqrtPriceX96,
      liquidity: row.liquidity,
    }));
    const volumeFor = (swap: DiscoverySwapRecord) => ({
      base: unsignedHumanAmount(swap.baseAmount, baseDecimals) ?? "0",
      quote: unsignedHumanAmount(swap.quoteAmount, quoteDecimals) ?? "0",
      usd: isUsdPegQuote(market.quoteAsset.normalizedAddress) ? unsignedHumanAmount(swap.quoteAmount, quoteDecimals) : null,
    });
    for (const interval of ["5m", "1h", "1d"] as const) records.push(...aggregateDiscoveryCandles(rows, interval, volumeFor));
  }
  if (!records.length) return;
  const json = JSON.stringify(records);
  await tx.$executeRaw`INSERT INTO "DiscoveredCandle" ("marketId",interval,"openTime",open,high,low,close,"openUsd","highUsd","lowUsd","closeUsd","volumeBase","volumeQuote","volumeUsd","txCount","buyCount","sellCount")
    SELECT * FROM jsonb_to_recordset(${json}::jsonb) AS x("marketId" text,interval text,"openTime" timestamp,open numeric,high numeric,low numeric,close numeric,"openUsd" numeric,"highUsd" numeric,"lowUsd" numeric,"closeUsd" numeric,"volumeBase" numeric,"volumeQuote" numeric,"volumeUsd" numeric,"txCount" int,"buyCount" int,"sellCount" int)
    ON CONFLICT ("marketId",interval,"openTime") DO UPDATE SET
      open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,
      "openUsd"=excluded."openUsd","highUsd"=excluded."highUsd","lowUsd"=excluded."lowUsd","closeUsd"=excluded."closeUsd",
      "volumeBase"=excluded."volumeBase","volumeQuote"=excluded."volumeQuote","volumeUsd"=excluded."volumeUsd",
      "txCount"=excluded."txCount","buyCount"=excluded."buyCount","sellCount"=excluded."sellCount"`;
}

export async function storedDiscoveryHeaders(chainId: number, venueId: string, from: bigint, to: bigint): Promise<CanonicalHeader[]> {
  const rows = await prisma.canonicalBlock.findMany({
    where: { projector: discoveryProjector(chainId, venueId), chainId, number: { gte: from, lte: to } },
    orderBy: { number: "asc" },
  });
  return rows.map((row) => ({ number: row.number, hash: row.hash, parentHash: row.parentHash }));
}
