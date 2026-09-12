"use client";

import Link from "next/link";
import { useNarratives } from "@/hooks/use-api";
import { NarrativeNav } from "@/components/discovery-nav";
import { Skeleton } from "@/components/ui/skeleton";
import { THEME_NARRATIVES } from "@/lib/product/catalog";
import { formatCount, formatPercent, formatUsd, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Narrative } from "@/lib/api/types";

export default function NarrativesPage() {
  const { data, isLoading } = useNarratives();
  const cards = mergeThemes(data?.narratives ?? []);

  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Themes</p>
        <h1 className="text-2xl font-semibold tracking-tight">Narratives</h1>
        <p className="text-sm text-muted-foreground">
          Explore markets around a theme. Narratives are product metadata — they are not blockchain assets and they are not
          quote tokens. The pair index is the liquidity-weighted average 24h return of member markets when the catalog has them.
        </p>
      </div>
      <NarrativeNav />
      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 9 }).map((_, i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((n) => (
            <Link key={n.slug} href={`/narratives/${n.slug}`} className="flex flex-col gap-3 rounded-md border bg-card p-4 hover:border-primary/40">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="kicker">Narrative</p>
                  <h2 className="text-lg font-semibold">{n.name}</h2>
                  <p className="text-xs text-muted-foreground">{n.marketCount} markets · theme, not an on-chain asset</p>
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
                    <span>
                      {m.base.symbol} <span className="text-muted-foreground">/</span> {m.quote.symbol}
                    </span>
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

function mergeThemes(fromApi: Narrative[]): Narrative[] {
  const bySlug = new Map(fromApi.map((n) => [n.slug, n]));
  const merged: Narrative[] = THEME_NARRATIVES.map((theme) => {
    const existing = theme.narrativeSlug ? bySlug.get(theme.narrativeSlug) : undefined;
    if (existing) return existing;
    return {
      slug: theme.narrativeSlug ?? theme.id,
      name: theme.label,
      description: theme.blurb,
      marketCount: 0,
      volume24hUsd: 0,
      liquidityUsd: 0,
      index24h: null,
      topMarkets: [],
    };
  });
  for (const n of fromApi) {
    if (!merged.some((m) => m.slug === n.slug)) merged.push(n);
  }
  return merged;
}
