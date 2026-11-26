"use client";

import { Component, useMemo, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CandleChart } from "@/components/candle-chart";
import { useDiscoveryCandles, type DiscoveryCandleResponse } from "@/hooks/use-api";
import { candleEmptyReason, type CandleEmptyCode } from "@/lib/discovery/candle-reason";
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

const EMPTY_TITLE: Record<CandleEmptyCode, string> = {
  unsupported_chain: "Chart history is not indexed for this chain",
  unsupported_venue: "This venue has no indexed candles",
  indexer_unavailable: "Indexer freshness is unavailable",
  indexer_stale: "Indexer coverage is stale",
  indexer_unknown: "Indexer checkpoint was not found",
  history_gap: "Indexed history is incomplete",
  no_indexed_candles: "No chart data",
};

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
  const mapped = useMemo(() => mapDiscoveryCandlesToChart(data?.candles ?? []), [data]);
  const { candles, hasUsd, hasVolume, emptyReason } = mapped;
  const numericChain = Number(chainId);
  const empty = !isLoading && !isError && candles.length === 0
    ? chartEmptyCopy({
        chainId: Number.isInteger(numericChain) ? numericChain : 0,
        venueId,
        rawCount: data?.candles?.length ?? 0,
        emptyReason,
        completeness: data?.completeness ?? null,
        freshness: data?.freshness ?? null,
      })
    : null;
  const coverageNote = !isLoading && !isError && candles.length > 0 ? indexedCoverageNote(data) : null;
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
    <section className={cn("pf-terminal flex h-full min-h-0 min-w-0 flex-col border border-pf-line bg-pf-ink-1 p-3", className)} aria-label="Price chart">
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

      <div className="flex min-h-[220px] min-w-0 flex-1 flex-col lg:min-h-[320px]">
      {isLoading ? (
        <Skeleton className="h-full min-h-[220px] w-full flex-1 rounded-[var(--pf-radius)] bg-pf-ink-3" />
      ) : isError ? (
        <UnavailableState
          title="Chart request failed"
          description="Indexed candles could not be loaded. PairFi did not substitute a price series."
          compact
          retry={
            <button type="button" onClick={() => void refetch()} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline">
              Retry
            </button>
          }
        />
      ) : empty ? (
        <EmptyState title={empty.title} description={empty.description} compact />
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-[220px] min-w-0 flex-1 lg:min-h-[320px]">
            <ChartRenderBoundary key={`${chainId}:${venueId}:${poolId}:${chartInterval}:${candles.length}`}>
              <CandleChart
                key={`${chainId}:${venueId}:${poolId}:${chartInterval}`}
                candles={candles}
                unit={hasUsd ? "usd" : "quote"}
                quoteSymbol={quoteSymbol}
                volumeSymbol={quoteSymbol}
                showVolume={hasVolume}
                className="h-full"
              />
            </ChartRenderBoundary>
          </div>
          <p className="pf-t-micro m-0 mt-2 text-pf-fg-3">
            {hasVolume
              ? "Indexed candles for this pool. Missing bars are omitted."
              : "Indexed candles for this pool. Quote volume is missing on at least one candle, so the volume pane is omitted."}
            {coverageNote ? ` ${coverageNote}` : ""}
          </p>
        </div>
      )}
      </div>
    </section>
  );
}

function chartEmptyCopy(input: {
  chainId: number;
  venueId: string;
  rawCount: number;
  emptyReason: string | null;
  completeness: DiscoveryCandleResponse["completeness"];
  freshness: DiscoveryCandleResponse["freshness"];
}): { title: string; description: string } {
  if (input.rawCount > 0) {
    return {
      title: "Indexed candles could not be plotted",
      description: input.emptyReason ?? "Candle rows were returned, but none had a usable open, high, low, and close. No bars were invented.",
    };
  }
  const reason = candleEmptyReason({
    chainId: input.chainId,
    venueId: input.venueId,
    candleCount: 0,
    completeness: input.completeness ?? null,
    freshness: input.freshness ?? null,
  });
  return {
    title: reason ? EMPTY_TITLE[reason.code] : "No indexed candles",
    description: reason?.message ?? input.emptyReason ?? "No indexed candles in the retained window.",
  };
}

function indexedCoverageNote(data: DiscoveryCandleResponse | undefined): string | null {
  if (data?.freshness === "stale") return "Indexer checkpoint is stale. These bars are indexed candles only.";
  if (data?.freshness === "unavailable") return "Indexer freshness is unavailable. These bars are indexed candles only.";
  if (data?.completeness === "incomplete") return "Indexer coverage for this interval is incomplete.";
  if (data?.completeness === "expired") return "Indexed coverage for this interval is expired.";
  return null;
}

class ChartRenderBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <UnavailableState
          title="Chart rendering failed"
          description="Indexed candles were loaded. The chart could not draw them, and no prices were substituted."
          compact
        />
      );
    }
    return this.props.children;
  }
}
