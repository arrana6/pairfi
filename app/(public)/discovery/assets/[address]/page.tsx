"use client";

import { use } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ApiError, api, type DiscoveryMarketRow } from "@/hooks/use-api";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { DiscoveryAssetNav } from "@/components/discovery/discovery-asset-nav";
import { ExplorerLink } from "@/components/explorer-link";
import { Skeleton } from "@/components/ui/skeleton";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { formatUsd } from "@/lib/format";

export default function DiscoveryAssetPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = use(params);
  const { data, error, isLoading, isError, refetch } = useQuery({
    queryKey: ["discovery-asset", address],
    queryFn: () =>
      api<{
        asset: { address: string; name: string | null; symbol: string | null; decimals: number | null; totalSupply: string | null; metadataStatus: string };
        marketCount: number;
        markets: DiscoveryMarketRow[];
      }>(`/api/discovery/assets/${address}`),
  });
  if (isLoading) return <Skeleton className="h-80" />;
  const status = error instanceof ApiError ? error.status : undefined;
  if (isError && (status === 404 || status === 400)) {
    return (
      <p className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
        {status === 400
          ? "That address is not a valid contract address. Nothing was filled in."
          : "Asset not found in the discovery index. Tokens without a market are not scanned chain-wide in this phase."}
      </p>
    );
  }
  if (isError) {
    return (
      <div role="alert" className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
        <p>This Discovery asset could not be loaded. No price or market was filled in.</p>
        <button type="button" className="mt-3 inline-flex h-11 items-center underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => void refetch()}>Retry</button>
      </div>
    );
  }
  if (!data) {
    return <p className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">Asset not found in the discovery index. Tokens without a market are not scanned chain-wide in this phase.</p>;
  }
  return (
    <div className="space-y-5">
      <Link href="/discovery" className="text-xs text-primary hover:underline">
        ← Discovery
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{data.asset.symbol ?? "Unknown"}</h1>
        <p className="text-sm text-muted-foreground">{data.asset.name ?? "Unnamed token"}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Contract <ExplorerLink value={data.asset.address} kind="token" chainId={ROBINHOOD_CHAIN_ID} /> · metadata {data.asset.metadataStatus} · {data.marketCount} markets
        </p>
      </div>
      <DiscoveryAssetNav address={address} active="markets" />
      {data.marketCount === 0 ? (
        <p className="rounded-md border p-4 text-sm text-muted-foreground">TOKEN DISCOVERED · NO ACTIVE MARKET. Price and chart are omitted.</p>
      ) : (
        <div className="space-y-2">
          {data.markets.map((m) => (
            <Link key={m.marketKey} href={`/discovery/markets/${m.chainId}/${m.venueId}/${m.poolId}`} className="flex items-center justify-between rounded-md border bg-card p-3">
              <div>
                <p className="font-medium">{m.pair}</p>
                <VenueBadge classification={m.classification} venueName={m.venueName} />
              </div>
              <p className="text-sm">
                {m.priceUsd ? formatUsd(m.priceUsd, false) : m.priceQuote ? `${m.priceQuote} ${m.quote.symbol ?? "quote"} · USD unavailable` : "—"}
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
