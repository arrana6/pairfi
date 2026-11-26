import type { Candle } from "@/lib/api/types";
import type { useDiscoveryCandles } from "@/hooks/use-api";
import { parsePlain } from "@/lib/decimal-plain";
import { addAmounts, cmpPrice } from "./pricing";

type Row = NonNullable<ReturnType<typeof useDiscoveryCandles>["data"]>["candles"][number];
export function chartCandles(rows: Row[]): {candles: Candle[]; hasUsd: boolean} {
  const valid = [...new Map(rows.filter(c => Number.isFinite(Date.parse(c.t)) && [c.o,c.h,c.l,c.c].every(v=>v!==null && Number.isFinite(Number(v)) && Number(v)>0)).map(c=>[c.t,c])).values()].sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
  const hasUsd = valid.length > 0 && valid.every(c=>[c.oUsd,c.hUsd,c.lUsd,c.cUsd].every(v=>v!=null && Number(v)>0));
  return {hasUsd, candles: valid.map(c=>({...c, oUsd:c.oUsd??undefined,hUsd:c.hUsd??undefined,lUsd:c.lUsd??undefined,cUsd:c.cUsd??c.c,quoteUsd:'0',v:c.volumeQuote,mcap:'0',liq:'0'}))};
}

export const SIX_HOUR_MS = 6 * 60 * 60 * 1000;

/** Stored 1h candle fields needed to roll a 6h bar. Missing hours are never synthesized. */
export type HourlyCandleInput = {
  t: string;
  o: string;
  h: string;
  l: string;
  c: string;
  oUsd?: string | null;
  hUsd?: string | null;
  lUsd?: string | null;
  cUsd?: string | null;
  volumeBase: string;
  volumeQuote: string;
  volumeUsd?: string | null;
  n?: number;
  buyCount?: number;
  sellCount?: number;
};

export type RolledSixHourCandle = {
  t: string;
  o: string;
  h: string;
  l: string;
  c: string;
  oUsd: string | null;
  hUsd: string | null;
  lUsd: string | null;
  cUsd: string | null;
  volumeBase: string;
  volumeQuote: string;
  v: string;
  n: number;
  buyCount: number;
  sellCount: number;
};

export function sixHourOpenMs(timeMs: number): number | null {
  if (!Number.isFinite(timeMs)) return null;
  return Math.floor(timeMs / SIX_HOUR_MS) * SIX_HOUR_MS;
}

function positivePrice(value: string | null | undefined): boolean {
  return value != null && cmpPrice(value, "0") > 0;
}

function finiteCount(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Build 6h bars from real 1h candles.
 * Open is the first real hour's open, close is the last real hour's close,
 * high/low are the max/min of real hours, and volume is their sum.
 * A bucket with no real hour is omitted. `omitBucket` drops one bucket whose
 * source hour was not fully loaded.
 */
export function rollupHourlyCandles(
  rows: readonly HourlyCandleInput[],
  options?: { omitBucket?: number | null },
): RolledSixHourCandle[] {
  const groups = new Map<number, HourlyCandleInput[]>();
  for (const row of rows) {
    const openMs = Date.parse(row.t);
    if (!Number.isFinite(openMs) || openMs % (60 * 60 * 1000) !== 0) continue;
    const bucket = sixHourOpenMs(openMs);
    if (bucket == null) continue;
    if (![row.o, row.h, row.l, row.c].every(positivePrice)) continue;
    if (parsePlain(row.volumeBase) == null || parsePlain(row.volumeQuote) == null) continue;
    if (finiteCount(row.n) == null || finiteCount(row.buyCount) == null || finiteCount(row.sellCount) == null) continue;
    const list = groups.get(bucket);
    if (list) list.push(row);
    else groups.set(bucket, [row]);
  }
  const omit = options?.omitBucket ?? null;
  const bars: RolledSixHourCandle[] = [];
  for (const bucket of [...groups.keys()].sort((a, b) => a - b)) {
    if (omit != null && bucket === omit) continue;
    const unique: HourlyCandleInput[] = [];
    const seen = new Set<number>();
    for (const row of groups.get(bucket)!.slice().sort((a, b) => Date.parse(a.t) - Date.parse(b.t))) {
      const time = Date.parse(row.t);
      if (seen.has(time)) continue;
      seen.add(time);
      unique.push(row);
    }
    if (!unique.length) continue;
    const first = unique[0]!;
    const last = unique[unique.length - 1]!;
    let high = first.h;
    let low = first.l;
    let volumeBase = "0";
    let volumeQuote = "0";
    let txCount = 0;
    let buyCount = 0;
    let sellCount = 0;
    const usd = unique.every((row) => positivePrice(row.oUsd) && positivePrice(row.hUsd) && positivePrice(row.lUsd) && positivePrice(row.cUsd));
    let highUsd = usd ? first.hUsd! : null;
    let lowUsd = usd ? first.lUsd! : null;
    const volumeUsdKnown = unique.every((row) => parsePlain(row.volumeUsd) != null);
    let volumeUsd: string | null = volumeUsdKnown ? "0" : null;
    for (const row of unique) {
      if (cmpPrice(row.h, high) > 0) high = row.h;
      if (cmpPrice(row.l, low) < 0) low = row.l;
      volumeBase = addAmounts(volumeBase, row.volumeBase);
      volumeQuote = addAmounts(volumeQuote, row.volumeQuote);
      txCount += finiteCount(row.n)!;
      buyCount += finiteCount(row.buyCount)!;
      sellCount += finiteCount(row.sellCount)!;
      if (usd && highUsd && lowUsd) {
        if (cmpPrice(row.hUsd!, highUsd) > 0) highUsd = row.hUsd!;
        if (cmpPrice(row.lUsd!, lowUsd) < 0) lowUsd = row.lUsd!;
      }
      if (volumeUsd != null) volumeUsd = addAmounts(volumeUsd, row.volumeUsd);
    }
    bars.push({
      t: new Date(bucket).toISOString(),
      o: first.o,
      h: high,
      l: low,
      c: last.c,
      oUsd: usd ? first.oUsd ?? null : null,
      hUsd: highUsd,
      lUsd: lowUsd,
      cUsd: usd ? last.cUsd ?? null : null,
      volumeBase,
      volumeQuote,
      v: volumeUsd ?? volumeQuote,
      n: txCount,
      buyCount,
      sellCount,
    });
  }
  return bars;
}
