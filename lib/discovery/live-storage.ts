import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/discovery/db";
import { assertDiscoveryFencePresent, guardBoundWriterFence } from "@/lib/discovery/writer-fence";
import { aggregateDiscoveryCandles } from "./candles";
import type { MemoryDiscoveryStore } from "./engine";
import { discoveryStoragePolicy, derivedWrites, selectRawSwapsForPersist, DISCOVERY_STORED_INTERVALS, type StorageMode } from "./storage-policy";
import type { DiscoveryCandleRecord, DiscoveryCheckpoint, DiscoverySwapRecord } from "./types";
import { persistCanonicalBlocks, type CanonicalRecord } from "./canonical-store";
import { persistV2LiquiditySnapshots } from "./liquidity-evidence";
import { persistHistoricalV2LiquidityEvents,
  persistHistoricalV4LiquidityEvents } from "./historical-liquidity-store";
import { humanAmount, isUsdPegQuote } from "./pricing";

export type LiveStorageWindow = { from: bigint; fromTime: Date; toTime: Date; complete: boolean };
type Cursor = { lastBlock: bigint; since: Date | null; through: Date };

/** Required catalog/current-state writes must finish first. This transaction commits the
 * aggregate watermark, optional history and checkpoint together. Replay remains idempotent
 * even after raw rows have expired. Only the ordered, confirmation-delayed live stream may call it. */
export async function commitLiveWindow(store: MemoryDiscoveryStore, next: DiscoveryCheckpoint,
  window: LiveStorageWindow, mode: StorageMode, db = prisma, now = new Date()) {
  if (window.from > next.lastBlock || window.fromTime > window.toTime) throw new Error("Invalid live storage window");
  assertDiscoveryFencePresent();
  await db.$transaction(async (tx) => {
    await guardBoundWriterFence(tx);
    await applyLiveWindow(tx, store, next, window, mode, now);
  }, {timeout:30_000,maxWait:5000});
}

/** Caller owns the transaction. Snapshot and canonical rows are written before the checkpoint upsert. */
export async function applyLiveWindow(tx: Prisma.TransactionClient, store: MemoryDiscoveryStore, next: DiscoveryCheckpoint,
  window: LiveStorageWindow, mode: StorageMode, now = new Date(), canonicalBlocks: CanonicalRecord[] = []) {
  assertDiscoveryFencePresent();
  await guardBoundWriterFence(tx);
  if (window.from > next.lastBlock || window.fromTime > window.toTime) throw new Error("Invalid live storage window");
  const policy = discoveryStoragePolicy();
  const writes = derivedWrites(mode);
  const id = next.id;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
  const [cursor] = await tx.$queryRaw<Cursor[]>`SELECT "lastBlock", since, through FROM "DiscoveryMetricCursor" WHERE id=${id} FOR UPDATE`;
  // Never regress a cursor or resurrect old raw rows after retention.
  if (cursor && next.lastBlock <= cursor.lastBlock) return;
  const fresh = [...store.swaps.values()]
    .filter(s => s.marketId.startsWith(id + ":") && s.blockNumber >= window.from && s.blockNumber <= next.lastBlock && (!cursor || s.blockNumber > cursor.lastBlock))
    .sort((a,b) => a.blockNumber < b.blockNumber ? -1 : a.blockNumber > b.blockNumber ? 1 : a.logIndex-b.logIndex);
  const complete = writes.metrics && window.complete;
  const contiguous = cursor && window.from <= cursor.lastBlock + 1n && window.toTime >= cursor.through;
  const since = complete ? (contiguous && cursor.since ? cursor.since : window.fromTime) : null;
  if (complete) {
    const eligible = fresh.filter(s => s.timestamp.getTime() >= now.getTime()-policy.metricHours*3_600_000);
    if (eligible.length) {
      const json = JSON.stringify(eligible.map(s => ({ marketId:s.marketId, timestamp:s.timestamp.toISOString(), quote:s.quoteAmount, side:s.side })));
      await tx.$executeRaw`INSERT INTO "DiscoveryMetricBucket" ("marketId","openTime","quoteAmount",trades,buys,sells)
        SELECT x."marketId", date_bin(interval '5 minutes', x.timestamp, timestamp '1970-01-01'),sum(x.quote),count(*)::int,
          count(*) FILTER (WHERE x.side='BUY')::int,count(*) FILTER (WHERE x.side='SELL')::int
        FROM jsonb_to_recordset(${json}::jsonb) AS x("marketId" text,timestamp timestamp,quote numeric,side text)
        GROUP BY 1,2 ON CONFLICT ("marketId","openTime") DO UPDATE SET
          "quoteAmount"="DiscoveryMetricBucket"."quoteAmount"+excluded."quoteAmount",
          trades="DiscoveryMetricBucket".trades+excluded.trades,
          buys="DiscoveryMetricBucket".buys+excluded.buys,sells="DiscoveryMetricBucket".sells+excluded.sells`;
    }
    const known = [...store.dirtyMarkets].filter(m => m.startsWith(id + ":"));
    // First proven live observation, never backdate coverage from historical replay.
    if (known.length) await tx.$executeRaw`UPDATE "DiscoveredMarket" SET "metricsSince"=${window.fromTime}
      WHERE id IN (${Prisma.join(known)}) AND "metricsSince" IS NULL`;
  }
  if (writes.swaps) {
    const rows = selectRawSwapsForPersist(fresh, now, policy);
    if (rows.length > 0) for (let offset = 0; offset < rows.length; offset += 500) {
      await tx.discoveredSwap.createMany({ data: rows.slice(offset, offset + 500), skipDuplicates: true });
    }
  }
  if (writes.candles && window.complete) await writeCandles(tx,store,fresh,now);
  const snapshots = [...store.snapshots].filter((row) =>
    row.marketId.startsWith(id + ":") && row.blockNumber >= window.from && row.blockNumber <= next.lastBlock
    && (!cursor || row.blockNumber > cursor.lastBlock));
  await persistV2LiquiditySnapshots(tx, snapshots);
  const v4Liquidity = store.v4LiquidityEvents.filter((row) =>
    row.blockNumber >= window.from && row.blockNumber <= next.lastBlock
    && (!cursor || row.blockNumber > cursor.lastBlock));
  if (v4Liquidity.length) await persistHistoricalV4LiquidityEvents(tx, v4Liquidity);
  const v2Liquidity = store.v2LiquidityEvents.filter((row) =>
    row.blockNumber >= window.from && row.blockNumber <= next.lastBlock
    && (!cursor || row.blockNumber > cursor.lastBlock));
  if (v2Liquidity.length) await persistHistoricalV2LiquidityEvents(tx, v2Liquidity);
  await persistCanonicalBlocks(tx, { chainId: next.chainId, venueId: next.venueId, blocks: canonicalBlocks });
    const metric = nextMetricCursorState({
      cursor: cursor ? { lastBlock: cursor.lastBlock, since: cursor.since, through: cursor.through } : null,
      eventComplete: complete,
      nextBlock: next.lastBlock,
      since,
      through: window.toTime,
    });
    if (metric) {
      await tx.$executeRaw`INSERT INTO "DiscoveryMetricCursor" (id,"lastBlock",since,through)
        VALUES (${id},${metric.lastBlock},${metric.since},${metric.through}) ON CONFLICT (id) DO UPDATE SET
        "lastBlock"=excluded."lastBlock",since=excluded.since,through=excluded.through`;
    }
  await tx.discoveryIndexerState.upsert({where:{id},create:next,update:{lastBlock:next.lastBlock,safeBlock:next.safeBlock,startBlock:next.startBlock}});
}

/**
 * Metrics move only when the window's events were indexed.
 * An incomplete window invalidates `since` and leaves `lastBlock` where the last complete window finished.
 * The venue checkpoint is a separate resume cursor and is not this watermark.
 */
export function nextMetricCursorState(input: {
  cursor: { lastBlock: bigint; since: Date | null; through: Date } | null;
  eventComplete: boolean;
  nextBlock: bigint;
  since: Date | null;
  through: Date;
}): { lastBlock: bigint; since: Date | null; through: Date } | null {
  if (!input.eventComplete) {
    if (!input.cursor) return null;
    return { lastBlock: input.cursor.lastBlock, since: null, through: input.cursor.through };
  }
  return { lastBlock: input.nextBlock, since: input.since, through: input.through };
}

async function writeCandles(tx: Prisma.TransactionClient, store: MemoryDiscoveryStore, rows: DiscoverySwapRecord[], now: Date) {
  const groups = new Map<string,DiscoverySwapRecord[]>();
  for (const row of rows) { const group=groups.get(row.marketId) ?? [];group.push(row);groups.set(row.marketId,group); }
  const policy=discoveryStoragePolicy();
  const records: DiscoveryCandleRecord[] = [];
  for (const [id,swaps] of groups) {
    const market=store.getMarket(id);
    if (!market) throw new Error("Missing candle market");
    const base=store.getAsset(market.baseAssetId), quote=store.getAsset(market.quoteAssetId);
    // Unknown token units cannot support truthful chart volume.
    if (base?.decimals == null || quote?.decimals == null) continue;
    const baseDecimals = base.decimals, quoteDecimals = quote.decimals;
    const volumeFor=(s:DiscoverySwapRecord)=>({
      base:humanAmount(BigInt(s.baseAmount),baseDecimals) ?? "0",
      quote:humanAmount(BigInt(s.quoteAmount),quoteDecimals) ?? "0",
      usd:quote && isUsdPegQuote(quote.normalizedAddress) ? humanAmount(BigInt(s.quoteAmount),quoteDecimals) : null,
    });
    for(const interval of DISCOVERY_STORED_INTERVALS) {
      const candles=aggregateDiscoveryCandles(swaps,interval,volumeFor)
        .filter(c=>c.openTime.getTime()>=now.getTime()-policy.candleHours[interval]*3_600_000);
      records.push(...candles);
    }
  }
  // Batch across markets: one network round trip per 500 candles, not three per market.
  for (let offset = 0; offset < records.length; offset += 500) {
      const json=JSON.stringify(records.slice(offset, offset + 500));
      await tx.$executeRaw`INSERT INTO "DiscoveredCandle" ("marketId",interval,"openTime",open,high,low,close,"openUsd","highUsd","lowUsd","closeUsd","volumeBase","volumeQuote","volumeUsd","txCount","buyCount","sellCount")
        SELECT * FROM jsonb_to_recordset(${json}::jsonb) AS x("marketId" text,interval text,"openTime" timestamp,open numeric,high numeric,low numeric,close numeric,"openUsd" numeric,"highUsd" numeric,"lowUsd" numeric,"closeUsd" numeric,"volumeBase" numeric,"volumeQuote" numeric,"volumeUsd" numeric,"txCount" int,"buyCount" int,"sellCount" int)
        ON CONFLICT ("marketId",interval,"openTime") DO UPDATE SET
          high=greatest("DiscoveredCandle".high,excluded.high),low=least("DiscoveredCandle".low,excluded.low),close=excluded.close,
          "highUsd"=greatest("DiscoveredCandle"."highUsd",excluded."highUsd"),"lowUsd"=least("DiscoveredCandle"."lowUsd",excluded."lowUsd"),"closeUsd"=excluded."closeUsd",
          "volumeBase"="DiscoveredCandle"."volumeBase"+excluded."volumeBase","volumeQuote"="DiscoveredCandle"."volumeQuote"+excluded."volumeQuote",
          "volumeUsd"=CASE WHEN "DiscoveredCandle"."volumeUsd" IS NULL AND excluded."volumeUsd" IS NULL THEN NULL ELSE coalesce("DiscoveredCandle"."volumeUsd",0)+coalesce(excluded."volumeUsd",0) END,
          "txCount"="DiscoveredCandle"."txCount"+excluded."txCount","buyCount"="DiscoveredCandle"."buyCount"+excluded."buyCount","sellCount"="DiscoveredCandle"."sellCount"+excluded."sellCount"`;
  }
}
