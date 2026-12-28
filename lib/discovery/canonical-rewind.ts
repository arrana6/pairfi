import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/discovery/db";
import { checkpointId } from "@/lib/discovery/identity";
import { rewindHistoricalV2Metrics } from "@/lib/discovery/historical-metric-store";
import { invalidateHistoricalV2Fork } from "@/lib/discovery/historical-store";
import { invalidateHistoricalLiquidityFork } from "@/lib/discovery/historical-liquidity-store";
import { discoveryProjector, type CanonicalHeader } from "@/lib/indexer/canonical";
import { rebuildOverlappingAggregates, replaceRebuiltAggregates, type RebuildSwap } from "./canonical-rebuild";
import { rewindContractsIfEnabled } from "@/lib/discovery/contract-runtime";
import { prismaQuery } from "@/lib/discovery/contract-pg";
import {
  WriterFenceRequired,
  assertDiscoveryFencePresent,
  currentWriterFence,
  guardWriterFence,
} from "@/lib/discovery/writer-fence";

type IdRow = { id: string; marketId: string; side?: string };
type SwapRow = IdRow & {
  side: string;
  blockNumber: bigint;
  logIndex: number;
  timestamp: Date;
  priceQuote: { toFixed?: () => string } | string | null;
  priceUsd: { toFixed?: () => string } | string | null;
  quoteAmount?: { toString?: () => string } | string | null;
  baseAmount?: { toString?: () => string } | string | null;
};
type MarketRow = { id: string; tradeCount: number; buyCount: number; sellCount: number };

export type EvidenceTx = {
  $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  discoveredSwap: {
    findMany: (args: unknown) => Promise<SwapRow[]>;
    deleteMany: (args: unknown) => Promise<{ count: number }>;
  };
  liquiditySnapshot: {
    findMany: (args: unknown) => Promise<IdRow[]>;
    deleteMany: (args: unknown) => Promise<{ count: number }>;
  };
  discoveredCandle: { deleteMany: (args: unknown) => Promise<{ count: number }> };
  discoveryMetricBucket: { deleteMany: (args: unknown) => Promise<{ count: number }> };
  discoveryMetricCursor: {
    findUnique: (args: unknown) => Promise<{ id: string; lastBlock: bigint; since?: Date | null } | null>;
    update: (args: unknown) => Promise<unknown>;
  };
  discoveryIndexerState: {
    findUnique: (args: unknown) => Promise<{ id: string; lastBlock: bigint; safeBlock: bigint } | null>;
    update: (args: unknown) => Promise<unknown>;
  };
  discoveredMarket: {
    findMany: (args: unknown) => Promise<MarketRow[]>;
    update: (args: unknown) => Promise<unknown>;
  };
};

function decimalText(value: { toFixed?: () => string; toString?: () => string } | string | null | undefined): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  return value.toFixed?.() ?? null;
}

/** Deletes evidence above the ancestor and moves the checkpoint backward. Caller holds the fence transaction. */
export async function rewindDiscoveryEvidence(
  tx: EvidenceTx,
  input: { chainId: number; venueId: string; ancestor: CanonicalHeader; orphanNotBefore: Date },
): Promise<{ snapshots: number; swaps: number; candles: number }> {
  assertDiscoveryFencePresent();
  const prefix = `${input.chainId}:${input.venueId}:`;
  const above = { gt: input.ancestor.number };
  const swaps = await tx.discoveredSwap.findMany({
    where: { blockNumber: above, marketId: { startsWith: prefix } },
  });
  const snapshots = await tx.liquiditySnapshot.findMany({
    where: { blockNumber: above, marketId: { startsWith: prefix } },
  });
  const marketIds = [...new Set([...swaps.map((row) => row.marketId), ...snapshots.map((row) => row.marketId)])];
  if (swaps.length) await tx.discoveredSwap.deleteMany({ where: { id: { in: swaps.map((row) => row.id) } } });
  if (snapshots.length) await tx.liquiditySnapshot.deleteMany({ where: { id: { in: snapshots.map((row) => row.id) } } });
  let removedCandles = 0;
  if (marketIds.length) {
    const ids = Prisma.join(marketIds);
    removedCandles = Number(await tx.$executeRaw`
      DELETE FROM "DiscoveredCandle"
      WHERE "marketId" IN (${ids})
        AND "openTime" + CASE "interval"
          WHEN '5m' THEN interval '5 minutes'
          WHEN '1h' THEN interval '1 hour'
          WHEN '1d' THEN interval '1 day'
          ELSE interval '5 minutes'
        END > ${input.orphanNotBefore}`);
    await tx.$executeRaw`
      DELETE FROM "DiscoveryMetricBucket"
      WHERE "marketId" IN (${Prisma.join(marketIds)})
        AND "openTime" + interval '5 minutes' > ${input.orphanNotBefore}`;
  }
  await tx.$executeRaw`
    DELETE FROM "CanonicalBlock"
    WHERE projector = ${discoveryProjector(input.chainId, input.venueId)}
      AND "chainId" = ${input.chainId}
      AND number > ${input.ancestor.number}`;
  const markets = marketIds.length
    ? await tx.discoveredMarket.findMany({ where: { id: { in: marketIds } } })
    : [];
  const remaining = marketIds.length
    ? await tx.discoveredSwap.findMany({
        where: { marketId: { in: marketIds }, blockNumber: { lte: input.ancestor.number } },
      })
    : [];
  const cursorBefore = await tx.discoveryMetricCursor.findUnique({ where: { id: checkpointId(input.chainId, input.venueId) } });
  const rebuilt = rebuildOverlappingAggregates({
    orphanNotBefore: input.orphanNotBefore,
    ancestorBlock: input.ancestor.number,
    coverageSince: cursorBefore?.since ?? null,
    marketIds,
    swaps: remaining.map((row): RebuildSwap => ({
      marketId: row.marketId,
      blockNumber: row.blockNumber,
      logIndex: row.logIndex,
      timestamp: row.timestamp,
      side: row.side,
      quoteAmount: decimalText(row.quoteAmount),
      baseAmount: decimalText(row.baseAmount),
      priceQuote: decimalText(row.priceQuote),
      priceUsd: decimalText(row.priceUsd),
    })),
  });
  await replaceRebuiltAggregates(tx, rebuilt);
  const incompleteMarkets = new Set(rebuilt.incomplete.map((row) => row.marketId));
  for (const market of markets) {
    const dropped = swaps.filter((row) => row.marketId === market.id);
    const kept = remaining
      .filter((row) => row.marketId === market.id)
      .sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
    const latest = kept.length ? kept[kept.length - 1]! : null;
    const buys = dropped.filter((row) => row.side === "BUY").length;
    const sells = dropped.filter((row) => row.side === "SELL").length;
    await tx.discoveredMarket.update({
      where: { id: market.id },
      data: {
        tradeCount: Math.max(0, market.tradeCount - dropped.length),
        buyCount: Math.max(0, market.buyCount - buys),
        sellCount: Math.max(0, market.sellCount - sells),
        liquidityUsd: null,
        lastSwapAt: latest?.timestamp ?? null,
        lastSwapBlock: latest?.blockNumber ?? null,
        priceQuote: decimalText(latest?.priceQuote),
        priceUsd: decimalText(latest?.priceUsd),
        ...(incompleteMarkets.has(market.id) ? { metricsSince: null } : {}),
      },
    });
  }
  const id = checkpointId(input.chainId, input.venueId);
  const checkpoint = await tx.discoveryIndexerState.findUnique({ where: { id } });
  if (!checkpoint) throw new Error("Canonical rewind has no checkpoint to move.");
  if (checkpoint.lastBlock <= input.ancestor.number) {
    throw new Error("Canonical rewind would not move the checkpoint backward.");
  }
  await tx.discoveryIndexerState.update({
    where: { id },
    data: { lastBlock: input.ancestor.number, safeBlock: input.ancestor.number },
  });
  const cursor = await tx.discoveryMetricCursor.findUnique({ where: { id } });
  if (cursor && (cursor.lastBlock > input.ancestor.number || rebuilt.incomplete.length > 0)) {
    await tx.discoveryMetricCursor.update({
      where: { id },
      data: {
        lastBlock: cursor.lastBlock > input.ancestor.number ? input.ancestor.number : cursor.lastBlock,
        through: input.orphanNotBefore,
        ...(rebuilt.incomplete.length ? { since: null } : {}),
      },
    });
  }
  return { snapshots: snapshots.length, swaps: swaps.length, candles: removedCandles };
}

export async function commitCanonicalRewind(input: {
  chainId: number;
  venueId: string;
  ancestor: CanonicalHeader;
  orphanNotBefore: Date;
}): Promise<{ snapshots: number; swaps: number; candles: number }> {
  assertDiscoveryFencePresent();
  const fence = currentWriterFence();
  if (!fence) throw new WriterFenceRequired("Canonical rewind requires the discovery writer fence.");
  return prisma.$transaction(async (tx) => {
    await guardWriterFence(tx, fence);
    const [historical] = await tx.$queryRaw<Array<{ rel: string | null }>>`
      SELECT to_regclass('public."HistoricalV2Event"')::text AS rel`;
    if (historical?.rel) {
      await invalidateHistoricalV2Fork(tx, {
        chainId: input.chainId,
        ancestorNumber: input.ancestor.number,
        ancestorHash: input.ancestor.hash,
      });
    }
    await invalidateHistoricalLiquidityFork(tx, {
      chainId: input.chainId,
      ancestorNumber: input.ancestor.number,
      ancestorHash: input.ancestor.hash,
    });
    if (historical?.rel) {
      await rewindHistoricalV2Metrics(tx, {
        chainId: input.chainId,
        ancestorNumber: input.ancestor.number,
      });
    }
    const eventCursorId = checkpointId(input.chainId, "uniswap-v2-events");
    if (eventCursorId !== checkpointId(input.chainId, input.venueId)) {
      const eventCursor = await tx.discoveryIndexerState.findUnique({ where: { id: eventCursorId } });
      if (eventCursor && eventCursor.lastBlock > input.ancestor.number) {
        await tx.discoveryIndexerState.update({
          where: { id: eventCursorId },
          data: { lastBlock: input.ancestor.number, safeBlock: input.ancestor.number },
        });
      }
    }
    await rewindContractsIfEnabled(prismaQuery(tx), fence.epoch, {
      number: input.ancestor.number,
      hash: input.ancestor.hash,
    });
    const rewound = await rewindDiscoveryEvidence(tx as unknown as EvidenceTx, input);
    await guardWriterFence(tx, fence);
    return rewound;
  }, { timeout: 120_000, maxWait: 5_000 });
}

export function forgetOrphanedEvidence(
  store: {
    snapshots: Array<{ blockNumber: bigint; marketId: string }>;
    swaps: Map<string, { blockNumber: bigint; marketId: string }>;
    candles: Map<string, { openTime: Date; marketId: string }>;
    getCheckpoint: (id: string) => { id: string; chainId: number; venueId: string; lastBlock: bigint; safeBlock: bigint; startBlock: bigint } | undefined;
    upsertCheckpoint: (row: { id: string; chainId: number; venueId: string; lastBlock: bigint; safeBlock: bigint; startBlock: bigint }) => void;
  },
  input: { chainId: number; venueId: string; ancestor: bigint; orphanNotBefore: Date },
): void {
  const prefix = `${input.chainId}:${input.venueId}:`;
  for (let i = store.snapshots.length - 1; i >= 0; i--) {
    const row = store.snapshots[i]!;
    if (row.marketId.startsWith(prefix) && row.blockNumber > input.ancestor) store.snapshots.splice(i, 1);
  }
  for (const [id, row] of store.swaps) {
    if (row.marketId.startsWith(prefix) && row.blockNumber > input.ancestor) store.swaps.delete(id);
  }
  for (const [id, row] of store.candles) {
    if (row.marketId.startsWith(prefix) && row.openTime >= input.orphanNotBefore) store.candles.delete(id);
  }
  const checkpoint = checkpointId(input.chainId, input.venueId);
  const current = store.getCheckpoint(checkpoint);
  if (current && current.lastBlock > input.ancestor) {
    store.upsertCheckpoint({ ...current, lastBlock: input.ancestor, safeBlock: input.ancestor });
  }
}
