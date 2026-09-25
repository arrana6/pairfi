"use client";

import { useMemo, useState } from "react";
import { CandleChart } from "@/components/candle-chart";
import { useDiscoveryCandles } from "@/hooks/use-api";
import { DISCOVERY_CHART_INTERVALS } from "@/lib/discovery/storage-policy";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { chartCandles } from "@/lib/discovery/chart-data";

export function DiscoveryMarketChart({chainId,venueId,poolId,quoteSymbol,className}: {
  chainId:string;venueId:string;poolId:string;quoteSymbol:string;hasTrades?:boolean;chartAvailable?:boolean;className?:string;
}) {
  const [interval,setInterval]=useState<(typeof DISCOVERY_CHART_INTERVALS)[number]>('5m');
  const {data,isLoading,isError,refetch}=useDiscoveryCandles(chainId,venueId,poolId,interval);
  const {candles,hasUsd}=useMemo(()=>chartCandles(data?.candles??[]),[data]);
  return <section className={cn('min-w-0 rounded-xl border bg-card p-3',className)}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">Price · {hasUsd?'USD':quoteSymbol}</h2>
      <div className="flex gap-1" aria-label="Chart resolution">{DISCOVERY_CHART_INTERVALS.map(b=><button key={b} type="button" aria-pressed={interval===b} onClick={()=>setInterval(b)} className={cn('rounded px-3 py-1.5 text-xs',interval===b?'bg-primary/10 text-primary':'text-muted-foreground hover:bg-white/5')}>{b}</button>)}</div>
    </div>
    {isLoading?<Skeleton className="h-[300px] w-full"/>:isError?<div role="alert" className="py-20 text-center text-sm">Chart could not load. <button onClick={()=>void refetch()} className="text-primary">Retry</button></div>:candles.length===0?<p className="py-24 text-center text-sm text-muted-foreground">No indexed candles for this interval.</p>:<div className="h-[300px] min-w-0 md:h-[400px]"><CandleChart key={`${chainId}:${venueId}:${poolId}:${interval}`} candles={candles} unit={hasUsd?'usd':'quote'} quoteSymbol={quoteSymbol} volumeSymbol={quoteSymbol} className="h-full"/></div>}
    <div className="mt-3 flex flex-wrap justify-between gap-2 text-[10px] text-muted-foreground"><span>Partial chart history · PairFi indexing and retained trades only. Volume in {quoteSymbol}.</span><a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Charts by TradingView Lightweight Charts™</a></div>
  </section>;
}
