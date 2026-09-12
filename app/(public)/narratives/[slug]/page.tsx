"use client";

import { use } from "react";
import Link from "next/link";
import { useMarkets, useNarratives } from "@/hooks/use-api";
import { PairCard } from "@/components/pair-card";
import { NarrativeNav } from "@/components/discovery-nav";
import { RelativeFormulaPreview } from "@/components/relative-performance";
import { Skeleton } from "@/components/ui/skeleton";
import { THEME_NARRATIVES } from "@/lib/product/catalog";
import { formatPercent, formatUsd, trendClass } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function NarrativePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data: narratives } = useNarratives();
  const { data, isLoading } = useMarkets({ narrative: slug, sort: "volume" });
  const theme = THEME_NARRATIVES.find((t) => t.narrativeSlug === slug || t.id === slug);
  const n = narratives?.narratives.find((x) => x.slug === slug);
  const title = n?.name ?? theme?.label ?? slug;
  const description = n?.description ?? theme?.blurb ?? "A discovery theme. Not a blockchain asset.";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="kicker">Narrative · not an on-chain asset</p>
          <h1 className="text-2xl font-semibold tracking-tight">{title} markets</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        <div className="rounded-md border bg-card px-4 py-2 text-right">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{title} pair index · 24h</p>
          <p className={cn("tabular text-2xl font-semibold", trendClass(n?.index24h))}>{n?.index24h == null ? "—" : formatPercent(n.index24h, 2)}</p>
          <p className="text-[11px] text-muted-foreground">
            {n?.marketCount ?? 0} markets · {formatUsd(n?.volume24hUsd ?? 0)} volume
          </p>
        </div>
      </div>
      <NarrativeNav />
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
        <div className="space-y-4">
          <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
            No markets are tagged with this narrative yet. PairFi does not invent theme members.
            <div className="mt-3">
              <Link href="/markets" className="text-primary hover:underline">
                Browse all pairs
              </Link>
            </div>
          </div>
          <RelativeFormulaPreview />
        </div>
      )}
    </div>
  );
}
