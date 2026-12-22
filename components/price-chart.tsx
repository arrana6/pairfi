"use client";

import { emptyChartMessage } from "@/lib/chart/public-state";
import { QueryStatus } from "@/components/public-query-state";
import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CandleChart } from "@/components/candle-chart";
import { useChart } from "@/hooks/use-api";
import { formatAxisTickPrices, formatChartAxisPrice } from "@/lib/chart/axis";
import { PUBLIC_CHART_INTERVALS, DEFAULT_CHART_INTERVAL, DEFAULT_PRICE_CHART_STYLE } from "@/lib/chart/config";
import { PUBLIC_COPY } from "@/lib/home/public-copy";
import { ohlcHeaderView, type OhlcValues } from "@/lib/chart/ohlc-header";
import { formatQuotePrice, formatUsd } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const TYPES = [
  { key: "price", label: "Price" },
  { key: "mcap", label: "FDV" },
  { key: "volume", label: "Volume" },
] as const;

const STYLES = [
  { key: "line", label: "Line" },
  { key: "candles", label: "Candles" },
] as const;

type ChartType = (typeof TYPES)[number]["key"];
type ChartStyle = (typeof STYLES)[number]["key"];
type ChartPoint = {
  t: number;
  price: number;
  priceUsd: string;
  priceQuote: string;
  mcap: number;
  mcapRaw: string;
  volume: number;
  volumeRaw: string;
};

export function PriceChart({
  pairId,
  quoteSymbol,
  pairLabel,
  currentPriceUsd,
  currentPriceQuote,
  className,
}: {
  pairId: string;
  quoteSymbol: string;
  pairLabel?: string;
  currentPriceUsd?: string | null;
  currentPriceQuote?: string | null;
  className?: string;
}) {
  const [bucket, setBucket] = useState(DEFAULT_CHART_INTERVAL);
  const [type, setType] = useState<ChartType>("price");
  const [style, setStyle] = useState<ChartStyle>(DEFAULT_PRICE_CHART_STYLE);
  const [denom, setDenom] = useState<"usd" | "quote">("usd");
  const [hoverOhlc, setHoverOhlc] = useState<OhlcValues | null>(null);
  const query = useChart(pairId, bucket);
  const { data, view } = query;

  const showCandles = type === "price" && style === "candles";
  const tradeCandles = useMemo(() => data?.tradeCandles ?? [], [data]);

  const points = useMemo(
    () =>
      (data?.candles ?? []).map((c) => ({
        t: new Date(c.t).getTime(),
        price: denom === "usd" ? Number(c.cUsd ?? NaN) : Number(c.c ?? NaN),
        priceUsd: c.cUsd,
        priceQuote: c.c,
        mcap: Number(c.mcap ?? NaN),
        mcapRaw: c.mcap,
        volume: Number(c.v ?? NaN),
        volumeRaw: c.v,
      })).filter(p => Number.isFinite(type === "price" ? p.price : type === "mcap" ? p.mcap : p.volume)),
    [data, denom, type],
  );

  const last = points.at(-1);
  const first = points[0];
  const up = last && first ? last.price >= first.price : true;
  const color = up ? "oklch(0.78 0.17 160)" : "oklch(0.72 0.19 22)";
  const changePct =
    first && last && Number.isFinite(first.price) && first.price !== 0 ? ((last.price - first.price) / first.price) * 100 : null;

  const latestOhlc = useMemo<OhlcValues | null>(() => {
    const c = tradeCandles.at(-1);
    if (!c) return null;
    if (denom === "usd") return { o: c.oUsd ?? c.cUsd, h: c.hUsd ?? c.cUsd, l: c.lUsd ?? c.cUsd, c: c.cUsd };
    return { o: c.o, h: c.h, l: c.l, c: c.c };
  }, [tradeCandles, denom]);

  const ohlc = latestOhlc
    ? ohlcHeaderView({
        pairLabel: pairLabel && pairLabel.length > 0 ? pairLabel : quoteSymbol,
        interval: bucket,
        unit: denom,
        quoteSymbol,
        latest: latestOhlc,
        hovered: hoverOhlc,
      })
    : null;

  const currentPrice = denom === "usd" ? currentPriceUsd : currentPriceQuote;
  const lineAxisDigits = useMemo(() => {
    if (type !== "price") return 2;
    return formatAxisTickPrices(
      points.map((p) => p.price),
      denom,
    ).digits;
  }, [points, type, denom]);
  const fmtAxis = (v: number) => (type === "price" ? formatChartAxisPrice(v, denom, lineAxisDigits) : formatUsd(v));
  const fmtTip = (row: ChartPoint) => {
    if (type === "volume") return formatUsd(row.volumeRaw ?? row.volume);
    if (type === "mcap") return formatUsd(row.mcapRaw ?? row.mcap);
    if (denom === "quote") return formatQuotePrice(row.priceQuote, quoteSymbol);
    return formatUsd(row.priceUsd, false);
  };

  const lineEmpty = points.length < 2;
  const candleEmpty = tradeCandles.length === 0;
  const empty = showCandles ? candleEmpty : lineEmpty;

  return (
    <div
      className={cn("flex min-w-0 flex-col rounded-md border bg-card", className)}
      data-chart-interval={bucket}
      data-chart-style={type === "price" ? style : type}
      data-chart-type={type}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2 text-xs">
        <div className="flex gap-0.5" role="group" aria-label="Chart metric">
          {TYPES.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={type === t.key}
              onClick={() => setType(t.key)}
              className={cn("rounded px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", type === t.key ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {t.label}
            </button>
          ))}
        </div>
        {type === "price" && (
          <div className="flex gap-0.5 border-l pl-2" role="group" aria-label="Chart style">
            {STYLES.map((s) => (
              <button
                key={s.key}
                type="button"
                aria-label={`${s.label} chart`}
                aria-pressed={style === s.key}
                onClick={() => setStyle(s.key)}
                className={cn("rounded px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", style === s.key ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
        {type === "price" && (
          <div className="flex gap-0.5 border-l pl-2" role="group" aria-label="Price unit">
            {(["usd", "quote"] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={denom === d}
                onClick={() => {
                  setDenom(d);
                  setHoverOhlc(null);
                }}
                className={cn("rounded px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", denom === d ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {d === "usd" ? "USD" : quoteSymbol}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex flex-wrap gap-0.5" role="group" aria-label="Chart interval">
          {PUBLIC_CHART_INTERVALS.map((b) => (
            <button
              key={b}
              type="button"
              aria-label={`Interval ${b}`}
              aria-pressed={bucket === b}
              onClick={() => {
                setBucket(b);
                setHoverOhlc(null);
              }}
              className={cn("rounded px-1.5 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", bucket === b ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {b}
            </button>
          ))}
        </div>
      </div>
      {showCandles && ohlc ? (
        <div
          data-ohlc-header
          data-ohlc-source={ohlc.source}
          className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 border-b px-3 py-1.5 text-[11px] leading-4"
        >
          <span className="shrink-0 text-muted-foreground">{ohlc.title}</span>
          <span className="tabular">O {ohlc.open}</span>
          <span className="tabular">H {ohlc.high}</span>
          <span className="tabular">L {ohlc.low}</span>
          <span className="tabular">C {ohlc.close}</span>
          <span className={cn("tabular", ohlc.up ? "text-emerald-400" : "text-rose-400")}>{ohlc.changeLabel}</span>
        </div>
      ) : null}
      {data?.history === "partial" && (
        <p role="status" className="border-b px-3 py-1 text-[11px] text-muted-foreground">{PUBLIC_COPY.partialHistory}</p>
      )}
      <QueryStatus view={view} label="Chart data" retry={query.retry} />
      <div className="h-[360px] p-2 sm:h-[400px] lg:h-[520px]">
        {view.state === "LOADING" ? (
          <Skeleton className="h-full w-full" />
        ) : !data ? null : empty ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-sm text-muted-foreground">
            <p>{emptyChartMessage({ metric: type, observations: Math.max(data.candles.length, data.tradeCandles.length), points: points.length, tradeCandles: tradeCandles.length, candles: showCandles, stale: view.state === "STALE" })}</p>
            <p className="text-xs">DEXOMO does not invent candles.</p>
          </div>
        ) : showCandles ? (
          <CandleChart
            candles={tradeCandles}
            unit={denom}
            quoteSymbol={quoteSymbol}
            currentPrice={currentPrice}
            onHoverOhlc={setHoverOhlc}
          />
        ) : type === "volume" ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
              <XAxis dataKey="t" tickFormatter={(v) => tickLabel(v, bucket)} stroke="rgba(255,255,255,0.3)" fontSize={10} minTickGap={40} />
              <YAxis orientation="right" tickFormatter={fmtAxis} stroke="rgba(255,255,255,0.3)" fontSize={10} width={88} />
              <Tooltip content={<ChartTooltip fmtTip={fmtTip} label="Volume" changePct={null} />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
              <Bar dataKey="volume" fill="oklch(0.85 0.008 260)" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={`g-${pairId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
              <XAxis dataKey="t" tickFormatter={(v) => tickLabel(v, bucket)} stroke="rgba(255,255,255,0.3)" fontSize={10} minTickGap={40} />
              <YAxis orientation="right" domain={["auto", "auto"]} tickFormatter={fmtAxis} stroke="rgba(255,255,255,0.3)" fontSize={10} width={88} />
              <Tooltip content={<ChartTooltip fmtTip={fmtTip} label={type === "price" ? "Price" : "FDV"} changePct={type === "price" ? changePct : null} />} cursor={{ stroke: "rgba(255,255,255,0.2)" }} />
              <Area type="monotone" dataKey={type === "price" ? "price" : "mcap"} stroke={color} strokeWidth={1.5} fill={`url(#g-${pairId})`} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

function tickLabel(v: number, bucket: string) {
  const d = new Date(v);
  if (bucket === "1d" || bucket === "1w") return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

export function ChartTooltip({
  active,
  payload,
  fmtTip,
  label,
  changePct,
}: {
  active?: boolean;
  payload?: { value: number; payload: ChartPoint }[];
  fmtTip: (row: ChartPoint) => string;
  label: string;
  changePct: number | null;
}) {
  if (!active || !payload?.length) return null;
  const p = payload[0];
  const when = new Date(p.payload.t);
  return (
    <div className="rounded border bg-popover px-2 py-1.5 text-xs shadow">
      <p className="text-muted-foreground">
        {when.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
      </p>
      <p className="tabular font-medium">
        {label}: {fmtTip(p.payload)}
      </p>
      {changePct !== null && Number.isFinite(changePct) ? (
        <p className="tabular text-muted-foreground">
          {changePct >= 0 ? "+" : ""}
          {changePct.toFixed(2)}% in view
        </p>
      ) : null}
    </div>
  );
}
