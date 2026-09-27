import type { Candle } from "@/lib/api/types";
import type { useDiscoveryCandles } from "@/hooks/use-api";
type Row = NonNullable<ReturnType<typeof useDiscoveryCandles>["data"]>["candles"][number];
export function chartCandles(rows: Row[]): {candles: Candle[]; hasUsd: boolean} {
  const valid = [...new Map(rows.filter(c => Number.isFinite(Date.parse(c.t)) && [c.o,c.h,c.l,c.c].every(v=>v!==null && Number.isFinite(Number(v)) && Number(v)>0)).map(c=>[c.t,c])).values()].sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
  const hasUsd = valid.length > 0 && valid.every(c=>[c.oUsd,c.hUsd,c.lUsd,c.cUsd].every(v=>v!=null && Number(v)>0));
  return {hasUsd, candles: valid.map(c=>({...c, oUsd:c.oUsd??undefined,hUsd:c.hUsd??undefined,lUsd:c.lUsd??undefined,cUsd:c.cUsd??c.c,quoteUsd:'0',v:c.volumeQuote,mcap:'0',liq:'0'}))};
}
