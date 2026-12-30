"use client";

import Link from "next/link";
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { AiInvestigationPanel } from "@/components/terminal/ai-investigation-panel";
import { AskPanel } from "@/components/terminal/ask-panel";
import { MarketWatchPanel } from "@/components/terminal/market-watch-panel";
import { useWalletSession } from "@/components/wallet/session";
import { DISCOVERY_CHAIN_ID } from "@/lib/discovery/constants";
import { coerceTerminalChartInterval } from "@/lib/discovery/terminal-chart";
import { investigationWindowForChart } from "@/lib/terminal/ai-investigation";
import { isAssetAddress, isScopeWindow, marketScope, type MarketScope } from "@/lib/terminal/market-scope";
import type { AskMarket } from "@/lib/terminal/ask";
import type { BriefItem } from "@/lib/terminal/token-metrics";
import { shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";

export type TokenAgentTab = "analyze" | "ask" | "watch" | "research" | "whales" | "agents";

/** What a trader can do with an agent right now. Shown as text, not color alone. */
export type AgentAvailability = "available" | "sign-in" | "config-only" | "limited" | "unavailable";

const AVAILABILITY_LABEL: Record<AgentAvailability, string> = {
  available: "Open",
  "sign-in": "Sign in",
  "config-only": "Config only",
  limited: "Limited",
  unavailable: "Unavailable",
};

const AVAILABILITY_DOT: Record<AgentAvailability, string> = {
  available: "bg-pf-up",
  "sign-in": "border border-pf-accent bg-transparent",
  "config-only": "bg-pf-warn",
  limited: "bg-pf-warn",
  unavailable: "border border-pf-na bg-transparent",
};

const TABS: { id: TokenAgentTab; label: string; short: string; title: string }[] = [
  { id: "analyze", label: "Analyze", short: "Analyze", title: "Analyze with DEXOMO AI" },
  { id: "ask", label: "Ask", short: "Ask", title: "Ask DEXOMO" },
  { id: "watch", label: "Watch", short: "Watch", title: "Pool Watcher" },
  { id: "research", label: "DYOR", short: "DYOR", title: "Token Research / DYOR" },
  { id: "whales", label: "Whales", short: "Whales", title: "Large transactions" },
  { id: "agents", label: "My agents", short: "Mine", title: "Your saved agents for this market" },
];

export type AgentStates = Record<TokenAgentTab, { state: AgentAvailability; note: string }>;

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

/** Per-agent availability for the open market. Never claims a worker is monitoring. */
export function useAgentStates({
  chainId,
  hasAskMarket,
  hasScope,
  whales,
}: {
  chainId: number;
  hasAskMarket: boolean;
  hasScope: boolean;
  whales: { state: AgentAvailability; note: string };
}): AgentStates {
  const session = useWalletSession();
  const signedIn = Boolean(session?.ready && session.authenticated);
  const onChain = chainId === DISCOVERY_CHAIN_ID;
  return {
    analyze: !onChain
      ? { state: "unavailable", note: `DEXOMO AI investigates chain ${DISCOVERY_CHAIN_ID} pools only.` }
      : signedIn
        ? { state: "available", note: "Runs a saved, evidence-backed investigation of this pool." }
        : { state: "sign-in", note: "The market brief is open to everyone. Sign in to run a DEXOMO AI investigation." },
    ask: hasAskMarket
      ? { state: "available", note: "Answers from indexed evidence for this exact pool." }
      : { state: "unavailable", note: "Needs indexed base and quote contracts for this pool." },
    watch: hasScope
      ? { state: "config-only", note: signedIn ? "Saves a Pool Watcher configuration. Background monitoring is not running from this page." : "Sign in to save a Pool Watcher configuration. Background monitoring is not running from this page." }
      : { state: "unavailable", note: "This market has no asset address to attach a watcher to." },
    research: onChain
      ? { state: "available", note: "Read-only DYOR of the indexed token contracts." }
      : { state: "unavailable", note: `DYOR reads chain ${DISCOVERY_CHAIN_ID}.` },
    whales: whales,
    agents: signedIn
      ? { state: "available", note: "Agents you saved for this exact pool." }
      : { state: "sign-in", note: "Sign in to see agents you saved for this pool." },
  };
}

function AvailabilityDot({ state }: { state: AgentAvailability }) {
  return <span className={cn("inline-block size-1.5 shrink-0 rounded-full", AVAILABILITY_DOT[state])} aria-hidden />;
}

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
  brief = [],
  whales = { state: "limited", note: "Large-trade evidence depends on retained swaps with USD values." },
  onClose,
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
  brief?: BriefItem[];
  whales?: { state: AgentAvailability; note: string };
  /** Mobile sheet close. The panel stays mounted so agent state survives. */
  onClose?: () => void;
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
  const states = useAgentStates({ chainId, hasAskMarket: askMarket != null, hasScope: scope != null, whales });
  const active = TABS.find((t) => t.id === tab) ?? TABS[0]!;
  const venueShort = venueId.replace(/^uniswap-v(\d)$/i, "Uni V$1");

  return (
    <section
      id="pairfi-agents"
      className="flex h-full min-h-0 flex-1 flex-col border border-pf-line bg-pf-ink-1"
      aria-label="DEXOMO agents for this token"
      data-token-agents="true"
      data-chain-id={chainId}
      data-venue-id={venueId}
      data-pool-id={poolId}
      data-chart-timeframe={timeframe}
    >
      <header className="border-b border-pf-line px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="pf-t-sm m-0 flex items-center gap-2 font-semibold text-pf-fg-1">
            <span className="inline-block size-2 rotate-45 bg-[linear-gradient(135deg,oklch(0.8_0.1_238),oklch(0.84_0.14_178))]" aria-hidden />
            DEXOMO Intelligence
          </h2>
          <div className="flex items-center gap-3">
            <Link href="/agents" className="pf-t-xs text-pf-fg-3 underline-offset-2 hover:text-pf-fg-1 hover:underline">
              All agents
            </Link>
            {onClose ? (
              <button type="button" onClick={onClose} className="inline-flex size-8 items-center justify-center text-pf-fg-2 lg:hidden" aria-label="Close DEXOMO Intelligence">
                <X className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
        </div>
        <p className="pf-t-micro m-0 mt-1 flex min-w-0 flex-wrap gap-x-1.5 font-mono text-pf-fg-3" title={`Chain ${chainId} · ${venueId} · ${poolId} · chart ${timeframe}`} data-agent-context="true">
          <span className="text-pf-fg-2">{pairLabel}</span>
          <span>·</span>
          <span>{venueShort}</span>
          <span>·</span>
          <span>{chainId}</span>
          <span>·</span>
          <span>{shortAddress(poolId, 6)}</span>
          <span>·</span>
          <span>tf {timeframe}</span>
        </p>
      </header>
      <AgentTabList tab={tab} onTab={onTab} states={states} className="border-b border-pf-line" />
      <p className="pf-t-micro m-0 flex items-start gap-1.5 border-b border-pf-line px-3 py-1.5 text-pf-fg-3" data-agent-state={states[active.id].state} role="status">
        <AvailabilityDot state={states[active.id].state} />
        <span>
          <span className="font-medium text-pf-fg-2">{active.title} · {AVAILABILITY_LABEL[states[active.id].state]}.</span> {states[active.id].note}
        </span>
      </p>
      <div className="min-h-0 flex-1 overflow-auto p-2.5">
        <div id="agent-panel-analyze" role="tabpanel" aria-labelledby="agent-tab-analyze" hidden={tab !== "analyze"} className={tab === "analyze" ? "min-w-0 space-y-3" : "hidden"} data-agent-panel="analyze">
          <MarketBrief items={brief} />
          {chainId === DISCOVERY_CHAIN_ID ? (
            <AiInvestigationPanel
              chainId={chainId}
              venueId={venueId}
              poolId={poolId}
              pairLabel={pairLabel}
              windowChoice={windowChoice}
            />
          ) : (
            <p className="pf-t-sm m-0 text-pf-fg-2">Analyze with DEXOMO AI is available for chain {DISCOVERY_CHAIN_ID}.</p>
          )}
        </div>
        <div id="agent-panel-ask" role="tabpanel" aria-labelledby="agent-tab-ask" hidden={tab !== "ask"} className={tab === "ask" ? "min-w-0" : "hidden"} data-agent-panel="ask">
          {askMarket ? (
            <AskPanel market={askMarket} surface="terminal" onCreateWatch={(next) => { setWatchScope(next); onTab("watch"); }} />
          ) : (
            <p role="status" className="pf-t-sm m-0 text-pf-fg-2">
              Ask DEXOMO needs the indexed base and quote contracts for this pool on chain {DISCOVERY_CHAIN_ID}.
            </p>
          )}
        </div>
        <div id="agent-panel-watch" role="tabpanel" aria-labelledby="agent-tab-watch" hidden={tab !== "watch"} className={tab === "watch" ? "min-w-0" : "hidden"} data-agent-panel="watch">
          <MarketWatchPanel key={watchScope ? "handoff" : "market"} scope={watchScope ?? scope} createHref={null} surface="terminal" />
          <p className="pf-t-xs m-0 mt-2 text-pf-fg-3">
            Saving stores a Pool Watcher configuration. Monitoring is not started from this panel.
          </p>
        </div>
        <div id="agent-panel-research" role="tabpanel" aria-labelledby="agent-tab-research" hidden={tab !== "research"} className={tab === "research" ? "min-w-0 space-y-3" : "hidden"} data-agent-panel="research">
          <TokenDyor
            chainId={chainId}
            baseToken={baseToken}
            quoteToken={quoteToken}
          />
        </div>
        <div id="agent-panel-whales" role="tabpanel" aria-labelledby="agent-tab-whales" hidden={tab !== "whales"} className={tab === "whales" ? "min-w-0" : "hidden"} data-agent-panel="whales">
          <section aria-label="Large transactions">
            <p className="pf-t-xs m-0 text-pf-fg-3">
              Indexed swaps for this pool at or above a USD threshold. Whale Watcher monitoring is not running from this panel.
            </p>
            <div className="mt-2">{largeTrades}</div>
          </section>
        </div>
        <div id="agent-panel-agents" role="tabpanel" aria-labelledby="agent-tab-agents" hidden={tab !== "agents"} className={tab === "agents" ? "min-w-0" : "hidden"} data-agent-panel="agents">
          <SavedMarketAgents marketHref={marketHref} />
        </div>
      </div>
    </section>
  );
}

export function AgentTabList({
  tab,
  onTab,
  states,
  className,
  idPrefix = "agent-tab",
}: {
  tab: TokenAgentTab;
  onTab: (tab: TokenAgentTab) => void;
  states?: AgentStates;
  className?: string;
  idPrefix?: string;
}) {
  const moveTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const index = TABS.findIndex((item) => item.id === tab);
    const next = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : event.key === "ArrowRight" ? (index + 1) % TABS.length : (index - 1 + TABS.length) % TABS.length;
    const nextId = TABS[next]!.id;
    onTab(nextId);
    requestAnimationFrame(() => document.getElementById(`${idPrefix}-${nextId}`)?.focus());
  };
  return (
    <div className={cn("grid grid-cols-3", className)} role="tablist" aria-label="Token agents" onKeyDown={moveTab}>
      {TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          id={`${idPrefix}-${item.id}`}
          aria-selected={tab === item.id}
          aria-controls={`agent-panel-${item.id}`}
          tabIndex={tab === item.id ? 0 : -1}
          title={states ? `${item.title}: ${AVAILABILITY_LABEL[states[item.id].state]}` : item.title}
          aria-label={states ? `${item.title}: ${AVAILABILITY_LABEL[states[item.id].state]}` : item.title}
          onClick={() => onTab(item.id)}
          className={cn(
            "flex h-11 min-w-0 items-center justify-center gap-1.5 border-b-2 px-1 pf-t-xs font-medium transition-colors duration-150 motion-reduce:transition-none sm:h-9",
            tab === item.id ? "border-pf-accent bg-pf-ink-2 text-pf-fg-1" : "border-transparent text-pf-fg-3 hover:text-pf-fg-2",
          )}
        >
          {states ? <AvailabilityDot state={states[item.id].state} /> : null}
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Mobile dock: opens the agent sheet on a chosen tab without leaving the chart. */
export function AgentDock({ tab, open, onOpen }: { tab: TokenAgentTab; open: boolean; onOpen: (tab: TokenAgentTab) => void }) {
  const dock: TokenAgentTab[] = ["analyze", "ask", "watch", "research", "whales"];
  return (
    <nav className="grid grid-cols-5" aria-label="DEXOMO Intelligence">
      {dock.map((id) => {
        const item = TABS.find((t) => t.id === id)!;
        const current = open && tab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onOpen(id)}
            aria-pressed={current}
            aria-controls="pairfi-agents"
            className={cn("flex h-11 min-w-0 flex-col items-center justify-center gap-0.5 pf-t-micro font-medium", current ? "text-pf-accent" : "text-pf-fg-2")}
          >
            <span className={cn("h-0.5 w-5 rounded-full", current ? "bg-pf-accent" : "bg-transparent")} aria-hidden />
            {item.short}
          </button>
        );
      })}
    </nav>
  );
}

const BRIEF_TONE: Record<BriefItem["tone"], { label: string; className: string }> = {
  risk: { label: "Risk", className: "text-pf-down" },
  limit: { label: "Data limit", className: "text-pf-warn" },
  info: { label: "Note", className: "text-pf-accent" },
};

/** Deterministic notes from indexed data; visible without sign-in. */
function MarketBrief({ items }: { items: BriefItem[] }) {
  return (
    <section className="border border-pf-line bg-pf-ink-0/40 p-2.5" aria-label="What DEXOMO knows about this pool" data-market-brief="true">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="pf-t-sm m-0 font-semibold text-pf-fg-1">What DEXOMO knows</h3>
        <span className="pf-t-micro text-pf-fg-3">From indexed data · not AI, not advice</span>
      </div>
      {items.length === 0 ? (
        <p className="pf-t-xs m-0 mt-1.5 text-pf-fg-3">No risk or data-limit notes for this pool.</p>
      ) : (
        <ul className="m-0 mt-1.5 list-none space-y-1.5 p-0">
          {items.map((item) => (
            <li key={item.id} className="flex gap-2 pf-t-xs text-pf-fg-2" data-brief={item.id}>
              <span className={cn("w-16 shrink-0 pf-t-micro font-semibold uppercase tracking-[0.06em]", BRIEF_TONE[item.tone].className)}>{BRIEF_TONE[item.tone].label}</span>
              <span className="min-w-0">{item.text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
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
    | { key: string; status: "error" }
    | { key: string; status: "ready"; agents: SavedAgentCard[] }
    | null
  >(null);
  const key = ownerId ? `${ownerId}|${marketHref}` : null;

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/agents/my", { credentials: "include", cache: "no-store", signal: controller.signal });
        if (response.status === 401) {
          if (!controller.signal.aborted) setState({ key, status: "ready", agents: [] });
          return;
        }
        if (!response.ok) throw new Error("unavailable");
        const body = (await response.json()) as { agents?: unknown };
        if (!Array.isArray(body.agents)) throw new Error("unavailable");
        const agents = body.agents.filter(isSavedAgentCard).filter((agent) => sameMarket(agent.marketHref, marketHref));
        if (!controller.signal.aborted) setState({ key, status: "ready", agents });
      } catch {
        if (!controller.signal.aborted) setState({ key, status: "error" });
      }
    })();
    return () => controller.abort();
  }, [key, marketHref]);

  const mine = !key ? null : state?.key === key ? state : ({ status: "loading" } as const);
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
      <Link href="/agents/create" className="pf-t-xs mt-3 inline-block text-pf-accent underline-offset-2 hover:underline">
        Create an agent →
      </Link>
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
    } catch {
      setMessage("DYOR is unavailable.");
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
              {choice.side} · <span className="font-mono">{shortAddress(choice.address)}</span>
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
