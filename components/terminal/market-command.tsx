"use client";

import { useEffect, useState, type ReactNode } from "react";
import { DyorAgentPanel } from "@/components/agents/live/dyor-panel";
import { IntelligenceSlot } from "@/components/terminal/intelligence-slot";
import { MarketExperience } from "@/components/terminal/market-experience";
import { TokenAgentWorkspace, type AgentAvailability, type TokenAgentTab } from "@/components/terminal/token-agent-workspace";
import type { BriefItem } from "@/lib/terminal/token-metrics";
import { MarketWatchPanel } from "@/components/terminal/market-watch-panel";
import { WhyNowPanel } from "@/components/terminal/why-now-panel";
import { SuggestionCard } from "@/components/agents/live/pair-scout-panel";
import { TokenSocialLinks } from "@/components/token-socials";
import type { AgentSuggestion } from "@/lib/agents/live/types";
import { activeChain } from "@/lib/chain/config";
import type { DiscoveryFreshness, DiscoveryTerminalWindows } from "@/lib/discovery/terminal-metrics";
import {
  DISCOVERY_CHAIN_ID,
  discoveryMarketHref,
  isDiscoveryMarketRef,
  isNativeOnlyPath,
  marketLinks,
  marketRefFrom,
  type MarketRef,
} from "@/lib/terminal/market-ref";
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
  poolManager?: string | null;
};

/**
 * Build a Discovery attachment with exact `/discovery/markets/{chainId}/{venueId}/{poolId}` links.
 * Returns null when identity is malformed (so callers never emit a bad href).
 */
export function discoveryMarketAttachment(input: {
  chainId: number | string;
  venueId: string;
  poolId: string;
  pairLabel: string;
  baseAddress: string;
  poolManager?: string | null;
}): MarketAttachment | null {
  const ref = marketRefFrom(input);
  if (!ref || !isDiscoveryMarketRef(ref) || !isAssetAddress(input.baseAddress)) return null;
  const links = marketLinks(ref, input.baseAddress.toLowerCase());
  return {
    chainId: ref.chainId,
    venueId: ref.venueId,
    poolId: ref.poolId,
    pairLabel: input.pairLabel,
    marketHref: links.marketHref,
    researchHref: links.researchHref,
    walletsHref: links.walletsHref,
    ...(ref.poolManager ? { poolManager: ref.poolManager } : {}),
  };
}

/** Normalise an attachment so Discovery markets never keep a native-only marketHref. */
function resolveAttachment(
  attachment: MarketAttachment | null | undefined,
  discovery: { chainId: string; venueId: string; poolId: string; poolManager?: string | null } | null | undefined,
  baseToken: string | null,
): { attachment: MarketAttachment | null; market: MarketRef | null } {
  const fromAttachment = attachment
    ? marketRefFrom({
        chainId: attachment.chainId,
        venueId: attachment.venueId,
        poolId: attachment.poolId,
        poolManager: attachment.poolManager,
      })
    : null;
  const fromDiscovery = discovery
    ? marketRefFrom({
        chainId: discovery.chainId,
        venueId: discovery.venueId,
        poolId: discovery.poolId,
        poolManager: discovery.poolManager,
      })
    : null;
  const market = fromAttachment ?? fromDiscovery;
  if (!market) return { attachment: attachment ?? null, market: null };

  if (isDiscoveryMarketRef(market)) {
    const base = isAssetAddress(baseToken) ? baseToken.toLowerCase() : null;
    const links = base
      ? marketLinks(market, base)
      : {
          marketHref: discoveryMarketHref(market),
          researchHref: attachment?.researchHref ?? "#",
          walletsHref: attachment?.walletsHref ?? "#wallets",
        };
    // Kill native-only paths that may have been hand-built for a 4663 market.
    const marketHref = isNativeOnlyPath(links.marketHref) ? discoveryMarketHref(market) : links.marketHref;
    return {
      market,
      attachment: {
        chainId: market.chainId,
        venueId: market.venueId,
        poolId: market.poolId,
        pairLabel: attachment?.pairLabel ?? `${market.venueId}/${market.poolId.slice(0, 10)}`,
        marketHref,
        researchHref: links.researchHref,
        walletsHref: links.walletsHref,
        ...(market.poolManager ? { poolManager: market.poolManager } : {}),
      },
    };
  }

  return {
    market,
    attachment: attachment
      ? { ...attachment, chainId: market.chainId, venueId: market.venueId, poolId: market.poolId }
      : null,
  };
}

export function MarketCommandCenter({
  baseToken,
  quoteAsset,
  pairId,
  social,
  wallets,
  discovery = null,
  attachment = null,
  windows,
  freshness,
  placement = "page",
  agentTab = "analyze",
  onAgentTab,
  largeTrades = null,
  brief,
  whales,
  onCloseAgents,
  className,
}: {
  baseToken: string | null;
  quoteAsset: string | null;
  pairId: string | null;
  social?: TokenSocialFields | null;
  wallets?: ReactNode;
  discovery?: { chainId: string; venueId: string; poolId: string; poolManager?: string | null } | null;
  attachment?: MarketAttachment | null;
  /** Layer 1 terminal windows — forwarded into IntelligenceSlot for Layer 2 agents. */
  windows?: DiscoveryTerminalWindows;
  freshness?: DiscoveryFreshness;
  /** `rail` is the token workspace beside the chart. `page` keeps the pair and token pages. */
  placement?: "page" | "rail";
  agentTab?: TokenAgentTab;
  onAgentTab?: (tab: TokenAgentTab) => void;
  largeTrades?: ReactNode;
  /** Rail only: evidence-grounded notes shown in the Analyze tab. */
  brief?: BriefItem[];
  /** Rail only: whether large-trade evidence exists for this pool. */
  whales?: { state: AgentAvailability; note: string };
  /** Rail only: closes the mobile agent sheet. */
  onCloseAgents?: () => void;
  className?: string;
}) {
  const links = social ? visibleTokenLinks(social) : [];
  const asset = isAssetAddress(baseToken) ? baseToken : null;
  const resolved = resolveAttachment(attachment, discovery, baseToken);
  const bound = resolved.attachment;
  const market = resolved.market;

  if (placement === "rail") {
    if (!bound || !market || !onAgentTab) {
      return (
        <section className={className} data-token-agents="unavailable">
          <p className="pf-t-sm m-0 text-pf-fg-2">This market identity cannot be attached to PairFi agents.</p>
        </section>
      );
    }
    return (
      <IntelligenceSlot market={market} windows={windows} freshness={freshness} className={className}>
        <TokenAgentWorkspace
          chainId={bound.chainId}
          venueId={bound.venueId}
          poolId={bound.poolId}
          pairLabel={bound.pairLabel}
          marketHref={bound.marketHref}
          baseToken={asset ?? baseToken ?? ""}
          quoteToken={quoteAsset}
          tab={agentTab}
          onTab={onAgentTab}
          largeTrades={largeTrades}
          brief={brief}
          whales={whales}
          onClose={onCloseAgents}
        />
      </IntelligenceSlot>
    );
  }

  const experience = bound && asset ? (
    <MarketExperience
      key={`${bound.chainId}:${bound.venueId}:${bound.poolId}:${baseToken}:${quoteAsset}`}
      chainId={bound.chainId}
      asset={asset}
      quoteAsset={quoteAsset}
      venueId={bound.venueId}
      poolId={bound.poolId}
      pairLabel={bound.pairLabel}
      marketHref={bound.marketHref}
      researchHref={bound.researchHref}
      walletsHref={bound.walletsHref}
      pairId={bound.chainId === DISCOVERY_CHAIN_ID ? null : pairId}
      windows={windows}
      freshness={freshness}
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
  );

  return (
    <section className="space-y-4" aria-label="Market command center">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Research</h2>
        {bound ? <a href="#ask-pairfi" className="rounded-lg border px-3 py-2 text-sm text-primary">Ask PairFi</a> : null}
      </div>
      {market ? (
        <IntelligenceSlot market={market} windows={windows} freshness={freshness}>
          {experience}
        </IntelligenceSlot>
      ) : (
        experience
      )}
      {!bound ? (
        <Section id="intelligence" title="Intelligence">
          <DyorAgentPanel key={`${baseToken}:${quoteAsset}:${pairId}`} context={{ baseToken, quoteAsset, pairId, proposalId: null }} />
        </Section>
      ) : null}
      <details className="rounded-md border bg-card px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold">Wallets, social, agents</summary>
        <div className="mt-3 space-y-4">
          <Section id="wallets" title="Wallets">
            {wallets ?? <p className="text-sm text-muted-foreground">Wallet data unavailable.</p>}
          </Section>
          <Section id="social" title="Social">
            {links.length && social ? <TokenSocialLinks fields={social} labeled /> : <p className="text-sm text-muted-foreground">Social data unavailable.</p>}
          </Section>
          <Section id="agents" title="Agents">
            <RelevantSuggestions baseToken={baseToken} pairId={pairId} />
          </Section>
        </div>
      </details>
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
