"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
  type BarPrice,
} from "lightweight-charts";
import type { Candle } from "@/lib/api/types";
import { chartPriceMinMove, formatAxisTickPrices, formatChartAxisPrice } from "@/lib/chart/axis";
import { PRICE_SCALE_MARGINS, VOLUME_PANE_FRACTION, VOLUME_SCALE_MARGINS } from "@/lib/chart/config";
import type { OhlcValues } from "@/lib/chart/ohlc-header";
import { formatOhlcvPrice, formatOhlcvVolume } from "@/lib/chart/ohlcv";
import { parsePlain, formatPlain } from "@/lib/decimal-plain";
import { compactAxisLabel, formatCompactAxisTicks, formatCompactPrice } from "@/lib/terminal/compact-price";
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
  // Number() keeps the magnitude of sub-1e-18 prices; an 18-digit plain string would round them to 0.
  const direct = Number(value.trim());
  if (Number.isFinite(direct)) return direct;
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

const UP_LINE = "rgba(52, 211, 153, 0.72)";
const DOWN_LINE = "rgba(251, 113, 133, 0.72)";

export function CandleChart({
  candles,
  unit,
  quoteSymbol,
  volumeSymbol,
  showVolume = true,
  currentPrice,
  onHoverOhlc,
  compactPrices = false,
  logScale = false,
  priceLineTitle = "",
  resetSignal = 0,
  className,
}: {
  candles: Candle[];
  unit: Unit;
  quoteSymbol: string;
  volumeSymbol?: string;
  /** When false, the histogram is omitted. Missing volume must not be plotted as zero. */
  showVolume?: boolean;
  currentPrice?: string | null;
  onHoverOhlc?: (ohlc: OhlcValues | null) => void;
  /** Prices below 0.0001 use subscript zeros (0.0₁₂7422) on the axis and in the tooltip. */
  compactPrices?: boolean;
  logScale?: boolean;
  /** Axis label beside the last-price line. */
  priceLineTitle?: string;
  /** Increment to refit the visible range. */
  resetSignal?: number;
  className?: string;
}) {
  const compactRef = useRef(compactPrices);
  const compactSigRef = useRef(4);
  useEffect(() => {
    compactRef.current = compactPrices;
  }, [compactPrices]);
  const fmtPrice = (value: string, priceUnit: Unit, symbol: string) =>
    compactPrices ? formatCompactPrice(value, priceUnit, priceUnit === "quote" ? symbol : undefined) : formatOhlcvPrice(value, priceUnit, symbol);
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const priceLineRef = useRef<IPriceLine | null>(null);
  const fittedRef = useRef(false);
  const priorRowsRef = useRef<ChartRow[]>([]);
  const byTimeRef = useRef<Map<UTCTimestamp, ChartRow>>(new Map());
  const axisDigitsRef = useRef(8);
  const onHoverRef = useRef(onHoverOhlc);
  const [hover, setHover] = useState<HoverState | null>(null);

  useEffect(() => {
    onHoverRef.current = onHoverOhlc;
  }, [onHoverOhlc]);

  const rows = useMemo(() => {
    const byTime = new Map<number, ChartRow>();
    for (const c of candles) {
      const time = Math.floor(new Date(c.t).getTime() / 1000);
      if (!Number.isFinite(time)) continue;
      const open = pick(c, unit, "o");
      const high = pick(c, unit, "h");
      const low = pick(c, unit, "l");
      const close = pick(c, unit, "c");
      const openN = chartNumber(open);
      const closeN = chartNumber(close);
      byTime.set(time, {
        time: time as UTCTimestamp,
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
        up: closeN >= openN,
      });
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
  }, [candles, unit]);

  const last = rows.at(-1);
  const summary = last
    ? `Candlestick chart. Last candle open ${formatOhlcvPrice(last.open, unit, quoteSymbol)}, high ${formatOhlcvPrice(last.high, unit, quoteSymbol)}, low ${formatOhlcvPrice(last.low, unit, quoteSymbol)}, close ${formatOhlcvPrice(last.close, unit, quoteSymbol)}${showVolume ? `, volume ${volumeSymbol ? formatOhlcvPrice(last.volume, "quote", volumeSymbol) : formatOhlcvVolume(last.volume)}` : ""}, ${last.trades} trades.`
    : "Candlestick chart. No trades in this interval.";

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const axisLabel = (price: number) =>
      compactRef.current && Math.abs(price) < 0.0001
        ? compactAxisLabel(price, unit, compactSigRef.current + 1)
        : formatChartAxisPrice(price, unit, axisDigitsRef.current);

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "rgba(255,255,255,0.55)",
        fontSize: 11,
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.05)" },
        horzLines: { color: "rgba(255,255,255,0.05)" },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { ...PRICE_SCALE_MARGINS },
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
        priceFormatter: (price: number) => axisLabel(price),
        tickmarksPriceFormatter: (prices: BarPrice[]) => {
          const compact = compactRef.current ? formatCompactAxisTicks(prices, unit) : null;
          let labels: string[];
          if (compact) {
            compactSigRef.current = compact.significant;
            labels = compact.labels;
          } else {
            const formatted = formatAxisTickPrices(prices, unit);
            axisDigitsRef.current = formatted.digits;
            labels = formatted.labels;
          }
          // Ticks in the padding below zero are not prices.
          return compactRef.current ? labels.map((label, i) => (prices[i]! < 0 ? "" : label)) : labels;
        },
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
      lastValueVisible: false,
      priceFormat: { type: "custom", minMove: 1e-12, formatter: (p: number) => axisLabel(p) },
      // Scale padding must not draw negative prices below a crash candle.
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => {
        const info = original();
        if (info?.priceRange && info.priceRange.minValue < 0) info.priceRange.minValue = 0;
        return info;
      },
    });
    const volumeSeries = showVolume ? chart.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false,
    }) : null;
    if (volumeSeries) {
      chart.priceScale("volume").applyOptions({
        scaleMargins: { ...VOLUME_SCALE_MARGINS },
        borderVisible: false,
      });
    }

    chart.subscribeCrosshairMove((param) => {
      if (!param.point || param.time == null) {
        setHover(null);
        onHoverRef.current?.(null);
        return;
      }
      const row = byTimeRef.current.get(param.time as UTCTimestamp);
      if (!row) {
        setHover(null);
        onHoverRef.current?.(null);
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
      onHoverRef.current?.({ o: row.open, h: row.high, l: row.low, c: row.close });
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    priceLineRef.current = null;
    fittedRef.current = false;
    priorRowsRef.current = [];

    return () => {
      onHoverRef.current?.(null);
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      priceLineRef.current = null;
    };
  }, [unit, quoteSymbol, showVolume]);

  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const chart = chartRef.current;
    byTimeRef.current = new Map(rows.map((r) => [r.time, r]));
    if (!candleSeries || !chart) return;
    candleSeries.applyOptions({
      priceFormat: {
        type: "custom",
        minMove: chartPriceMinMove(rows.flatMap((row) => [row.openN, row.highN, row.lowN, row.closeN])),
        formatter: (price: number) =>
          compactRef.current && Math.abs(price) < 0.0001
            ? compactAxisLabel(price, unit, compactSigRef.current + 1)
            : formatChartAxisPrice(price, unit, axisDigitsRef.current),
      },
    });
    const previous = priorRowsRef.current;
    const candleData = (r: ChartRow) => ({time:r.time,open:r.openN,high:r.highN,low:r.lowN,close:r.closeN});
    const volumeData = (r: ChartRow) => ({time:r.time,value:r.volumeN,color:r.up ? "rgba(52, 211, 153, 0.4)" : "rgba(251, 113, 133, 0.4)"});
    const incremental = previous.length > 0 && rows.length >= previous.length && previous.slice(0,-1).every((r,i)=>JSON.stringify(r)===JSON.stringify(rows[i])) && rows[previous.length-1]?.time===previous.at(-1)?.time;
    if (incremental) {
      for (const row of rows.slice(previous.length-1)) {
        candleSeries.update(candleData(row));
        volumeSeries?.update(volumeData(row));
      }
    } else {
      candleSeries.setData(rows.map(candleData));
      volumeSeries?.setData(rows.map(volumeData));
    }
    priorRowsRef.current = rows;
    if (!fittedRef.current && rows.length > 0) {
      chart.timeScale().fitContent();
      fittedRef.current = true;
    }
  }, [rows, unit]);

  useEffect(() => {
    const el = hostRef.current;
    const chart = chartRef.current;
    if (!el || !chart || rows.length === 0) return;
    let seen = el.clientWidth > 0 && el.clientHeight > 0;
    const observer = new ResizeObserver(() => {
      const visible = el.clientWidth > 0 && el.clientHeight > 0;
      if (visible && !seen) {
        seen = true;
        chart.timeScale().fitContent();
      }
      if (!visible) seen = false;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [rows.length]);

  useEffect(() => {
    chartRef.current?.priceScale("right").applyOptions({ mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal });
  }, [logScale, unit, quoteSymbol, showVolume]);

  useEffect(() => {
    if (resetSignal > 0) chartRef.current?.timeScale().fitContent();
  }, [resetSignal]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    const lastRow = rows.at(-1);
    const priceText = currentPrice && currentPrice.length > 0 ? currentPrice : lastRow?.close;
    const price = priceText ? chartNumber(priceText) : 0;
    if (!price) {
      if (priceLineRef.current) {
        series.removePriceLine(priceLineRef.current);
        priceLineRef.current = null;
      }
      return;
    }
    const up = lastRow ? lastRow.closeN >= lastRow.openN : true;
    const color = up ? UP_LINE : DOWN_LINE;
    const opts = {
      price,
      color,
      lineWidth: 1 as const,
      lineStyle: LineStyle.Dashed,
      lineVisible: true,
      axisLabelVisible: true,
      title: priceLineTitle,
      axisLabelColor: color,
      axisLabelTextColor: "#0c0c0f",
    };
    if (!priceLineRef.current) {
      priceLineRef.current = series.createPriceLine(opts);
    } else {
      priceLineRef.current.applyOptions(opts);
    }
  }, [currentPrice, rows, priceLineTitle]);

  return (
    <div
      className={cn("relative h-full w-full", className)}
      data-volume-pane-fraction={VOLUME_PANE_FRACTION}
      data-current-price-line={currentPrice || last?.close ? "true" : "false"}
    >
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
            <dd className="text-right font-medium">{fmtPrice(hover.open, unit, quoteSymbol)}</dd>
            <dt className="text-muted-foreground">High</dt>
            <dd className="text-right font-medium">{fmtPrice(hover.high, unit, quoteSymbol)}</dd>
            <dt className="text-muted-foreground">Low</dt>
            <dd className="text-right font-medium">{fmtPrice(hover.low, unit, quoteSymbol)}</dd>
            <dt className="text-muted-foreground">Close</dt>
            <dd className="text-right font-medium">{fmtPrice(hover.close, unit, quoteSymbol)}</dd>
            {showVolume ? (
              <>
                <dt className="text-muted-foreground">Volume</dt>
                <dd className="text-right font-medium">{volumeSymbol ? formatOhlcvPrice(hover.volume, "quote", volumeSymbol) : formatOhlcvVolume(hover.volume)}</dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">Trades</dt>
            <dd className="text-right font-medium">{hover.trades}</dd>
          </dl>
        </div>
      ) : null}
    </div>
  );
}
