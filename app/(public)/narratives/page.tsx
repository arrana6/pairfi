"use client";

import Link from "next/link";
import { useNarratives } from "@/hooks/use-api";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCount, formatPercent, formatUsd, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function NarrativesPage() {
  const { data, isLoading } = useNarratives();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Narratives</h1>
        <p className="text-sm text-muted-foreground">Markets grouped by theme. The narrative index is the liquidity-weighted average 24h return of its member markets.</p>
      </div>
      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {data?.narratives.map((n) => (
            <Link key={n.slug} href={`/narratives/${n.slug}`} className="flex flex-col gap-3 rounded-md border bg-card p-4 hover:border-primary/40">
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-lg font-semibold">{n.name}</h2>
                  <p className="text-xs text-muted-foreground">{n.marketCount} markets</p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Pair index 24h</p>
                  <p className={cn("tabular text-lg font-semibold", trendClass(n.index24h))}>{n.index24h === null ? "—" : formatPercent(n.index24h, 1)}</p>
                </div>
              </div>
              <p className="line-clamp-2 text-xs text-muted-foreground">{n.description}</p>
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">Vol {formatUsd(n.volume24hUsd)}</span>
                <span className="text-muted-foreground">Liq {formatUsd(n.liquidityUsd)}</span>
              </div>
              <ul className="space-y-1 text-xs">
                {n.topMarkets.slice(0, 3).map((m) => (
                  <li key={m.pairId} className="flex justify-between">
                    <span>{m.symbol}</span>
                    <span className={cn("tabular", trendClass(m.change24h))}>{formatPercent(m.change24h, 1)}</span>
                  </li>
                ))}
                {n.topMarkets.length === 0 && <li className="text-muted-foreground">No markets tagged yet · {formatCount(0)}</li>}
              </ul>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
