"use client";

import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useChart } from "@/hooks/use-api";
import { formatUsd } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const BUCKETS = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"] as const;
const TYPES = [
  { key: "price", label: "Price" },
  { key: "mcap", label: "Market cap" },
  { key: "volume", label: "Volume" },
] as const;

type ChartType = (typeof TYPES)[number]["key"];

export function PriceChart({ pairId, quoteSymbol, className }: { pairId: string; quoteSymbol: string; className?: string }) {
  const [bucket, setBucket] = useState<(typeof BUCKETS)[number]>("1h");
  const [type, setType] = useState<ChartType>("price");
  const [denom, setDenom] = useState<"usd" | "quote">("usd");
  const { data, isLoading } = useChart(pairId, bucket);

  const points = useMemo(
    () =>
      (data?.candles ?? []).map((c) => ({
        t: new Date(c.t).getTime(),
        price: denom === "usd" ? Number(c.cUsd) : Number(c.c),
        mcap: Number(c.mcap),
        volume: Number(c.v),
      })),
    [data, denom],
  );

  const last = points.at(-1);
  const first = points[0];
  const up = last && first ? last.price >= first.price : true;
  const color = up ? "oklch(0.78 0.17 160)" : "oklch(0.72 0.19 22)";

  const fmtValue = (v: number) => (type === "price" && denom === "quote" ? `${v.toPrecision(4)} ${quoteSymbol}` : formatUsd(v));

  return (
    <div className={cn("flex flex-col rounded-md border bg-card", className)}>
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
        <div className="flex gap-0.5">
          {TYPES.map((t) => (
            <button key={t.key} type="button" onClick={() => setType(t.key)} className={cn("rounded px-2 py-1", type === t.key ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {t.label}
            </button>
          ))}
        </div>
        {type === "price" && (
          <div className="flex gap-0.5 border-l pl-2">
            {(["usd", "quote"] as const).map((d) => (
              <button key={d} type="button" onClick={() => setDenom(d)} className={cn("rounded px-2 py-1 uppercase", denom === d ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground")}>
                {d === "usd" ? "USD" : quoteSymbol}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex gap-0.5">
          {BUCKETS.map((b) => (
            <button key={b} type="button" onClick={() => setBucket(b)} className={cn("rounded px-1.5 py-1 uppercase", bucket === b ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {b}
            </button>
          ))}
        </div>
      </div>
      <div className="h-[320px] p-2">
        {isLoading ? (
          <Skeleton className="h-full w-full" />
        ) : points.length < 2 || (type === "mcap" && !points.some((p) => p.mcap > 0)) ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-sm text-muted-foreground">
            <p>{type === "mcap" ? "Market-cap history is not available." : `Not enough ${bucket} data yet.`}</p>
            <p className="text-xs">Not available for this interval — PairFi does not invent candles.</p>
          </div>
        ) : type === "volume" ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
              <XAxis dataKey="t" tickFormatter={(v) => tickLabel(v, bucket)} stroke="rgba(255,255,255,0.3)" fontSize={10} minTickGap={40} />
              <YAxis orientation="right" tickFormatter={(v) => formatUsd(v)} stroke="rgba(255,255,255,0.3)" fontSize={10} width={70} />
              <Tooltip content={<ChartTooltip fmt={formatUsd} label="Volume" />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
              <Bar dataKey="volume" fill="oklch(0.68 0.10 232)" radius={[2, 2, 0, 0]} />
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
              <YAxis orientation="right" domain={["auto", "auto"]} tickFormatter={(v) => (type === "price" && denom === "quote" ? Number(v).toPrecision(3) : formatUsd(v))} stroke="rgba(255,255,255,0.3)" fontSize={10} width={70} />
              <Tooltip content={<ChartTooltip fmt={fmtValue} label={type === "price" ? "Price" : "Market cap"} />} cursor={{ stroke: "rgba(255,255,255,0.2)" }} />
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

export function ChartTooltip({ active, payload, fmt, label }: { active?: boolean; payload?: { value: number; payload: { t: number } }[]; fmt: (v: number) => string; label: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0];
  return (
    <div className="rounded border bg-popover px-2 py-1.5 text-xs shadow">
      <p className="text-muted-foreground">{new Date(p.payload.t).toLocaleString()}</p>
      <p className="tabular font-medium">
        {label}: {fmt(p.value)}
      </p>
    </div>
  );
}
