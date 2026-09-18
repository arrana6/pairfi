"use client";

import { useMemo, useState } from "react";
import { CandleChart } from "@/components/candle-chart";
import { useDiscoveryCandles } from "@/hooks/use-api";
import { DEFAULT_CHART_INTERVAL, CHART_INTERVALS } from "@/lib/chart/config";
import type { Candle } from "@/lib/api/types";
import { UNAVAILABLE } from "@/lib/discovery/passport";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

function toChartCandles(
  rows: NonNullable<ReturnType<typeof useDiscoveryCandles>["data"]>["candles"],
): Candle[] {
  return rows.map((c) => ({
    t: c.t,
    o: c.o,
    h: c.h,
    l: c.l,
    c: c.c,
    oUsd: c.oUsd ?? undefined,
    hUsd: c.hUsd ?? undefined,
    lUsd: c.lUsd ?? undefined,
    cUsd: c.cUsd ?? c.c,
    quoteUsd: c.cUsd ?? "0",
    v: String(c.v ?? c.volumeQuote ?? "0"),
    mcap: "0",
    liq: "0",
    n: c.n,
  }));
}

export function DiscoveryMarketChart({
  chainId,
  venueId,
  poolId,
  quoteSymbol,
  hasTrades,
  chartAvailable,
  className,
}: {
  chainId: string;
  venueId: string;
  poolId: string;
  quoteSymbol: string;
  hasTrades: boolean;
  chartAvailable: boolean;
  className?: string;
}) {
  const [interval, setInterval] = useState<(typeof CHART_INTERVALS)[number]>(DEFAULT_CHART_INTERVAL);
  const { data, isLoading } = useDiscoveryCandles(chainId, venueId, poolId, interval);
  const candles = useMemo(() => toChartCandles(data?.candles ?? []), [data]);
  const hasUsd = candles.some((c) => c.cUsd && c.cUsd !== c.c);
  const unit = hasUsd ? "usd" : "quote";

  return (
    <section data-passport-chart className={cn("rounded-md border bg-card p-3", className)}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Chart</h2>
        <div className="flex flex-wrap gap-1">
          {CHART_INTERVALS.map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setInterval(b)}
              className={cn(
                "rounded border px-1.5 py-0.5 text-[11px]",
                interval === b ? "border-primary/40 bg-white/5" : "border-transparent text-muted-foreground",
              )}
            >
              {b}
            </button>
          ))}
        </div>
      </div>
      {!hasTrades ? (
        <p className="px-2 py-10 text-center text-sm text-muted-foreground">{UNAVAILABLE.NO_TRADES}</p>
      ) : isLoading ? (
        <Skeleton className="h-[280px] w-full" />
      ) : candles.length === 0 || !chartAvailable ? (
        <p className="px-2 py-10 text-center text-sm text-muted-foreground">{UNAVAILABLE.NO_OHLCV}</p>
      ) : (
        <div className="h-[280px] md:h-[360px]">
          <CandleChart candles={candles} unit={unit} quoteSymbol={quoteSymbol} className="h-full" />
        </div>
      )}
    </section>
  );
}
