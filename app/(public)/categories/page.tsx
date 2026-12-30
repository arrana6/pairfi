"use client";
import { MetricScopes } from "@/components/metric-scope";
import type { MetricCoverage } from "@/lib/analytics/coverage";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import { MarketTable } from "@/components/market-table";
import { DiscoveryNav } from "@/components/discovery-nav";
import { Skeleton } from "@/components/ui/skeleton";
import { assetTypeLabel } from "@/components/status-badge";
import { DISCOVERY_CATEGORIES } from "@/lib/product/catalog";
import { formatCount, formatUsd } from "@/lib/format";
import type { Market } from "@/lib/api/types";

type Category = {
  type: string;
  marketCount: number;
  assetCount: number;
  metrics?: Record<string, MetricCoverage>;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  topMarkets: Market[];
};

export default function CategoriesPage() {
  const { data, isLoading, isError, refetch } = useQuery({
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
          Browse DEXOMO by category. Labels below are public product names — internal registry/theme taxonomy is not shown here.
        </p>
      </div>

      <DiscoveryNav items={DISCOVERY_CATEGORIES} />

      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {DISCOVERY_CATEGORIES.map((cat) => {
          const live = cat.registryType ? byType.get(cat.registryType) : undefined;
          return (
            <Link key={cat.id} href={cat.href} className="rounded-md border bg-card p-4 hover:border-primary/40">
              <h2 className="text-lg font-semibold">{cat.label}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{cat.blurb}</p>
              {live && (
                <p className="mt-3 text-xs text-muted-foreground">
                  {isLoading ? "…" : `${formatCount(live.marketCount)} markets · ${formatCount(live.assetCount)} quotes`}
                </p>
              )}
            </Link>
          );
        })}
      </section>

      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : isError ? (
        <div role="alert" className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          Could not load categories. No figures were filled in.{" "}
          <button type="button" className="rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={() => void refetch()}>Retry</button>
        </div>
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
            <MetricScopes metrics={c.metrics} />
            <MarketTable markets={c.topMarkets} emptyMessage="No markets in this category." />
          </section>
        ))
      )}
    </div>
  );
}
