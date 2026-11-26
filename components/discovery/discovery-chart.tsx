"use client";

import { useMemo, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CandleChart } from "@/components/candle-chart";
import { useDiscoveryCandles } from "@/hooks/use-api";
import {
  TERMINAL_CHART_INTERVALS,
  UNAVAILABLE_DISCOVERY_CHART_INTERVALS,
  chartIntervalUnavailableReason,
  coerceTerminalChartInterval,
  extraStoredChartIntervals,
  mapDiscoveryCandlesToChart,
  type DiscoveryChartSelectableInterval,
  type TerminalChartInterval,
} from "@/lib/discovery/terminal-chart";
import { EmptyState, UnavailableState } from "@/components/terminal-ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function DiscoveryMarketChart({
  chainId,
  venueId,
  poolId,
  quoteSymbol,
  className,
  lockedInterval,
  toolbarEnd,
}: {
  chainId: string;
  venueId: string;
  poolId: string;
  quoteSymbol: string;
  hasTrades?: boolean;
  chartAvailable?: boolean;
  className?: string;
  /** When set, the chart stays on one terminal interval and ignores the page `tf` param. */
  lockedInterval?: TerminalChartInterval;
  /** Research actions that sit with the interval controls, such as Analyze with PairFi AI. */
  toolbarEnd?: ReactNode;
}) {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const extraStored = useMemo(() => extraStoredChartIntervals(), []);
  const chartInterval = lockedInterval ?? coerceTerminalChartInterval(sp.get("tf"));
  const { data, isLoading, isError, refetch } = useDiscoveryCandles(chainId, venueId, poolId, chartInterval);
  const { candles, hasUsd, hasVolume, emptyReason } = useMemo(
    () => mapDiscoveryCandlesToChart(data?.candles ?? []),
    [data],
  );
  const selectInterval = (next: DiscoveryChartSelectableInterval) => {
    const params = new URLSearchParams(sp.toString());
    params.set("tf", next);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const intervalButton = (
    bucket: string,
    opts: { active: boolean; disabled?: boolean; title?: string; onSelect?: () => void },
  ) => (
    <button
      key={bucket}
      type="button"
      aria-pressed={opts.active}
      aria-disabled={opts.disabled || undefined}
      disabled={opts.disabled}
      title={opts.title}
      onClick={() => {
        if (opts.disabled || lockedInterval) return;
        opts.onSelect?.();
      }}
      className={cn(
        "rounded-[var(--pf-radius)] px-3 py-1.5 pf-t-xs font-medium",
        opts.disabled
          ? "cursor-not-allowed text-pf-fg-3/50 line-through decoration-pf-fg-3/40"
          : opts.active
            ? "bg-pf-accent/15 text-pf-accent"
            : "text-pf-fg-3 hover:bg-pf-ink-2 hover:text-pf-fg-2",
      )}
    >
      {bucket}
    </button>
  );

  return (
    <section className={cn("pf-terminal min-w-0 border border-pf-line bg-pf-ink-1 p-3", className)} aria-label="Price chart">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="pf-t-sm m-0 font-semibold uppercase tracking-[0.08em] text-pf-fg-1">
          Price · {hasUsd ? "USD" : quoteSymbol}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Chart resolution">
          {TERMINAL_CHART_INTERVALS.map((bucket) => {
            if (lockedInterval && bucket !== lockedInterval) return null;
            return intervalButton(bucket, {
              active: chartInterval === bucket,
              onSelect: () => selectInterval(bucket),
            });
          })}
          {!lockedInterval
            ? extraStored.map((bucket) =>
                intervalButton(bucket, {
                  active: chartInterval === bucket,
                  onSelect: () => selectInterval(bucket),
                  title: "Stored by Discovery candle pipeline (extra timeframe)",
                }),
              )
            : null}
          {!lockedInterval
            ? UNAVAILABLE_DISCOVERY_CHART_INTERVALS.map((bucket) =>
                intervalButton(bucket, {
                  active: false,
                  disabled: true,
                  title: chartIntervalUnavailableReason(bucket),
                }),
              )
            : null}
        </div>
        {toolbarEnd}
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-[280px] w-full rounded-[var(--pf-radius)] bg-pf-ink-3 md:h-[380px]" />
      ) : isError ? (
        <UnavailableState
          title="Chart unavailable"
          compact
          retry={
            <button type="button" onClick={() => void refetch()} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline">
              Retry
            </button>
          }
        />
      ) : candles.length === 0 ? (
        <EmptyState title="No chart data" description={emptyReason ?? undefined} compact />
      ) : (
        <div className="min-w-0">
          <div className="h-[280px] min-w-0 md:h-[380px]">
            <CandleChart
              key={`${chainId}:${venueId}:${poolId}:${chartInterval}`}
              candles={candles}
              unit={hasUsd ? "usd" : "quote"}
              quoteSymbol={quoteSymbol}
              volumeSymbol={quoteSymbol}
              showVolume={hasVolume}
              className="h-full"
            />
          </div>
          <p className="pf-t-micro m-0 mt-2 text-pf-fg-3">
            {hasVolume
              ? "Indexed candles for this pool. Missing bars are omitted."
              : "Indexed candles for this pool. Quote volume is missing on at least one candle, so the volume pane is omitted."}
          </p>
        </div>
      )}
    </section>
  );
}
