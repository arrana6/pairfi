"use client";

import { QueryStatus } from "@/components/public-query-state";
import { Suspense } from "react";
import Link from "next/link";
import { useAssets, useMarkets } from "@/hooks/use-api";
import { MarketFilters, useMarketFilters } from "@/components/market-filters";
import { PairCard } from "@/components/pair-card";
import { boardById } from "@/lib/product/catalog";
import { DiscoveryNav } from "@/components/discovery-nav";
import { TokenAvatar } from "@/components/token-avatar";
import { StatusBadge, assetTypeLabel } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function PairsPage() {
  return (
    <Suspense>
      <PairsInner />
    </Suspense>
  );
}

function PairsInner() {
  const { params, set } = useMarketFilters();
  const board = boardById(params.board);
  const query = useMarkets({
    sort: params.sort === "trending" && board.sort ? board.sort : params.sort,
    quote: params.quote,
    type: params.type,
    status: params.status ?? board.status,
    narrative: params.narrative,
    creator: params.creator,
    q: params.q,
  });
  const { data, view } = query;
  const assetQuery = useAssets("ACTIVE");
  const assets = assetQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Pair discovery</p>
        <h1 className="text-2xl font-semibold tracking-tight">Pairs</h1>
        <p className="text-sm text-muted-foreground">Every market is a TOKEN / QUOTE relationship. Pick a quote asset to see everything trading against it.</p>
        <nav aria-label="Related pages" className="mt-2 text-sm text-muted-foreground">
          <Link href="/markets" className="underline-offset-2 hover:underline">DEXOMO markets</Link>
          <span className="px-1.5" aria-hidden="true">·</span>
          <Link href="/analytics" className="underline-offset-2 hover:underline">Analytics</Link>
          <span className="px-1.5" aria-hidden="true">·</span>
          <Link href="/portfolio" className="underline-offset-2 hover:underline">Portfolio</Link>
        </nav>
      </div>

      <DiscoveryNav />
      {query.data && assetQuery.view.state !== "SUCCESS_DATA" ? <p role="status">Partial page: quote options have separate coverage and availability.</p> : null}

      <div className="flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          aria-pressed={!params.quote}
          onClick={() => set("quote", undefined)}
          className={cn("shrink-0 rounded-md border px-3 py-2 text-sm", !params.quote ? "border-primary bg-primary/10" : "hover:bg-muted")}
        >
          All quotes
        </button>
        {assets?.assets.map((a) => (
          <button
            key={a.address}
            type="button"
            aria-pressed={params.quote === a.address}
            onClick={() => set("quote", a.address)}
            className={cn("flex shrink-0 items-center gap-2 rounded-md border px-3 py-2 text-sm", params.quote === a.address ? "border-primary bg-primary/10" : "hover:bg-muted")}
          >
            <TokenAvatar symbol={a.symbol} size={20} />
            <span className="font-medium">{a.symbol}</span>
            <span className="text-[11px] text-muted-foreground">{a.marketCount}</span>
          </button>
        ))}
      </div>

      {params.quote && assets && (
        <QuoteHeader asset={assets.assets.find((a) => a.address === params.quote)} />
      )}

      <MarketFilters />

      <QueryStatus view={query.view} label="Pairs" retry={query.retry} empty="No markets match these filters." />
      <QueryStatus view={assetQuery.view} label="Quote options" retry={assetQuery.retry} />
      {view.state === "LOADING" ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : data?.markets.length ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.markets.map((m) => (
            <PairCard key={m.pairId} market={m} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function QuoteHeader({ asset }: { asset?: { address: string; symbol: string; name: string; type: string; marketCount: number; volumeTotalUsd: string; liquidityTotalUsd: string; verificationLevel: string; oracleStatus: string } }) {
  if (!asset) return null;
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-md border bg-card p-4">
      <TokenAvatar symbol={asset.symbol} size={40} />
      <div className="flex-1">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">Markets using {asset.symbol}</h2>
          <StatusBadge status={asset.verificationLevel} />
          <StatusBadge status={asset.oracleStatus} label={`Oracle ${asset.oracleStatus.toLowerCase()}`} />
        </div>
        <p className="text-xs text-muted-foreground">
          {asset.name} · {assetTypeLabel(asset.type)}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-6 text-right text-xs">
        <div>
          <p className="text-muted-foreground">Markets</p>
          <p className="tabular text-base font-semibold">{asset.marketCount}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Total volume</p>
          <p className="tabular text-base font-semibold">{formatUsd(asset.volumeTotalUsd)}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Total liquidity</p>
          <p className="tabular text-base font-semibold">{formatUsd(asset.liquidityTotalUsd)}</p>
        </div>
      </div>
      <Link href={`/assets/${asset.address}`} className="text-xs text-primary hover:underline">
        Asset details
      </Link>
    </div>
  );
}
