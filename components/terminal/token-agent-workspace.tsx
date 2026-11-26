"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { AiInvestigationPanel } from "@/components/terminal/ai-investigation-panel";
import { AskPanel } from "@/components/terminal/ask-panel";
import { MarketWatchPanel } from "@/components/terminal/market-watch-panel";
import { useWalletSession } from "@/components/wallet/session";
import { DISCOVERY_CHAIN_ID } from "@/lib/discovery/constants";
import { coerceTerminalChartInterval } from "@/lib/discovery/terminal-chart";
import { investigationWindowForChart } from "@/lib/terminal/ai-investigation";
import { isAssetAddress, isScopeWindow, marketScope, type MarketScope } from "@/lib/terminal/market-scope";
import type { AskMarket } from "@/lib/terminal/ask";
import { cn } from "@/lib/utils";

export type TokenAgentTab = "analyze" | "ask" | "watch" | "research";

const TABS: { id: TokenAgentTab; label: string }[] = [
  { id: "analyze", label: "Analyze" },
  { id: "ask", label: "Ask" },
  { id: "watch", label: "Pool Watcher" },
  { id: "research", label: "Research" },
];

type SavedAgentCard = {
  id: string;
  name: string;
  templateTitle: string;
  stateLabel: string;
  latestResult: string;
  scanSummary: string;
  scopeLabel?: string;
  marketHref?: string | null;
  activityLabel?: string;
};

/**
 * Token-specific agents for the open Discovery market.
 * Tab changes stay on this page and do not remount the chart.
 * Market-wide scanners stay on the Discovery workspace.
 */
export function TokenAgentWorkspace({
  chainId,
  venueId,
  poolId,
  pairLabel,
  marketHref,
  baseToken,
  quoteToken,
  tab,
  onTab,
  largeTrades,
}: {
  chainId: number;
  venueId: string;
  poolId: string;
  pairLabel: string;
  marketHref: string;
  baseToken: string;
  quoteToken: string | null;
  tab: TokenAgentTab;
  onTab: (tab: TokenAgentTab) => void;
  largeTrades: ReactNode;
}) {
  const [watchScope, setWatchScope] = useState<MarketScope | null>(null);
  const timeframe = coerceTerminalChartInterval(useSearchParams().get("tf"));
  const windowChoice = investigationWindowForChart(timeframe);
  const watchWindow = isScopeWindow(timeframe) ? timeframe : "24h";
  const scope = isAssetAddress(baseToken)
    ? marketScope({
        chainId,
        asset: baseToken,
        venueId,
        poolId,
        pairLabel,
        href: marketHref,
        window: watchWindow,
      })
    : null;
  const askMarket: AskMarket | null =
    chainId === DISCOVERY_CHAIN_ID && isAssetAddress(baseToken) && isAssetAddress(quoteToken)
      ? {
          chainId,
          venueId,
          poolId,
          marketKey: `${chainId}:${venueId}:${poolId.toLowerCase()}`,
          baseToken,
          quoteToken,
          asset: baseToken,
          assetSide: "base",
          pairLabel,
          marketHref,
        }
      : null;

  return (
    <section
      id="pairfi-agents"
      className="flex min-h-0 flex-1 flex-col border border-pf-line bg-pf-ink-1"
      aria-label="PairFi agents for this token"
      data-token-agents="true"
      data-chain-id={chainId}
      data-venue-id={venueId}
      data-pool-id={poolId}
      data-chart-timeframe={timeframe}
    >
      <header className="border-b border-pf-line px-2.5 py-2">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="pf-t-sm m-0 font-semibold text-pf-fg-1">PairFi agents</h2>
          <Link href="/agents" className="pf-t-xs text-pf-fg-3 underline-offset-2 hover:text-pf-fg-1 hover:underline">
            Manage
          </Link>
        </div>
        <p className="pf-t-micro m-0 mt-1 break-all text-pf-fg-3">
          Chain {chainId} · {venueId} · chart {timeframe}
        </p>
      </header>
      <AgentTabList tab={tab} onTab={onTab} className="border-b border-pf-line" />
      <div className="min-h-0 flex-1 overflow-auto p-2">
        <div className={tab === "analyze" ? "min-w-0" : "hidden"} data-agent-panel="analyze">
          {chainId === DISCOVERY_CHAIN_ID ? (
            <AiInvestigationPanel
              chainId={chainId}
              venueId={venueId}
              poolId={poolId}
              pairLabel={pairLabel}
              windowChoice={windowChoice}
            />
          ) : (
            <p className="pf-t-sm m-0 text-pf-fg-2">Analyze with PairFi AI is available for chain {DISCOVERY_CHAIN_ID}.</p>
          )}
        </div>
        <div className={tab === "ask" ? "min-w-0" : "hidden"} data-agent-panel="ask">
          {askMarket ? (
            <AskPanel market={askMarket} onCreateWatch={(next) => { setWatchScope(next); onTab("watch"); }} />
          ) : (
            <p role="status" className="pf-t-sm m-0 text-pf-fg-2">
              Ask PairFi needs the indexed base and quote contracts for this pool on chain {DISCOVERY_CHAIN_ID}.
            </p>
          )}
        </div>
        <div className={tab === "watch" ? "min-w-0" : "hidden"} data-agent-panel="watch">
          <MarketWatchPanel key={watchScope ? "handoff" : "market"} scope={watchScope ?? scope} createHref={null} />
          <p className="pf-t-xs m-0 mt-2 text-pf-fg-3">
            Saving stores a Pool Watcher configuration. Monitoring is not started from this panel.
          </p>
        </div>
        <div className={tab === "research" ? "min-w-0 space-y-3" : "hidden"} data-agent-panel="research">
          <TokenDyor
            chainId={chainId}
            baseToken={baseToken}
            quoteToken={quoteToken}
          />
          <section aria-label="Large transactions" className="border border-pf-line p-2">
            <h3 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Large transactions</h3>
            <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">
              Indexed swaps for this pool. Whale Watcher monitoring is not running from this panel.
            </p>
            <div className="mt-2">{largeTrades}</div>
          </section>
          <SavedMarketAgents marketHref={marketHref} />
        </div>
      </div>
    </section>
  );
}

export function AgentTabList({
  tab,
  onTab,
  className,
  idPrefix = "agent-tab",
}: {
  tab: TokenAgentTab;
  onTab: (tab: TokenAgentTab) => void;
  className?: string;
  idPrefix?: string;
}) {
  return (
    <div className={cn("flex", className)} role="tablist" aria-label="Token agents">
      {TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          id={`${idPrefix}-${item.id}`}
          aria-selected={tab === item.id}
          aria-controls="pairfi-agents"
          onClick={() => onTab(item.id)}
          className={cn(
            "h-9 min-w-0 flex-1 px-1 pf-t-xs font-medium",
            tab === item.id ? "border-b-2 border-pf-accent text-pf-fg-1" : "text-pf-fg-3",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function sameMarket(href: string | null | undefined, marketHref: string): boolean {
  if (!href) return false;
  try {
    const path = new URL(href, "https://pairfi.local").pathname.replace(/\/$/, "").toLowerCase();
    const expected = new URL(marketHref, "https://pairfi.local").pathname.replace(/\/$/, "").toLowerCase();
    return path === expected;
  } catch {
    return false;
  }
}

function SavedMarketAgents({ marketHref }: { marketHref: string }) {
  const session = useWalletSession();
  const ownerId = session?.authenticated ? session.ownerId : null;
  const [state, setState] = useState<
    | { ownerId: string; status: "loading" }
    | { ownerId: string; status: "error" }
    | { ownerId: string; status: "ready"; agents: SavedAgentCard[] }
    | null
  >(null);

  useEffect(() => {
    if (!ownerId) return;
    const controller = new AbortController();
    setState({ ownerId, status: "loading" });
    void (async () => {
      try {
        const response = await fetch("/api/agents/my", { credentials: "include", cache: "no-store", signal: controller.signal });
        if (response.status === 401) {
          setState({ ownerId, status: "ready", agents: [] });
          return;
        }
        if (!response.ok) throw new Error("unavailable");
        const body = (await response.json()) as { agents?: unknown };
        if (!Array.isArray(body.agents)) throw new Error("unavailable");
        const agents = body.agents.filter(isSavedAgentCard).filter((agent) => sameMarket(agent.marketHref, marketHref));
        if (!controller.signal.aborted) setState({ ownerId, status: "ready", agents });
      } catch {
        if (!controller.signal.aborted) setState({ ownerId, status: "error" });
      }
    })();
    return () => controller.abort();
  }, [ownerId, marketHref]);

  const mine = state?.ownerId === ownerId ? state : null;
  return (
    <section aria-label="Saved agents for this market">
      <h3 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Saved for this market</h3>
      {!session ? <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">Sign-in is unavailable. Saved agents stay closed.</p> : null}
      {session && !session.ready ? <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">Sign-in is starting.</p> : null}
      {session?.ready && !session.authenticated ? (
        <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">Sign in to load agents saved for this market. Market-wide scanners stay on Discovery.</p>
      ) : null}
      {mine?.status === "loading" ? <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">Loading saved agents…</p> : null}
      {mine?.status === "error" ? <p className="pf-t-xs m-0 mt-1 text-pf-fg-2">Saved agents could not be loaded.</p> : null}
      {mine?.status === "ready" && mine.agents.length === 0 ? (
        <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">No saved agent is attached to this pool.</p>
      ) : null}
      {mine?.status === "ready" ? (
        <ul className="mt-2 space-y-2">
          {mine.agents.map((agent) => (
            <li key={agent.id} className="border border-pf-line px-2 py-2">
              <p className="pf-t-sm m-0 font-medium text-pf-fg-1">{agent.name}</p>
              <p className="pf-t-xs m-0 text-pf-fg-3">
                {agent.templateTitle} · {agent.stateLabel}
                {agent.activityLabel ? ` · ${agent.activityLabel}` : ""}
              </p>
              <p className="pf-t-xs m-0 mt-1 text-pf-fg-2">{agent.latestResult}</p>
              <p className="pf-t-xs m-0 text-pf-fg-3">{agent.scanSummary}</p>
              <Link href={`/agents/my/${agent.id}`} className="pf-t-xs mt-1 inline-block text-pf-accent underline-offset-2 hover:underline">
                Open configuration
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function isSavedAgentCard(value: unknown): value is SavedAgentCard {
  if (!value || typeof value !== "object") return false;
  const card = value as SavedAgentCard;
  return typeof card.id === "string" && typeof card.name === "string" && typeof card.latestResult === "string";
}

type DyorClaim = { text: string };
type DyorSection = { availability?: string; unavailableReason?: string; claims?: DyorClaim[] };

function TokenDyor({
  chainId,
  baseToken,
  quoteToken,
}: {
  chainId: number;
  baseToken: string;
  quoteToken: string | null;
}) {
  const choices = [
    isAssetAddress(baseToken) ? { side: "Base", address: baseToken } : null,
    isAssetAddress(quoteToken) ? { side: "Quote", address: quoteToken } : null,
  ].filter((item): item is { side: string; address: string } => item != null);
  const [side, setSide] = useState(0);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [report, setReport] = useState<unknown>(null);
  const selected = choices[side] ?? null;

  async function run() {
    if (chainId !== DISCOVERY_CHAIN_ID || !selected) {
      setReport(null);
      setMessage(`Token research uses chain ${DISCOVERY_CHAIN_ID} and the indexed contract for this pool.`);
      return;
    }
    setLoading(true);
    setMessage(null);
    setReport(null);
    try {
      const response = await fetch(`/api/intel/dyor/${DISCOVERY_CHAIN_ID}/${selected.address}`);
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const error = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : "DYOR is unavailable.";
        throw new Error(error);
      }
      setReport(body);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "DYOR is unavailable.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-label="Token research" data-token-dyor="true">
      <h3 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Token research</h3>
      <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">Read-only DYOR for the indexed contract. It does not sign or trade.</p>
      {choices.length > 1 ? (
        <div className="mt-2 flex gap-1" role="group" aria-label="Research contract">
          {choices.map((choice, index) => (
            <button
              key={choice.side}
              type="button"
              aria-pressed={side === index}
              onClick={() => {
                setSide(index);
                setReport(null);
                setMessage(null);
              }}
              className={cn(
                "h-8 flex-1 border border-pf-line pf-t-xs",
                side === index ? "bg-pf-accent/15 text-pf-fg-1" : "text-pf-fg-3",
              )}
            >
              {choice.side}
            </button>
          ))}
        </div>
      ) : null}
      <button type="button" className="mt-2 h-8 border border-pf-line px-3 pf-t-xs text-pf-accent" disabled={loading || !selected} onClick={() => void run()}>
        {loading ? "Researching…" : "Run DYOR"}
      </button>
      {loading ? <p role="status" className="pf-t-xs m-0 mt-2 text-pf-fg-3">Loading DYOR…</p> : null}
      {message ? <p role="alert" className="pf-t-xs m-0 mt-2 text-pf-fg-2">{message}</p> : null}
      {report ? <DyorSummary report={report} /> : null}
    </section>
  );
}

function DyorSummary({ report }: { report: unknown }) {
  if (!report || typeof report !== "object") return <p className="pf-t-xs m-0 mt-2 text-pf-fg-2">DYOR returned an unreadable report.</p>;
  const body = report as {
    generatedAt?: string;
    tokenIdentity?: DyorSection & { symbol?: string | null; name?: string | null };
    marketSummary?: DyorSection;
    marketActivity?: { availability?: string; unavailableReason?: string; swapCount?: number | null; tradeCount?: number | null };
  };
  return (
    <div className="mt-2 space-y-2 border border-pf-line p-2" data-dyor-report="true">
      <p className="pf-t-xs m-0 text-pf-fg-3">{body.generatedAt ? `Generated ${body.generatedAt}` : "Report received."}</p>
      <DyorBlock title="Token" section={body.tokenIdentity} />
      <DyorBlock title="Markets" section={body.marketSummary} />
      {body.marketActivity ? (
        <p className="pf-t-xs m-0 text-pf-fg-2">
          {body.marketActivity.availability === "available"
            ? `Swaps ${body.marketActivity.swapCount ?? "—"} · trades ${body.marketActivity.tradeCount ?? "—"}`
            : body.marketActivity.unavailableReason ?? "Trade activity is unavailable."}
        </p>
      ) : null}
    </div>
  );
}

function DyorBlock({ title, section }: { title: string; section: DyorSection | undefined }) {
  if (!section) return null;
  const claims = Array.isArray(section.claims) ? section.claims.filter((claim) => typeof claim?.text === "string") : [];
  return (
    <div>
      <p className="pf-t-xs m-0 font-medium text-pf-fg-1">{title}</p>
      {section.availability && section.availability !== "available" ? (
        <p className="pf-t-xs m-0 text-pf-fg-2">{section.unavailableReason ?? `${title} is unavailable.`}</p>
      ) : null}
      {claims.length === 0 && section.availability === "available" ? <p className="pf-t-xs m-0 text-pf-fg-3">No claims returned.</p> : null}
      <ul className="m-0 mt-1 list-disc pl-4">
        {claims.slice(0, 6).map((claim, index) => (
          <li key={index} className="pf-t-xs text-pf-fg-2">{claim.text}</li>
        ))}
      </ul>
    </div>
  );
}
