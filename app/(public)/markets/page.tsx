"use client";

import { Suspense } from "react";
import Link from "next/link";
import { LayoutGrid, Table2 } from "lucide-react";
import { useMarkets } from "@/hooks/use-api";
import { MarketFilters, useMarketFilters } from "@/components/market-filters";
import { MarketTable } from "@/components/market-table";
import { PairCard } from "@/components/pair-card";
import { MarketBoardTabs, filterBoardMarkets } from "@/components/market-board";
import { DiscoveryNav } from "@/components/discovery-nav";
import { boardById } from "@/lib/product/catalog";
import { shortAddress } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export default function MarketsPage() {
  return (
    <Suspense>
      <MarketsInner />
    </Suspense>
  );
}

function viewHref(params: ReturnType<typeof useMarketFilters>["params"], view: "table" | "cards") {
  const next = new URLSearchParams();
  if (params.board && params.board !== "all") next.set("board", params.board);
  if (params.sort) next.set("sort", params.sort);
  if (params.quote) next.set("quote", params.quote);
  if (params.type) next.set("type", params.type);
  if (params.status) next.set("status", params.status);
  if (params.narrative) next.set("narrative", params.narrative);
  if (params.creator) next.set("creator", params.creator);
  if (params.q) next.set("q", params.q);
  if (view === "cards") next.set("view", "cards");
  const qs = next.toString();
  return qs ? `/markets?${qs}` : "/markets";
}

function MarketsInner() {
  const { params } = useMarketFilters();
  const { data, isLoading, isError } = useMarkets({
    sort: params.sort,
    quote: params.quote,
    type: params.type,
    status: params.status,
    narrative: params.narrative,
    creator: params.creator,
    q: params.q,
  });
  const board = boardById(params.board);
  const markets = filterBoardMarkets(data?.markets, params.board);
  const view = params.view;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker">Markets</p>
          <h1 className="text-2xl font-semibold tracking-tight">Discover pairs</h1>
          <p className="text-sm text-muted-foreground">
            {params.creator
              ? `Markets created by ${shortAddress(params.creator, 6)}`
              : board.description}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <p className="text-xs text-muted-foreground">{data ? `${markets.length} markets` : ""}</p>
          <Link href="/categories" className="text-xs text-primary hover:underline">
            Categories
          </Link>
          <Link href="/compare" className="text-xs text-primary hover:underline">
            Compare
          </Link>
        </div>
      </div>

      <DiscoveryNav />
      <MarketBoardTabs value={params.board} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MarketFilters />
        <div className="flex rounded-md border">
          <Link
            href={viewHref(params, "table")}
            scroll={false}
            aria-label="Table view"
            className={cn("inline-flex size-7 items-center justify-center rounded-md", view === "table" && "bg-white/5")}
          >
            <Table2 className="size-3.5" />
          </Link>
          <Link
            href={viewHref(params, "cards")}
            scroll={false}
            aria-label="Card view"
            className={cn("inline-flex size-7 items-center justify-center rounded-md", view === "cards" && "bg-white/5")}
          >
            <LayoutGrid className="size-3.5" />
          </Link>
        </div>
      </div>

      {params.board === "launched" && !isLoading && data && markets.length === 0 && (data.markets?.length ?? 0) > 0 && (
        <p className="text-xs text-muted-foreground">No pairs created in the last seven days. Showing an empty recently-launched board rather than substituting older markets.</p>
      )}

      {isError ? (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">Could not load markets. Live providers or the indexer may be unavailable.</div>
      ) : view === "cards" ? (
        isLoading ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-44" />
            ))}
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {markets.map((m) => (
              <PairCard key={m.pairId} market={m} />
            ))}
            {markets.length === 0 && <p className="col-span-full rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">No markets match these filters.</p>}
          </div>
        )
      ) : (
        <MarketTable markets={isLoading ? undefined : markets} loading={isLoading} />
      )}
    </div>
  );
}
