import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/discovery/db";
import { discoveryProjector, type CanonicalHeader } from "@/lib/indexer/canonical";
import { aggregateDiscoveryCandles, bucketStartUtc } from "./candles";
import type { MemoryDiscoveryStore } from "./engine";
import { applyDiscoveryReceipts } from "./receipts";
import { metricCursorSince } from "./coverage";
import { discoveryStoragePolicy, derivedWrites, DISCOVERY_STORED_INTERVALS, type StorageMode } from "./storage-policy";
import type { DiscoveryCandleRecord, DiscoveryCheckpoint, DiscoverySwapRecord } from "./types";
import { candleIsSuppressed, type HistoryGap } from "./history-gap";
import { isUsdPegQuote, unsignedHumanAmount } from "./pricing";

export type LiveStorageWindow = { from: bigint; fromTime: Date; toTime: Date; complete: boolean; headers?: CanonicalHeader[] };
export type LiveCommitTiming = { receiptsMs: number; candlesMs: number; canonicalMs: number; checkpointMs: number };
type Cursor = { lastBlock: bigint; since: Date | null; through: Date };

/** Required catalog/current-state writes must finish first. This transaction commits the
 * aggregate watermark, optional history and checkpoint together. Replay remains idempotent
 * even after raw rows have expired. Only the ordered, confirmation-delayed live stream may call it. */
export async function commitLiveWindow(store: MemoryDiscoveryStore, next: DiscoveryCheckpoint,
  window: LiveStorageWindow, mode: StorageMode, db = prisma, now = new Date(), timing: LiveCommitTiming | null = null) {
  if (window.from > next.lastBlock || window.fromTime > window.toTime) throw new Error("Invalid live storage window");
  const policy = discoveryStoragePolicy();
  const plan = liveCommitPlan(mode, window.complete);
  const id = next.id;
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
    const [cursor] = await tx.$queryRaw<Cursor[]>`SELECT "lastBlock", since, through FROM "DiscoveryMetricCursor" WHERE id=${id} FOR UPDATE`;
    // Never regress a cursor or resurrect old raw rows after retention.
    if (cursor && next.lastBlock <= cursor.lastBlock) return;
    const gapRows = await tx.discoveryHistoryGap.findMany({ where: { marketId: { startsWith: `${id}:` } } });
    const gaps: HistoryGap[] = gapRows.map((gap) => ({ marketId: gap.marketId, interval: gap.interval, openTime: gap.openTime, reason: gap.reason }));
    const fresh = [...store.swaps.values()]
      .filter(s => s.marketId.startsWith(id + ":") && s.blockNumber >= window.from && s.blockNumber <= next.lastBlock && (!cursor || s.blockNumber > cursor.lastBlock))
      .sort((a,b) => a.blockNumber < b.blockNumber ? -1 : a.blockNumber > b.blockNumber ? 1 : a.logIndex-b.logIndex);
    const complete = plan.metrics;
    const contiguous = cursor && window.from <= cursor.lastBlock + 1n && window.toTime >= cursor.through;
    const since = metricCursorSince({
      complete,
      contiguous: Boolean(contiguous),
      previousSince: cursor?.since ?? null,
      windowFrom: window.fromTime,
    });
    if (complete) {
      const eligible = fresh.filter(s => s.timestamp.getTime() >= now.getTime()-policy.metricHours*3_600_000 && !candleIsSuppressed(gaps, s.marketId, "5m", bucketStartUtc(s.timestamp, "5m") ?? s.timestamp));
      if (eligible.length) {
        const json = JSON.stringify(eligible.map(s => ({ marketId:s.marketId, timestamp:s.timestamp.toISOString(), quote:absRaw(s.quoteAmount), side:s.side })));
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
    const recent = fresh.filter(s => s.timestamp.getTime() >= now.getTime()-policy.rawHours*3_600_000);
    // Receipts require a raw row. Swaps outside raw retention must not abort the checkpoint.
    const rawRows = plan.rawSwaps && policy.rawHours > 0 ? recent : [];
    const receiptStarted = Date.now();
    if (rawRows.length) await applyDiscoveryReceipts(tx, rawRows, rawRows);
    if (timing) timing.receiptsMs += Date.now() - receiptStarted;
    // Known swaps inside candle retention are real bars, including during catch-up and partial windows.
    const candleStarted = Date.now();
    if (plan.candles) await writeCandles(tx,store,fresh,now,gaps);
    if (timing) timing.candlesMs += Date.now() - candleStarted;
    await tx.$executeRaw`INSERT INTO "DiscoveryMetricCursor" (id,"lastBlock",since,through)
      VALUES (${id},${next.lastBlock},${since},${window.toTime}) ON CONFLICT (id) DO UPDATE SET
      "lastBlock"=excluded."lastBlock",since=excluded.since,through=excluded.through`;
    const projector = discoveryProjector(next.chainId, next.venueId);
    const headers = window.headers ?? [];
    const canonicalStarted = Date.now();
    if (headers.length) {
      const json = JSON.stringify(headers.map((header) => ({
        number: header.number.toString(),
        hash: header.hash,
        parentHash: header.parentHash,
      })));
      await tx.$executeRaw`
        INSERT INTO "CanonicalBlock" (projector, "chainId", number, hash, "parentHash")
        SELECT ${projector}, ${next.chainId}, x.number::bigint, x.hash, x."parentHash"
        FROM jsonb_to_recordset(${json}::jsonb) AS x(number text, hash text, "parentHash" text)
        ON CONFLICT (projector, "chainId", number) DO UPDATE SET
          hash = excluded.hash, "parentHash" = excluded."parentHash"`;
    }
    if (timing) timing.canonicalMs += Date.now() - canonicalStarted;
    const checkpointStarted = Date.now();
    await tx.discoveryIndexerState.upsert({where:{id},create:next,update:{lastBlock:next.lastBlock,safeBlock:next.safeBlock,startBlock:next.startBlock,lastBlockHash:next.lastBlockHash,lastParentHash:next.lastParentHash}});
    if (timing) timing.checkpointMs += Date.now() - checkpointStarted;
  }, {timeout:30_000,maxWait:5000});
}

/** Metrics stay gated on a complete live window. Candles are written from the swaps that were decoded. */
export function liveCommitPlan(mode: StorageMode, windowComplete: boolean) {
  const writes = derivedWrites(mode);
  return {
    metrics: writes.metrics && windowComplete,
    candles: writes.candles,
    rawSwaps: writes.swaps,
  };
}

function absRaw(value: string): string {
  return value.startsWith("-") ? value.slice(1) : value;
}

async function writeCandles(tx: Prisma.TransactionClient, store: MemoryDiscoveryStore, rows: DiscoverySwapRecord[], now: Date, gaps: HistoryGap[] = []) {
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
      base:unsignedHumanAmount(s.baseAmount, baseDecimals) ?? "0",
      quote:unsignedHumanAmount(s.quoteAmount, quoteDecimals) ?? "0",
      usd:quote && isUsdPegQuote(quote.normalizedAddress) ? unsignedHumanAmount(s.quoteAmount, quoteDecimals) : null,
    });
    for(const interval of DISCOVERY_STORED_INTERVALS) {
      const candles=aggregateDiscoveryCandles(swaps,interval,volumeFor)
        .filter(c=>c.openTime.getTime()>=now.getTime()-policy.candleHours[interval]*3_600_000);
      records.push(...candles.filter((candle) => !candleIsSuppressed(gaps, candle.marketId, candle.interval, candle.openTime)));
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
