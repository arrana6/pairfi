"use client";

import { use } from "react";
import { useMarkets, useNarratives } from "@/hooks/use-api";
import { PairCard } from "@/components/pair-card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPercent, formatUsd, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function NarrativePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data: narratives } = useNarratives();
  const { data, isLoading } = useMarkets({ narrative: slug, sort: "volume" });
  const n = narratives?.narratives.find((x) => x.slug === slug);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{n?.name ?? slug} markets</h1>
          <p className="text-sm text-muted-foreground">{n?.description}</p>
        </div>
        {n && (
          <div className="rounded-md border bg-card px-4 py-2 text-right">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{n.name} pair index · 24h</p>
            <p className={cn("tabular text-2xl font-semibold", trendClass(n.index24h))}>{n.index24h === null ? "—" : formatPercent(n.index24h, 2)}</p>
            <p className="text-[11px] text-muted-foreground">
              {n.marketCount} markets · {formatUsd(n.volume24hUsd)} volume
            </p>
          </div>
        )}
      </div>
      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : data?.markets.length ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.markets.map((m) => (
            <PairCard key={m.pairId} market={m} />
          ))}
        </div>
      ) : (
        <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">No markets are tagged with this narrative yet.</div>
      )}
    </div>
  );
}
