"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { usePairGraph } from "@/hooks/use-api";
import { DiscoveryAssetNav } from "@/components/discovery/discovery-asset-nav";
import { PairGraphCanvas } from "@/components/discovery/pair-graph-canvas";
import { PairGraphList } from "@/components/discovery/pair-graph-list";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ClientTime } from "@/components/client-time";
import {
  PAIR_GRAPH_EMPTY_MESSAGE,
  buildPairGraphView,
  formatFeeTier,
  parseGraphFilters,
  parseListOffset,
  parseVisibleLimit,
  pairGraphHref,
  type VenueFilter,
} from "@/lib/discovery/graph-model";
import { chainLabel } from "@/lib/discovery/passport";
import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

function chip(active: boolean) {
  return `rounded-md border px-2.5 py-1.5 text-xs ${active ? "bg-white/5 border-primary/40" : "bg-card hover:border-primary/40"}`;
}

export function PairGraphExplorer({
  address,
  routeBase,
  backHref,
}: {
  address: string;
  routeBase: "discovery" | "assets";
  backHref: string;
}) {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = parseGraphFilters(sp);
  const visibleLimit = parseVisibleLimit(sp.get("nodes"));
  const listOffset = parseListOffset(sp.get("offset"));
  const selectedMarketKey = sp.get("market");
  const [hovered, setHovered] = useState<string | null>(null);

  const { data, isLoading, isError } = usePairGraph(address);

  const view = useMemo(
    () =>
      buildPairGraphView({
        response: data ?? null,
        filters,
        visibleLimit,
        listOffset,
        routeBase,
      }),
    [data, filters, visibleLimit, listOffset, routeBase],
  );

  const href = (next: Record<string, string | undefined>) => {
    const params = new URLSearchParams(sp.toString());
    for (const [key, value] of Object.entries(next)) {
      if (!value) params.delete(key);
      else params.set(key, value);
    }
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  const selected = view.visibleEdges.find((e) => e.marketKey === (hovered || selectedMarketKey)) ?? view.listEdges.find((e) => e.marketKey === (hovered || selectedMarketKey));

  if (isLoading) return <Skeleton className="h-96" />;
  if (isError || view.notFound) {
    return (
      <div className="space-y-4">
        <Link href={backHref} className="text-xs text-primary hover:underline">
          ← Asset
        </Link>
        <p className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
          Asset not found in the discovery index. Pair Graph only shows real discovered markets.
        </p>
      </div>
    );
  }

  const center = view.center!;
  const venueChips: Array<{ id: VenueFilter; label: string }> = [
    { id: "all", label: "All venues" },
    { id: "pairfi-native", label: "PAIRFI" },
    { id: "uniswap-v4", label: "UNISWAP V4" },
    { id: "other", label: "Other DEX" },
  ];

  return (
    <div className="space-y-5" data-pair-graph-page>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <Link href={backHref} className="text-xs text-primary hover:underline">
            ← {center.symbol}
          </Link>
          <p className="kicker">Pair Graph</p>
          <h1 className="text-2xl font-semibold tracking-tight">{center.symbol} market relationships</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            The center node is this asset. Each edge is one discovered market, with venue and pool identity kept separate.
            External venues are labeled and are not PairFi launches. Discovery is Robinhood Chain Mainnet · 4663.
          </p>
        </div>
        {routeBase === "discovery" && <DiscoveryAssetNav address={address} active="graph" />}
      </div>

      <div className="flex flex-wrap items-center gap-2" aria-label="Pair graph filters">
        {venueChips.map((chipDef) => (
          <Link
            key={chipDef.id}
            href={href({ venue: chipDef.id === "all" ? undefined : chipDef.id, offset: undefined })}
            className={chip(filters.venue === chipDef.id)}
          >
            {chipDef.label}
            <span className="ml-1.5 text-[10px] text-muted-foreground">{view.venueCounts[chipDef.id]}</span>
          </Link>
        ))}
        <Link href={href({ active: filters.activeOnly ? undefined : "1", offset: undefined })} className={chip(filters.activeOnly)}>
          Active markets only
        </Link>
        <Link href={href({ minLiq: filters.minLiquidityUsd === 1000 ? undefined : "1000", offset: undefined })} className={chip(filters.minLiquidityUsd === 1000)}>
          Min $1k liquidity
        </Link>
      </div>

      {view.empty ? (
        <p className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">{view.emptyMessage}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="overflow-auto rounded-md border bg-card" data-pair-graph-mobile-scroll>
            <div className="min-h-[360px] min-w-[640px] md:min-w-0">
              {view.layout && (
                <PairGraphCanvas
                  nodes={view.layout.nodes}
                  edges={view.layout.edges}
                  width={view.layout.width}
                  height={view.layout.height}
                  selectedMarketKey={selectedMarketKey}
                  hoveredMarketKey={hovered}
                  onHover={setHovered}
                  compactLabels={view.visibleEdges.length > 12}
                />
              )}
            </div>
          </div>
          <aside className="rounded-md border bg-card p-4 text-sm" aria-live="polite">
            <h2 className="font-semibold">{selected ? "Market" : "Selected asset"}</h2>
            {selected ? (
              <div className="mt-3 space-y-2">
                <p className="font-medium">{selected.pair}</p>
                <VenueBadge classification={selected.classification} venueName={selected.venueName} venueId={selected.venueId} />
                <dl className="space-y-1.5 text-xs">
                  <Row k="Chain" v={chainLabel(selected.chainId)} />
                  <Row k="Fee tier" v={formatFeeTier(selected.feeTier) ?? "—"} />
                  <Row k="Liquidity" v={selected.liquidityUsd ? formatUsd(selected.liquidityUsd) : selected.liquidity ?? "—"} />
                  <Row k="24h volume" v={selected.volume24hUsd ? formatUsd(selected.volume24hUsd) : "—"} />
                  <Row k="Price" v={selected.priceUsd ? formatUsd(selected.priceUsd, false) : selected.priceQuote ?? "—"} />
                  <Row k="Age" v={selected.createdAt ? <ClientTime date={selected.createdAt} /> : "—"} />
                  <Row k="Trades" v={String(selected.tradeCount)} />
                </dl>
                <Button asChild size="sm" className="mt-2 w-full">
                  <Link href={selected.href}>Open market</Link>
                </Button>
                <Button asChild size="sm" variant="outline" className="w-full">
                  <Link href={`${selected.href}/passport`}>Open passport</Link>
                </Button>
                <Button asChild size="sm" variant="outline" className="w-full">
                  <Link href={pairGraphHref(selected.counterparty.address, routeBase)}>Focus {selected.counterparty.symbol}</Link>
                </Button>
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                Hover or focus an edge for market facts. Click an edge to open that market. Click a node to move the graph to that asset.
              </p>
            )}
          </aside>
        </div>
      )}

      {view.canLoadMore && (
        <Button asChild variant="outline" size="sm">
          <Link href={href({ nodes: String(view.nextVisibleLimit) })}>Show more connected assets</Link>
        </Button>
      )}
      {view.hiddenNodeCount > 0 && (
        <p className="text-xs text-muted-foreground">
          Graph shows the {view.visibleNodes.length} counterparties with the most liquidity. {view.hiddenNodeCount} more are listed below.
        </p>
      )}

      <PairGraphList
        edges={view.listEdges}
        routeBase={routeBase}
        hasMore={view.listHasMore}
        emptyMessage={view.empty ? view.emptyMessage : PAIR_GRAPH_EMPTY_MESSAGE}
        onLoadMore={() => router.push(href({ offset: String(view.listNextOffset) }))}
      />
    </div>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className={cn("flex items-center justify-between gap-3")}>
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="tabular text-right">{v}</dd>
    </div>
  );
}
