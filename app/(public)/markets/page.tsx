"use client";

import { Suspense } from "react";
import Link from "next/link";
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
            {params.creator ? `Markets created by ${shortAddress(params.creator, 6)}` : "Markets from PairFi discovery. Live mode reads Robinhood Chain DEX data; demo mode reads the local indexer."}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <p className="text-xs text-muted-foreground">{data ? `${data.count} markets` : ""}</p>
          <Link href="/categories" className="text-xs text-primary hover:underline">
            Categories
          </Link>
          <Link href="/compare" className="text-xs text-primary hover:underline">
            Compare
          </Link>
        </div>
      </div>
      <MarketFilters />
      {isError ? (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">Could not load markets. Live providers or the indexer may be unavailable.</div>
      ) : (
        <MarketTable markets={data?.markets} loading={isLoading} />
      )}
    </div>
  );
}
