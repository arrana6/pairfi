"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import { MarketTable } from "@/components/market-table";
import { DiscoveryNav, NarrativeNav } from "@/components/discovery-nav";
import { Skeleton } from "@/components/ui/skeleton";
import { assetTypeLabel } from "@/components/status-badge";
import { REGISTRY_CATEGORIES, THEME_NARRATIVES } from "@/lib/product/catalog";
import { formatCount, formatUsd } from "@/lib/format";
import type { Market } from "@/lib/api/types";

type Category = {
  type: string;
  marketCount: number;
  assetCount: number;
  volume24hUsd: number;
  liquidityUsd: number;
  topMarkets: Market[];
};

export default function CategoriesPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["categories"],
    queryFn: () => api<{ categories: Category[] }>("/api/categories"),
    refetchInterval: 30_000,
  });

  const byType = new Map((data?.categories ?? []).map((c) => [c.type, c]));

  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Discovery</p>
        <h1 className="text-2xl font-semibold tracking-tight">Categories</h1>
        <p className="text-sm text-muted-foreground">
          Registry categories are quote-asset types from the Asset Registry. Memes, AI, Politics and Sports are narrative
          themes — frontend metadata, not Solidity enums.
        </p>
      </div>

      <div>
        <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">Registry types</p>
        <DiscoveryNav items={REGISTRY_CATEGORIES} />
      </div>
      <div>
        <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">Narrative themes</p>
        <NarrativeNav />
      </div>

      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {REGISTRY_CATEGORIES.map((cat) => {
          const live = cat.registryType ? byType.get(cat.registryType) : undefined;
          return (
            <Link key={cat.id} href={cat.href} className="rounded-md border bg-card p-4 hover:border-primary/40">
              <p className="kicker">Registry</p>
              <h2 className="mt-1 text-lg font-semibold">{cat.label}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{cat.blurb}</p>
              <p className="mt-3 text-xs text-muted-foreground">
                {isLoading ? "…" : `${formatCount(live?.marketCount ?? 0)} markets · ${formatCount(live?.assetCount ?? 0)} quotes`}
              </p>
            </Link>
          );
        })}
      </section>

      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {THEME_NARRATIVES.map((theme) => (
          <Link key={theme.id} href={theme.href} className="rounded-md border bg-card p-4 hover:border-primary/40">
            <p className="kicker">Theme</p>
            <h2 className="mt-1 text-lg font-semibold">{theme.label}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{theme.blurb}</p>
          </Link>
        ))}
      </section>

      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : isError ? (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">Could not load categories.</div>
      ) : !data?.categories.length ? (
        <div className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">No categorized markets yet.</div>
      ) : (
        data.categories.map((c) => (
          <section key={c.type} className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">{assetTypeLabel(c.type)}</h2>
                <p className="text-xs text-muted-foreground">
                  {formatCount(c.marketCount)} markets · {formatCount(c.assetCount)} quote assets · vol {formatUsd(c.volume24hUsd)} · liq {formatUsd(c.liquidityUsd)}
                </p>
              </div>
              <Link href={`/markets?type=${c.type}`} className="text-xs text-primary hover:underline">
                View in markets
              </Link>
            </div>
            <MarketTable markets={c.topMarkets} emptyMessage="No markets in this category." />
          </section>
        ))
      )}
    </div>
  );
}
