"use client";

import { Suspense } from "react";
import { useMarkets } from "@/hooks/use-api";
import { MarketFilters, useMarketFilters } from "@/components/market-filters";
import { MarketTable } from "@/components/market-table";
import { shortAddress } from "@/lib/format";

export default function MarketsPage() {
  return (
    <Suspense>
      <MarketsInner />
    </Suspense>
  );
}

function MarketsInner() {
  const { params } = useMarketFilters();
  const { data, isLoading, isError } = useMarkets(params);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Markets</h1>
          <p className="text-sm text-muted-foreground">
            {params.creator ? `Markets created by ${shortAddress(params.creator, 6)}` : "Every PairFi market, indexed from the PairRegistry. Data refreshes every 15 seconds."}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{data ? `${data.count} markets` : ""}</p>
      </div>
      <MarketFilters />
      {isError ? (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">Could not load markets. The indexer may be catching up.</div>
      ) : (
        <MarketTable markets={data?.markets} loading={isLoading} />
      )}
    </div>
  );
}
