"use client";

import { use } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ApiError, api, type DiscoveryMarketRow } from "@/hooks/use-api";
import { VenueBadge } from "@/components/discovery/venue-badge";
import { DiscoveryAssetNav } from "@/components/discovery/discovery-asset-nav";
import { ExplorerLink } from "@/components/explorer-link";
import { TerminalSurface } from "@/components/terminal-ui";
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
  if (isLoading) return <TerminalSurface className="min-w-0"><h1 className="sr-only">Discovery asset</h1><Skeleton className="h-80" /></TerminalSurface>;
  const status = error instanceof ApiError ? error.status : undefined;
  if (isError && (status === 404 || status === 400)) {
    return (
      <TerminalSurface className="min-w-0">
        <h1 className="sr-only">Discovery asset</h1>
        <p className="border border-dashed border-pf-line p-10 text-center pf-t-sm text-pf-fg-3">
          {status === 400
            ? "That address is not a valid contract address. Nothing was filled in."
            : "Asset not found in the discovery index. Tokens without a market are not scanned chain-wide in this phase."}
        </p>
      </TerminalSurface>
    );
  }
  if (isError) {
    return (
      <TerminalSurface className="min-w-0">
        <div role="alert" className="border border-dashed border-pf-line p-10 text-center pf-t-sm text-pf-fg-3">
          <h1 className="sr-only">Discovery asset</h1>
          <p>This Discovery asset could not be loaded. No price or market was filled in.</p>
          <button type="button" className="mt-3 inline-flex h-11 items-center underline-offset-2 hover:underline" onClick={() => void refetch()}>Retry</button>
        </div>
      </TerminalSurface>
    );
  }
  if (!data) {
    return (
      <TerminalSurface className="min-w-0">
        <h1 className="sr-only">Discovery asset</h1>
        <p className="border border-dashed border-pf-line p-10 text-center pf-t-sm text-pf-fg-3">Asset not found in the discovery index. Tokens without a market are not scanned chain-wide in this phase.</p>
      </TerminalSurface>
    );
  }
  return (
    <TerminalSurface className="min-w-0 space-y-4">
      <Link href="/discovery" className="pf-t-xs text-pf-accent underline-offset-2 hover:underline">
        ← Discovery
      </Link>
      <div>
        <h1 className="pf-t-xl m-0 font-semibold tracking-tight text-pf-fg-1">{data.asset.symbol ?? "Unknown"}</h1>
        <p className="pf-t-sm m-0 text-pf-fg-2">{data.asset.name ?? "Unnamed token"}</p>
        <p className="mt-1 pf-t-xs text-pf-fg-3">
          Contract <ExplorerLink value={data.asset.address} kind="token" chainId={ROBINHOOD_CHAIN_ID} /> · metadata {data.asset.metadataStatus} · {data.marketCount} markets
        </p>
      </div>
      <DiscoveryAssetNav address={address} active="markets" />
      {data.marketCount === 0 ? (
        <p className="border border-pf-line p-4 pf-t-sm text-pf-fg-3">TOKEN DISCOVERED · NO ACTIVE MARKET. Price and chart are omitted.</p>
      ) : (
        <div className="divide-y divide-pf-line border border-pf-line">
          {data.markets.map((m) => (
            <Link key={m.marketKey} href={`/discovery/markets/${m.chainId}/${m.venueId}/${m.poolId}`} className="flex items-center justify-between gap-3 px-3 py-3 hover:bg-pf-ink-1">
              <div className="min-w-0">
                <p className="pf-t-sm m-0 font-medium text-pf-fg-1">{m.pair}</p>
                <VenueBadge classification={m.classification} venueName={m.venueName} />
              </div>
              <p className="shrink-0 text-right pf-t-sm font-mono tabular-nums text-pf-fg-1">
                {m.priceUsd ? formatUsd(m.priceUsd, false) : m.priceQuote ? `${m.priceQuote} ${m.quote.symbol ?? "quote"} · USD unavailable` : "—"}
                <span className="mt-0.5 block pf-t-xs font-sans text-pf-fg-3">{m.priceUsd ? "Indexed · unverified" : m.priceQuote ? "Quote price · USD unavailable" : "Price unavailable"}</span>
              </p>
            </Link>
          ))}
        </div>
      )}
    </TerminalSurface>
  );
}
