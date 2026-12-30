"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceLine } from "recharts";
import { useRelative } from "@/hooks/use-api";
import { RelativePerformanceBlock } from "@/components/relative-performance";
import { relativeFromPerformance, RELATIVE_FORMULA } from "@/lib/product/relative";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const PERIODS = [
  { key: "1h", label: "1H" },
  { key: "4h", label: "4H" },
  { key: "24h", label: "24H" },
  { key: "7d", label: "7D" },
  { key: "30d", label: "30D" },
  { key: "launch", label: "Since launch" },
];

export function RelativePerformanceChart({ pairId, baseSymbol, quoteSymbol, className }: { pairId: string; baseSymbol: string; quoteSymbol: string; className?: string }) {
  const [period, setPeriod] = useState("24h");
  const { data, isLoading } = useRelative(pairId, period);
  const perf = data?.performance;
  const points = data?.series.points ?? [];

  return (
    <div className={cn("rounded-md border bg-card", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <div>
          <h3 className="text-sm font-semibold">Relative performance</h3>
          <p className="text-[11px] text-muted-foreground">
            Both series normalized to 100 at the start of the period. {RELATIVE_FORMULA}
          </p>
        </div>
        <div className="flex gap-0.5 text-xs">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" onClick={() => setPeriod(p.key)} className={cn("rounded px-2 py-1", period === p.key ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 p-3 md:grid-cols-[1fr_220px]">
        <div className="h-[240px]">
          {isLoading ? (
            <Skeleton className="h-full w-full" />
          ) : points.length < 2 ? (
            <div className="flex h-full items-center justify-center text-center text-sm text-muted-foreground">Not enough history in this window yet.</div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points.map((p) => ({ ...p, t: new Date(p.t).getTime() }))} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="t" tickFormatter={(v) => new Date(v).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })} stroke="rgba(255,255,255,0.3)" fontSize={10} minTickGap={40} />
                <YAxis orientation="right" domain={["auto", "auto"]} stroke="rgba(255,255,255,0.3)" fontSize={10} width={44} />
                <ReferenceLine y={100} stroke="rgba(255,255,255,0.15)" strokeDasharray="3 3" />
                <Tooltip
                  contentStyle={{ background: "oklch(0.17 0.007 260)", border: "1px solid rgba(255,255,255,0.1)", fontSize: 12 }}
                  labelFormatter={(v) => new Date(Number(v)).toLocaleString()}
                  formatter={(v, name) => [Number(Array.isArray(v) ? v[0] : v ?? 0).toFixed(2), String(name) === "token" ? baseSymbol : quoteSymbol]}
                />
                <Line type="monotone" dataKey="token" stroke="oklch(0.92 0.005 260)" dot={false} strokeWidth={1.8} isAnimationActive={false} />
                <Line type="monotone" dataKey="quote" stroke="oklch(0.8 0.14 80)" dot={false} strokeWidth={1.8} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
        <RelativePerformanceBlock
          tokenSymbol={baseSymbol}
          quoteSymbol={quoteSymbol}
          legs={relativeFromPerformance(perf ?? { tokenReturn: null, quoteReturn: null, relativeReturn: null })}
          periodLabel={PERIODS.find((p) => p.key === period)?.label ?? period}
          compact
          stack
          className="border-0 bg-transparent p-0"
        />
      </div>
      {perf?.insufficientData && <p className="px-3 pb-3 text-[11px] text-muted-foreground">Insufficient data for this period — values will appear once enough snapshots exist.</p>}
    </div>
  );
}
