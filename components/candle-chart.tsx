"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "@/lib/api/types";
import { formatOhlcvPrice, formatOhlcvVolume } from "@/lib/chart/ohlcv";
import { parsePlain, formatPlain } from "@/lib/decimal-plain";
import { cn } from "@/lib/utils";

type Unit = "usd" | "quote";

type HoverState = {
  time: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  trades: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

function chartNumber(value: string): number {
  const d = parsePlain(value);
  if (!d) return 0;
  const n = Number(formatPlain(d, { maxFrac: 18, grouping: false }));
  return Number.isFinite(n) ? n : 0;
}

function pick(c: Candle, unit: Unit, key: "o" | "h" | "l" | "c"): string {
  if (unit === "usd") {
    if (key === "o") return c.oUsd ?? c.cUsd;
    if (key === "h") return c.hUsd ?? c.cUsd;
    if (key === "l") return c.lUsd ?? c.cUsd;
    return c.cUsd;
  }
  return c[key];
}

type ChartRow = {
  time: UTCTimestamp;
  iso: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  trades: number;
  openN: number;
  highN: number;
  lowN: number;
  closeN: number;
  volumeN: number;
  up: boolean;
};

export function CandleChart({
  candles,
  unit,
  quoteSymbol,
  className,
}: {
  candles: Candle[];
  unit: Unit;
  quoteSymbol: string;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const fittedRef = useRef(false);
  const byTimeRef = useRef<Map<UTCTimestamp, ChartRow>>(new Map());
  const [hover, setHover] = useState<HoverState | null>(null);

  const rows = useMemo(
    () =>
      candles.map((c) => {
        const open = pick(c, unit, "o");
        const high = pick(c, unit, "h");
        const low = pick(c, unit, "l");
        const close = pick(c, unit, "c");
        const openN = chartNumber(open);
        const closeN = chartNumber(close);
        const up = closeN >= openN;
        return {
          time: Math.floor(new Date(c.t).getTime() / 1000) as UTCTimestamp,
          iso: c.t,
          open,
          high,
          low,
          close,
          volume: c.v,
          trades: c.n,
          openN,
          highN: chartNumber(high),
          lowN: chartNumber(low),
          closeN,
          volumeN: chartNumber(c.v),
          up,
        };
      }),
    [candles, unit],
  );

  const last = rows.at(-1);
  const summary = last
    ? `Candlestick chart. Last candle open ${formatOhlcvPrice(last.open, unit, quoteSymbol)}, high ${formatOhlcvPrice(last.high, unit, quoteSymbol)}, low ${formatOhlcvPrice(last.low, unit, quoteSymbol)}, close ${formatOhlcvPrice(last.close, unit, quoteSymbol)}, volume ${formatOhlcvVolume(last.volume)}, ${last.trades} trades.`
    : "Candlestick chart. No trades in this interval.";

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "rgba(255,255,255,0.55)",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.05)" },
        horzLines: { color: "rgba(255,255,255,0.05)" },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.06, bottom: 0.28 },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "rgba(255,255,255,0.28)", width: 1, style: 0, labelBackgroundColor: "rgba(20,20,24,0.95)" },
        horzLine: { color: "rgba(255,255,255,0.28)", width: 1, style: 0, labelBackgroundColor: "rgba(20,20,24,0.95)" },
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
      localization: {
        priceFormatter: (price: number) => formatOhlcvPrice(String(price), unit, quoteSymbol),
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#34d399",
      downColor: "#fb7185",
      borderUpColor: "#34d399",
      borderDownColor: "#fb7185",
      wickUpColor: "#34d399",
      wickDownColor: "#fb7185",
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: { type: "custom", minMove: 1e-12, formatter: (p: number) => formatOhlcvPrice(String(p), unit, quoteSymbol) },
    });
    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
      borderVisible: false,
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.point || param.time == null) {
        setHover(null);
        return;
      }
      const row = byTimeRef.current.get(param.time as UTCTimestamp);
      if (!row) {
        setHover(null);
        return;
      }
      setHover({
        time: row.iso,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: row.volume,
        trades: row.trades,
        x: param.point.x,
        y: param.point.y,
        width: el.clientWidth,
        height: el.clientHeight,
      });
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    fittedRef.current = false;

    return () => {
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
    };
  }, [unit, quoteSymbol]);

  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const chart = chartRef.current;
    byTimeRef.current = new Map(rows.map((r) => [r.time, r]));
    if (!candleSeries || !volumeSeries || !chart) return;
    candleSeries.setData(
      rows.map((r) => ({
        time: r.time,
        open: r.openN,
        high: r.highN,
        low: r.lowN,
        close: r.closeN,
      })),
    );
    volumeSeries.setData(
      rows.map((r) => ({
        time: r.time,
        value: r.volumeN,
        color: r.up ? "rgba(52, 211, 153, 0.4)" : "rgba(251, 113, 133, 0.4)",
      })),
    );
    if (!fittedRef.current && rows.length > 0) {
      chart.timeScale().fitContent();
      fittedRef.current = true;
    }
  }, [rows]);

  return (
    <div className={cn("relative h-full w-full", className)}>
      <div ref={hostRef} className="h-full w-full" role="img" aria-label={summary} />
      {hover ? (
        <div
          className="pointer-events-none absolute z-10 min-w-[168px] rounded border bg-popover px-2 py-1.5 text-xs shadow"
          style={{
            left: Math.min(Math.max(8, hover.x + 12), hover.width - 176),
            top: Math.min(Math.max(8, hover.y + 12), Math.max(8, hover.height - 140)),
          }}
        >
          <p className="text-muted-foreground">
            {new Date(hover.time).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </p>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular">
            <dt className="text-muted-foreground">Open</dt>
            <dd className="text-right font-medium">{formatOhlcvPrice(hover.open, unit, quoteSymbol)}</dd>
            <dt className="text-muted-foreground">High</dt>
            <dd className="text-right font-medium">{formatOhlcvPrice(hover.high, unit, quoteSymbol)}</dd>
            <dt className="text-muted-foreground">Low</dt>
            <dd className="text-right font-medium">{formatOhlcvPrice(hover.low, unit, quoteSymbol)}</dd>
            <dt className="text-muted-foreground">Close</dt>
            <dd className="text-right font-medium">{formatOhlcvPrice(hover.close, unit, quoteSymbol)}</dd>
            <dt className="text-muted-foreground">Volume</dt>
            <dd className="text-right font-medium">{formatOhlcvVolume(hover.volume)}</dd>
            <dt className="text-muted-foreground">Trades</dt>
            <dd className="text-right font-medium">{hover.trades}</dd>
          </dl>
        </div>
      ) : null}
    </div>
  );
}
