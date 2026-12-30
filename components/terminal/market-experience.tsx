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
import { DISCOVERY_CHAIN_ID } from "@/lib/discovery/constants";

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
  const surface = chainId === DISCOVERY_CHAIN_ID ? "terminal" : "host";
  return (
    <div className="min-w-0 space-y-4" data-market-experience="true">
      {isAssetAddress(asset) ? (
        <WhyNowPanel key={`${chainId}:${asset}:${venueId}:${poolId}`} chainId={chainId} asset={asset} quoteAsset={isAssetAddress(quoteAsset) ? quoteAsset : null} pairId={pairId} researchHref={researchHref} walletsHref={walletsHref} venueId={venueId} poolId={poolId} windows={windows} freshness={freshness} groundInTerminalWindows surface={surface} />
      ) : (
        <section className="pf-terminal border border-pf-line bg-pf-ink-1 px-3 py-3" data-why-now="no-data">
          <h2 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Why Now</h2>
          <p className="pf-t-sm mt-2 m-0 text-pf-fg-3">No data available. This market has no asset address to research.</p>
        </section>
      )}
      <details className="border border-pf-line bg-pf-ink-1 px-3 py-2">
        <summary className="cursor-pointer pf-t-sm font-medium text-pf-fg-1">Research and watches</summary>
        <div className="mt-3 space-y-4">
          {isAssetAddress(asset) && isAssetAddress(quoteAsset) ? <div id="intelligence" className="min-w-0"><AskPanel surface={surface} market={{ chainId, venueId, poolId, marketKey: `${chainId}:${venueId}:${poolId.toLowerCase()}`, baseToken: asset, quoteToken: quoteAsset, asset, assetSide: "base", pairLabel, marketHref }} onCreateWatch={next => {
            setWatchScope(next);
            const panel = document.getElementById("market-watch")?.closest("details");
            if (panel instanceof HTMLDetailsElement) panel.open = true;
            requestAnimationFrame(() => { const target = document.getElementById("market-watch"); target?.scrollIntoView({ block: "start" }); target?.focus(); });
          }} /></div> : <p role="status" className="pf-t-sm text-pf-fg-3">Exact base and quote identity is required for Ask DEXOMO. Select a market in Terminal.</p>}
          <MarketWatchPanel key={JSON.stringify(watchScope ?? scope)} scope={watchScope ?? scope} createHref={market ? poolWatcherCreateHref({ marketKey: market.marketKey, asset, quote: quoteAsset, pairLabel, window: (watchScope ?? scope)?.window ?? "24h" }) : null} surface={surface} />
          {market ? <HunterPanels market={market} windows={windows} freshness={freshness} poolWatcher={{ asset, quoteAsset, pairLabel, window: scope?.window ?? "24h" }} surface={surface} /> : null}
        </div>
      </details>
    </div>
  );
}
