"use client";

import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Maximize2, Minimize2, RotateCcw } from "lucide-react";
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
import type { OhlcValues } from "@/lib/chart/ohlc-header";
import { formatCompactPrice } from "@/lib/terminal/compact-price";
import { formatDuration, formatPct } from "@/lib/terminal/token-metrics";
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

const INTERVAL_MS: Record<string, number> = { "5m": 300_000, "1h": 3_600_000, "6h": 21_600_000, "1d": 86_400_000 };
const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent";

function utcShort(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? `${new Date(t).toISOString().slice(5, 16).replace("T", " ")} UTC` : "—";
}

export function DiscoveryMarketChart({
  chainId,
  venueId,
  poolId,
  quoteSymbol,
  className,
  lockedInterval,
  toolbarEnd,
  usdLabel = "USD",
  nowMs,
  emptyDetail,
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
  /** Research actions that sit with the interval controls, such as Analyze with DEXOMO AI. */
  toolbarEnd?: ReactNode;
  /** "USD" for a USD-stable quote, "USD est." when the conversion is an indexed estimate. */
  usdLabel?: string;
  /** Page clock for the last-bar age. Omit to hide the age. */
  nowMs?: number;
  /** Known facts shown inside the empty state (pool age, initialization price, …). */
  emptyDetail?: ReactNode;
}) {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const sectionRef = useRef<HTMLElement>(null);
  const extraStored = useMemo(() => extraStoredChartIntervals(), []);
  const chartInterval = lockedInterval ?? coerceTerminalChartInterval(sp.get("tf"));
  const { data, isLoading, isError, refetch } = useDiscoveryCandles(chainId, venueId, poolId, chartInterval);
  const mapped = useMemo(() => mapDiscoveryCandlesToChart(data?.candles ?? []), [data]);
  const { candles, hasUsd, hasVolume, emptyReason } = mapped;
  const unit: "usd" | "quote" = hasUsd && sp.get("px") !== "quote" ? "usd" : "quote";
  const [logScale, setLogScale] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [hovered, setHovered] = useState<OhlcValues | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);

  useEffect(() => {
    const onChange = () => {
      const active = document.fullscreenElement === sectionRef.current;
      setNativeFullscreen(active);
      if (!active) setExpanded(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!expanded || nativeFullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, nativeFullscreen]);

  const toggleFullscreen = () => {
    const el = sectionRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (typeof el.requestFullscreen === "function") {
      el.requestFullscreen().catch(() => setNativeFullscreen(false));
    }
  };

  const numericChain = Number(chainId);
  const chartFailed = isError && !data;
  const chartStale = Boolean(isError && data);
  const empty = !isLoading && !chartFailed && candles.length === 0
    ? chartEmptyCopy({
        chainId: Number.isInteger(numericChain) ? numericChain : 0,
        venueId,
        rawCount: data?.candles?.length ?? 0,
        emptyReason,
        completeness: data?.completeness ?? null,
        freshness: data?.freshness ?? null,
      })
    : null;
  const coverageNote = !isLoading && !chartFailed && candles.length > 0 ? indexedCoverageNote(data) : null;
  const setParam = (key: string, value: string | null) => {
    const params = new URLSearchParams(sp.toString());
    if (value == null) params.delete(key);
    else params.set(key, value);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const selectInterval = (next: DiscoveryChartSelectableInterval) => setParam("tf", next);

  const last = candles.at(-1);
  const latest: OhlcValues | null = last
    ? unit === "usd"
      ? { o: last.oUsd ?? last.cUsd, h: last.hUsd ?? last.cUsd, l: last.lUsd ?? last.cUsd, c: last.cUsd }
      : { o: last.o, h: last.h, l: last.l, c: last.c }
    : null;
  const legend = hovered ?? latest;
  const legendChange = legend && Number(legend.o) > 0 ? formatPct(String((Number(legend.c) / Number(legend.o) - 1) * 100)) : null;
  const legendUp = legend ? Number(legend.c) >= Number(legend.o) : true;
  const fmt = (v: string) => formatCompactPrice(v, unit, unit === "quote" ? quoteSymbol : undefined);
  const lastBarEnd = last ? Date.parse(last.t) + (INTERVAL_MS[chartInterval] ?? 0) : null;
  const lastBarAge = last && nowMs != null && lastBarEnd != null ? formatDuration(Math.max(0, (nowMs - lastBarEnd) / 1000)) : null;
  const fullscreen = expanded || nativeFullscreen;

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
      className={`${cn(
        "h-7 shrink-0 rounded-[var(--pf-radius)] px-2.5 pf-t-xs font-medium",
        opts.disabled
          ? "cursor-not-allowed text-pf-fg-3/50 line-through decoration-pf-fg-3/40"
          : opts.active
            ? "bg-pf-accent/15 text-pf-accent"
            : "text-pf-fg-3 hover:bg-pf-ink-2 hover:text-pf-fg-2",
      )} ${FOCUS_RING}`}
    >
      {bucket}
    </button>
  );

  const toolButton = `inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-[var(--pf-radius)] px-2 pf-t-xs font-medium text-pf-fg-3 hover:bg-pf-ink-2 hover:text-pf-fg-1 ${FOCUS_RING}`;

  return (
    <section
      ref={sectionRef}
      className={cn(
        "pf-terminal flex h-full min-h-0 min-w-0 flex-col border border-pf-line bg-pf-ink-1",
        fullscreen && "fixed inset-0 z-[70] h-[100dvh] border-0",
        className,
      )}
      aria-label="Price chart"
      data-chart-fullscreen={fullscreen ? "true" : "false"}
      data-chart-unit={unit}
    >
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto border-b border-pf-line px-2 py-1.5 [scrollbar-width:none]">
        <div className="flex shrink-0 gap-0.5" role="group" aria-label="Chart resolution">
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
        <span className="mx-1 h-4 w-px shrink-0 bg-pf-line" aria-hidden />
        <div className="flex shrink-0 gap-0.5" role="group" aria-label="Price unit">
          {hasUsd ? (
            <button
              type="button"
              aria-pressed={unit === "usd"}
              onClick={() => setParam("px", null)}
              className={`${cn(toolButton, unit === "usd" && "bg-pf-accent/15 text-pf-accent")} ${FOCUS_RING}`}
              title={usdLabel === "USD" ? "USD via a 1:1 stable quote" : "USD converted with an indexed WETH/USDG pool price. An estimate, not an oracle."}
            >
              {usdLabel}
            </button>
          ) : null}
          <button
            type="button"
            aria-pressed={unit === "quote"}
            onClick={() => setParam("px", hasUsd ? "quote" : null)}
            className={`${cn(toolButton, unit === "quote" && "bg-pf-accent/15 text-pf-accent")} ${FOCUS_RING}`}
            title={`Native price in ${quoteSymbol}, as indexed from swaps`}
          >
            {quoteSymbol}
          </button>
        </div>
        <span className="mx-1 h-4 w-px shrink-0 bg-pf-line" aria-hidden />
        <button type="button" aria-pressed={logScale} onClick={() => setLogScale((v) => !v)} className={`${cn(toolButton, logScale && "bg-pf-accent/15 text-pf-accent")} ${FOCUS_RING}`} title="Logarithmic price scale">
          Log
        </button>
        <button type="button" onClick={() => setResetSignal((n) => n + 1)} className={toolButton} aria-label="Reset chart view" title="Fit all indexed candles">
          <RotateCcw className="size-3.5" aria-hidden />
        </button>
        <button type="button" onClick={toggleFullscreen} className={toolButton} aria-label={fullscreen ? "Exit fullscreen chart" : "Fullscreen chart"} aria-pressed={fullscreen}>
          {fullscreen ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
        </button>
        {toolbarEnd ? <div className="ml-auto flex shrink-0 items-center gap-2">{toolbarEnd}</div> : null}
      </div>

      {legend ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 pt-2 font-mono pf-t-xs tabular-nums text-pf-fg-3" data-chart-legend={hovered ? "hover" : "latest"}>
          <span className="font-sans font-medium text-pf-fg-2">{hovered ? "Hover" : "Last bar"} · {chartInterval}</span>
          <span>O <span className="text-pf-fg-1">{fmt(legend.o)}</span></span>
          <span>H <span className="text-pf-fg-1">{fmt(legend.h)}</span></span>
          <span>L <span className="text-pf-fg-1">{fmt(legend.l)}</span></span>
          <span>C <span className="text-pf-fg-1">{fmt(legend.c)}</span></span>
          {legendChange ? <span className={legendUp ? "text-pf-up" : "text-pf-down"}>{legendChange}</span> : null}
          {last ? (
            <span className="ml-auto inline-flex items-center gap-1.5 font-sans text-pf-fg-3" data-chart-indexed="true">
              <span className="inline-block size-1.5 rounded-full bg-pf-warn" aria-hidden />
              Indexed, not live · last bar {utcShort(last.t)}
              {lastBarAge ? ` · ${lastBarAge} ago` : ""}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="flex min-h-[260px] min-w-0 flex-1 flex-col px-2 pb-2 pt-1">
        {chartStale && !isLoading ? (
          <p role="alert" className="pf-t-xs m-0 mb-2 flex min-w-0 flex-wrap items-center gap-2 px-1 text-pf-fg-2">
            <span>Could not refresh indexed candles. Showing the last indexed read. No prices were substituted.</span>
            <button type="button" onClick={() => void refetch()} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
              Retry
            </button>
          </p>
        ) : null}
        {isLoading ? (
          <div role="status" aria-busy="true" className="flex min-h-[240px] min-w-0 flex-1 flex-col gap-2">
            <p className="pf-t-sm m-0 px-1 text-pf-fg-3">
              Loading indexed candles. No prices are shown until the request returns.
            </p>
            <Skeleton className="h-full min-h-[200px] w-full flex-1 rounded-[var(--pf-radius)] bg-pf-ink-3" />
          </div>
        ) : chartFailed ? (
          <UnavailableState
            title="Chart request failed"
            description="Indexed candles could not be loaded. DEXOMO did not substitute a price series."
            compact
            retry={
              <button type="button" onClick={() => void refetch()} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
                Retry
              </button>
            }
          />
        ) : empty ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6">
            <EmptyState title={empty.title} description={empty.description} compact />
            {emptyDetail ? <div className="w-full max-w-md">{emptyDetail}</div> : null}
          </div>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="min-h-[240px] min-w-0 flex-1">
              <ChartRenderBoundary key={`${chainId}:${venueId}:${poolId}:${chartInterval}:${candles.length}`}>
                <CandleChart
                  key={`${chainId}:${venueId}:${poolId}:${chartInterval}:${unit}`}
                  candles={candles}
                  unit={unit}
                  quoteSymbol={quoteSymbol}
                  volumeSymbol={quoteSymbol}
                  showVolume={hasVolume}
                  compactPrices
                  logScale={logScale}
                  resetSignal={resetSignal}
                  priceLineTitle="Last indexed"
                  onHoverOhlc={setHovered}
                  className="h-full"
                />
              </ChartRenderBoundary>
            </div>
            <p className="pf-t-micro m-0 mt-1 px-1 text-pf-fg-3">
              {hasVolume
                ? `Indexed candles for this pool. Missing bars are omitted. Volume in ${quoteSymbol}.`
                : "Indexed candles for this pool. Quote volume is missing on at least one candle, so the volume pane is omitted."}
              {unit === "usd" && usdLabel !== "USD" ? " USD prices are converted estimates." : ""}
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

class ChartRenderBoundary extends Component<{ children: ReactNode }, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  retry = () => {
    this.setState((current) => ({ failed: false, attempt: current.attempt + 1 }));
  };

  render() {
    if (this.state.failed) {
      return (
        <UnavailableState
          title="Chart rendering failed"
          description="Indexed candles were loaded. The chart could not draw them, and no prices were substituted."
          compact
          retry={
            <button type="button" onClick={this.retry} className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
              Retry
            </button>
          }
        />
      );
    }
    return (
      <div key={this.state.attempt} className="h-full min-h-[240px] min-w-0">
        {this.props.children}
      </div>
    );
  }
}
