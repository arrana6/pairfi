"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { DyorAgentPanel } from "@/components/agents/live/dyor-panel";
import { MarketExperience } from "@/components/terminal/market-experience";
import { MarketWatchPanel } from "@/components/terminal/market-watch-panel";
import { WhyNowPanel } from "@/components/terminal/why-now-panel";
import { SuggestionCard } from "@/components/agents/live/pair-scout-panel";
import { PairPassport } from "@/components/discovery/pair-passport";
import { TokenSocialLinks } from "@/components/token-socials";
import { Skeleton } from "@/components/ui/skeleton";
import { useDiscoveryMarketPassport, usePairGraph } from "@/hooks/use-api";
import type { AgentSuggestion } from "@/lib/agents/live/types";
import { buildPairGraphView } from "@/lib/discovery/graph-model";
import { activeChain } from "@/lib/chain/config";
import { isAssetAddress } from "@/lib/terminal/market-scope";
import { visibleTokenLinks, type TokenSocialFields } from "@/lib/token-links";

type SuggestionFeed = { available: boolean; reason: string | null; suggestions: AgentSuggestion[] };

export type MarketAttachment = {
  chainId: number;
  venueId: string;
  poolId: string;
  pairLabel: string;
  marketHref: string;
  researchHref: string;
  walletsHref: string;
};

export function MarketCommandCenter({
  baseToken,
  quoteAsset,
  pairId,
  social,
  wallets,
  discovery,
  attachment = null,
}: {
  baseToken: string | null;
  quoteAsset: string | null;
  pairId: string | null;
  social?: TokenSocialFields | null;
  wallets?: ReactNode;
  discovery?: { chainId: string; venueId: string; poolId: string } | null;
  attachment?: MarketAttachment | null;
}) {
  const links = social ? visibleTokenLinks(social) : [];
  const asset = isAssetAddress(baseToken) ? baseToken : null;

  return (
    <section className="space-y-4" aria-label="Market command center">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Command center</h2>{attachment ? <a href="#ask-pairfi" className="rounded-lg border px-3 py-2 text-sm text-primary">Ask PairFi</a> : null}</div>
      {attachment && asset ? (
        <MarketExperience
          key={`${attachment.chainId}:${attachment.venueId}:${attachment.poolId}:${baseToken}:${quoteAsset}`}
          chainId={attachment.chainId}
          asset={asset}
          quoteAsset={quoteAsset}
          venueId={attachment.venueId}
          poolId={attachment.poolId}
          pairLabel={attachment.pairLabel}
          marketHref={attachment.marketHref}
          researchHref={attachment.researchHref}
          walletsHref={attachment.walletsHref}
          pairId={pairId}
        />
      ) : asset ? (
        <>
          <WhyNowPanel key={`${activeChain.id}:${asset}`} chainId={activeChain.id} asset={asset} quoteAsset={isAssetAddress(quoteAsset) ? quoteAsset : null} pairId={pairId} researchHref={`/tokens/${asset}`} walletsHref="#wallets" />
          <MarketWatchPanel scope={null} />
        </>
      ) : (
        <section className="rounded-xl border bg-card p-4" data-why-now="no-data">
          <h3 className="text-sm font-semibold">Why Now</h3>
          <p className="mt-2 text-sm text-muted-foreground">No data available. This page has no asset address to research.</p>
        </section>
      )}
      {!attachment ? <Section id="intelligence" title="Intelligence">
        <DyorAgentPanel key={`${baseToken}:${quoteAsset}:${pairId}`} context={{ baseToken, quoteAsset, pairId, proposalId: null }} />
      </Section> : null}
      <Section id="wallets" title="Wallets">
        {wallets ?? <p className="text-sm text-muted-foreground">Wallet data unavailable.</p>}
      </Section>
      <Section id="social" title="Social">
        {links.length && social ? <TokenSocialLinks fields={social} labeled /> : <p className="text-sm text-muted-foreground">Social data unavailable.</p>}
      </Section>
      <Section id="agents" title="Agents">
        <RelevantSuggestions baseToken={baseToken} pairId={pairId} />
      </Section>
      {discovery ? <DiscoveryPassport chainId={discovery.chainId} venueId={discovery.venueId} poolId={discovery.poolId} /> : null}
      <PairGraphSection address={baseToken} />
    </section>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="rounded-md border bg-card p-4" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="text-sm font-semibold">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Unavailable() {
  return <p className="text-sm text-muted-foreground">No data available.</p>;
}

function RelevantSuggestions({ baseToken, pairId }: { baseToken: string | null; pairId: string | null }) {
  const [feed, setFeed] = useState<SuggestionFeed | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancel = false;
    fetch("/api/agents/suggestions?limit=12")
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        return (await response.json()) as SuggestionFeed;
      })
      .then((body) => {
        if (!cancel) setFeed(body);
      })
      .catch(() => {
        if (!cancel) setFailed(true);
      });
    return () => {
      cancel = true;
    };
  }, []);

  if (failed) return <p className="text-sm text-muted-foreground">No data available. Pair Scout suggestions could not be loaded.</p>;
  if (feed && !feed.available) return <p className="text-sm text-muted-foreground">No data available. {feed.reason ?? "Pair Scout is unavailable."}</p>;
  if (!feed) return <p className="text-sm text-muted-foreground">Loading agent suggestions…</p>;
  const token = baseToken?.toLowerCase() ?? "";
  const matched = feed.suggestions.filter((suggestion) => {
    const sameToken = token.length > 0 && suggestion.baseToken.toLowerCase() === token;
    const samePair = pairId != null && suggestion.pairId === pairId;
    return sameToken || samePair;
  });
  if (matched.length === 0) return <p className="text-sm text-muted-foreground">Data scanned, no opportunity matched for this market.</p>;
  return (
    <div className="space-y-3">
      {matched.map((suggestion) => <SuggestionCard key={suggestion.id} suggestion={suggestion} compact />)}
    </div>
  );
}

function DiscoveryPassport({ chainId, venueId, poolId }: { chainId: string; venueId: string; poolId: string }) {
  const { data, isLoading, isError } = useDiscoveryMarketPassport(chainId, venueId, poolId);
  return (
    <Section id="pair-passport" title="Pair Passport">
      {isLoading ? <Skeleton className="h-40" /> : null}
      {isError || (!isLoading && !data) ? <Unavailable /> : null}
      {data ? <PairPassport passport={data} compact /> : null}
    </Section>
  );
}

function PairGraphSection({ address }: { address: string | null }) {
  const { data, isLoading, isError } = usePairGraph(address ?? undefined);
  const view = useMemo(
    () => buildPairGraphView({
      response: data ?? null,
      filters: { venue: "all", activeOnly: false, minLiquidityUsd: null },
      routeBase: "discovery",
    }),
    [data],
  );

  return (
    <Section id="pair-graph" title="Pair Graph">
      {!address || isError ? <Unavailable /> : null}
      {address && isLoading ? <Skeleton className="h-24" /> : null}
      {address && !isLoading && !isError && (view.notFound || view.empty) ? <p className="text-sm text-muted-foreground">{view.emptyMessage}</p> : null}
      {address && !isLoading && !isError && !view.empty ? (
        <ul className="space-y-2 text-sm">
          {view.listEdges.slice(0, 8).map((edge) => (
            <li key={edge.marketKey} className="flex flex-wrap items-center justify-between gap-2">
              <Link href={edge.href} className="text-primary">{edge.pair}</Link>
              <span className="text-xs text-muted-foreground">{edge.venueName}</span>
            </li>
          ))}
          {address ? <li><Link href={`/discovery/assets/${address}/graph`} className="text-xs text-primary">Open Pair Graph</Link></li> : null}
        </ul>
      ) : null}
    </Section>
  );
}
