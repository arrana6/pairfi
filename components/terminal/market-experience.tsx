"use client";

import { useState } from "react";
import { AskPanel } from "@/components/terminal/ask-panel";
import { HunterPanels } from "@/components/terminal/hunter-panels";
import type { MarketScope } from "@/lib/terminal/market-scope";
import { MarketWatchPanel } from "@/components/terminal/market-watch-panel";
import { WhyNowPanel } from "@/components/terminal/why-now-panel";
import type { DiscoveryFreshness, DiscoveryTerminalWindows } from "@/lib/discovery/terminal-metrics";
import { marketRefFrom } from "@/lib/terminal/market-ref";
import { poolWatcherCreateHref } from "@/lib/agents/pool-watcher";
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
  windows,
  freshness,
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
  windows?: DiscoveryTerminalWindows;
  freshness?: DiscoveryFreshness;
}) {
  const [watchScope, setWatchScope] = useState<MarketScope | null>(null);
  const scope = marketScope({ chainId, asset, venueId, poolId, pairLabel, href: marketHref });
  const market = marketRefFrom({ chainId, venueId, poolId });
  return (
    <div className="min-w-0 space-y-4" data-market-experience="true">
      {isAssetAddress(asset) ? (
        <WhyNowPanel key={`${chainId}:${asset}:${venueId}:${poolId}`} chainId={chainId} asset={asset} quoteAsset={isAssetAddress(quoteAsset) ? quoteAsset : null} pairId={pairId} researchHref={researchHref} walletsHref={walletsHref} venueId={venueId} poolId={poolId} windows={windows} freshness={freshness} groundInTerminalWindows />
      ) : (
        <section className="rounded-xl border bg-card p-4" data-why-now="no-data">
          <h2 className="text-sm font-semibold">Why Now</h2>
          <p className="mt-2 text-sm text-muted-foreground">No data available. This market has no asset address to research.</p>
        </section>
      )}
      {isAssetAddress(asset) && isAssetAddress(quoteAsset) ? <div id="intelligence" className="min-w-0"><AskPanel market={{ chainId, venueId, poolId, marketKey: `${chainId}:${venueId}:${poolId.toLowerCase()}`, baseToken: asset, quoteToken: quoteAsset, asset, assetSide: "base", pairLabel, marketHref }} onCreateWatch={next => {
        setWatchScope(next);
        requestAnimationFrame(() => { const target = document.getElementById("market-watch"); target?.scrollIntoView({ block: "start" }); target?.focus(); });
      }} /></div> : <p role="status">Exact base and quote identity is required for Ask PairFi. Select a market in Terminal.</p>}
      <MarketWatchPanel key={JSON.stringify(watchScope ?? scope)} scope={watchScope ?? scope} createHref={market ? poolWatcherCreateHref({ marketKey: market.marketKey, asset, quote: quoteAsset, pairLabel, window: (watchScope ?? scope)?.window ?? "24h" }) : null} />
      {market ? <HunterPanels market={market} windows={windows} freshness={freshness} poolWatcher={{ asset, quoteAsset, pairLabel, window: scope?.window ?? "24h" }} /> : null}
    </div>
  );
}
