"use client";

import { MarketWatchPanel } from "@/components/terminal/market-watch-panel";
import { WhyNowPanel } from "@/components/terminal/why-now-panel";
import { isAssetAddress, marketScope } from "@/lib/terminal/market-scope";

export function MarketExperience({
  chainId,
  asset,
  quoteAsset,
  venueId,
  poolId,
  pairLabel,
  marketHref,
  researchHref,
  walletsHref,
  pairId,
}: {
  chainId: number;
  asset: string;
  quoteAsset: string | null;
  venueId: string;
  poolId: string;
  pairLabel: string;
  marketHref: string;
  researchHref: string;
  walletsHref: string;
  pairId: string | null;
}) {
  const scope = marketScope({ chainId, asset, venueId, poolId, pairLabel, href: marketHref });
  return (
    <div className="min-w-0 space-y-4" data-market-experience="true">
      {isAssetAddress(asset) ? (
        <WhyNowPanel key={`${chainId}:${asset}:${venueId}:${poolId}`} chainId={chainId} asset={asset} quoteAsset={isAssetAddress(quoteAsset) ? quoteAsset : null} pairId={pairId} researchHref={researchHref} walletsHref={walletsHref} venueId={venueId} poolId={poolId} />
      ) : (
        <section className="rounded-xl border bg-card p-4" data-why-now="no-data">
          <h2 className="text-sm font-semibold">Why Now</h2>
          <p className="mt-2 text-sm text-muted-foreground">No data available. This market has no asset address to research.</p>
        </section>
      )}
      <MarketWatchPanel scope={scope} />
    </div>
  );
}
