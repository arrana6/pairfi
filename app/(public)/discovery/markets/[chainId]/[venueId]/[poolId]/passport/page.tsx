"use client";

import { use } from "react";
import Link from "next/link";
import { useDiscoveryMarketPassport } from "@/hooks/use-api";
import { PairPassport } from "@/components/discovery/pair-passport";
import { DiscoveryMarketChart } from "@/components/discovery/discovery-chart";
import { Skeleton } from "@/components/ui/skeleton";

export default function DiscoveryMarketPassportPage({
  params,
}: {
  params: Promise<{ chainId: string; venueId: string; poolId: string }>;
}) {
  const { chainId, venueId, poolId } = use(params);
  const { data, isLoading, isError } = useDiscoveryMarketPassport(chainId, venueId, poolId);

  if (isLoading) return <Skeleton className="h-96" />;
  if (isError || !data) {
    return (
      <p className="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
        Pair Passport not found in the discovery index.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      <Link
        href={`/discovery/markets/${chainId}/${venueId}/${encodeURIComponent(poolId)}`}
        className="text-xs text-primary hover:underline"
      >
        ← Market
      </Link>
      <PairPassport passport={data} />
      <DiscoveryMarketChart
        chainId={chainId}
        venueId={venueId}
        poolId={poolId}
        quoteSymbol={data.quote.displaySymbol}
        hasTrades={data.metrics.hasTrades}
        chartAvailable={data.metrics.chartAvailable}
      />
    </div>
  );
}
