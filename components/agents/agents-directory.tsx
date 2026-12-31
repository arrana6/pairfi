import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, Compass, Hammer, Radar, Search, Shield, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AGENT_PROGRESSION,
  LIVE_AGENT_LIST,
  ROADMAP_AGENTS,
  agentHref,
  getAgent,
  type Agent,
} from "@/lib/agents/catalog";
import { AGENT_TEMPLATES } from "@/lib/agents/definitions/templates";
import { AgentStatusBadge } from "@/components/agents/agent-status";
import { MyAgentsSection } from "@/components/agents/definitions/my-agents";
import { DiscoveryCatalogPreviewPanel } from "@/components/agents/discovery-catalog-preview";
import { ScannerStatusPanel } from "@/components/agents/scanner-status";
import type { DiscoveryCatalogPreview } from "@/lib/agents/discovery-catalog-read";
import { SectionNav } from "@/components/shell/section-nav";
import type { MyAgentCard } from "@/lib/agents/definitions/service";
import type { ScannerStatusReport } from "@/lib/agents/scanner-capability";
import { AGENT_SECTIONS } from "@/lib/product/shell-nav";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";

const ICONS = {
  "pair-scout": Compass,
  "pair-builder": Hammer,
  dyor: Search,
  "trade-copilot": Sparkles,
  "autonomous-trader": Shield,
} as const;

export function AgentsDirectory({
  mine = [],
  renderControls,
  personal,
  scanners = [],
  catalogPreview = null,
}: {
  mine?: readonly MyAgentCard[];
  renderControls?: (agent: MyAgentCard) => ReactNode;
  personal?: ReactNode;
  scanners?: readonly ScannerStatusReport[];
  catalogPreview?: DiscoveryCatalogPreview | null;
}) {
  return (
    <div className="space-y-8 pb-24 lg:pb-0">
      <header className="max-w-3xl" data-agentic-terminal="hub">
        <p className="kicker text-primary">Agentic Terminal</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight md:text-4xl">Build agents that watch Robinhood Chain for you.</h1>
        <p className="mt-3 text-sm text-muted-foreground md:text-base">
          The Agentic Terminal is DEXOMO’s home for opportunities, watches, and evidence-backed suggestions. Discover
          markets. Track wallets. Create strategies. Run them — execute stays locked in V1.
        </p>
        <p className="mt-2 text-sm text-muted-foreground md:text-base">
          Live catalog agents (Pair Scout, DYOR, Pair Builder) sit beside Watchers &amp; Hunters you create. Market
          pages host Ask / Why / Watch and hunter panels inside IntelligenceSlot.
        </p>
        <p className="mt-3 text-sm text-muted-foreground md:text-base">
          Trade Copilot and Autonomous Trader remain future roadmap items (deferred this sprint). They cannot trade,
          sign, simulate fills, or move funds. Observe-only agents stay locked to monitoring, analysis, and alerts.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            href="/agents/create"
            className="inline-flex h-9 items-center rounded-lg bg-white px-3 text-sm text-[#07090D] transition-colors duration-150 hover:bg-[#E7E9ED] active:bg-[#D8DCE2] motion-reduce:transition-none"
          >
            Create agent
          </Link>
          <Link href="/agents/my" className="inline-flex h-9 items-center rounded-lg border border-[#282D35] bg-[#20242B] px-3 text-sm text-[#F8FAFC] transition-colors duration-150 hover:bg-[#1B1F26] motion-reduce:transition-none">
            My Agents
          </Link>
          <Link href="/agents/notifications" className="inline-flex h-9 items-center rounded-lg border border-[#282D35] bg-[#20242B] px-3 text-sm text-[#F8FAFC] transition-colors duration-150 hover:bg-[#1B1F26] motion-reduce:transition-none">
            Alerts
          </Link>
          <Link href={TERMINAL_HOME_HREF} className="inline-flex h-9 items-center rounded-lg border border-[#282D35] bg-[#20242B] px-3 text-sm text-[#F8FAFC] transition-colors duration-150 hover:bg-[#1B1F26] motion-reduce:transition-none">
            Open Terminal
          </Link>
        </div>
      </header>

      <SectionNav label="Agent sections" items={AGENT_SECTIONS} />
      <p className="text-sm text-muted-foreground">
        Research and Scanners open the existing DYOR and Pair Scout pages. Trade Copilot and Auto Pilot stay disabled.
        The paper-agent draft is not copied into this shell, so nothing here can simulate a fill or sign.
      </p>

      {scanners.length > 0 ? <ScannerStatusPanel reports={scanners} /> : null}

      {catalogPreview ? <DiscoveryCatalogPreviewPanel preview={catalogPreview} /> : null}

      {personal ?? <MyAgentsSection agents={mine} renderControls={renderControls} />}

      <WatchersAndHunters scanners={scanners} />

      <AgentProgression />

      <section className="space-y-3" aria-labelledby="live-agents">
        <h2 id="live-agents" className="kicker">
          Live catalog
        </h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" data-agent-layout="stack-until-md">
          {LIVE_AGENT_LIST.map((agent) => (
            <AgentCard key={agent.slug} agent={agent} />
          ))}
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="roadmap-agents">
        <div className="max-w-3xl">
          <h2 id="roadmap-agents" className="kicker">
            Roadmap
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            These agents are not available in DEXOMO V1. Open a card to read the planned model. No trade can be submitted from here.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-agent-layout="stack-until-lg">
          {ROADMAP_AGENTS.map((agent) => (
            <AgentCard key={agent.slug} agent={agent} />
          ))}
        </div>
      </section>
    </div>
  );
}

function hunterBadge(scanners: readonly ScannerStatusReport[], id: string, fallback: string): string {
  return scanners.find((row) => row.id === id)?.label ?? fallback;
}

function WatchersAndHunters({ scanners }: { scanners: readonly ScannerStatusReport[] }) {
  const hunters = AGENT_TEMPLATES.filter((t) => t.id !== "custom");
  return (
    <section className="space-y-3" aria-labelledby="watchers-hunters" data-agentic-section="hunters">
      <div className="max-w-3xl">
        <h2 id="watchers-hunters" className="kicker">
          Watchers &amp; Hunters
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Saved read-only templates for Discovery markets. Creating one requires sign-in. Scans run only when the agents
          worker is active. This page does not start that worker. Execution stays locked.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" data-agent-layout="stack-until-md">
        {hunters.map((hunter) => {
          const launchFilter = hunter.id === "new-launch-hunter";
          return (
          <Link
            key={hunter.id}
            href={`/agents/create?template=${encodeURIComponent(hunter.id)}`}
            data-hunter-card={hunter.id}
            className="flex h-full flex-col gap-3 rounded-md border border-primary/25 bg-card p-4 transition-colors hover:border-primary/50"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="flex size-8 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
                <Radar className="size-4" aria-hidden />
              </span>
              <span className="rounded-md border border-primary/20 px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground" data-hunter-status={hunter.id}>
                {hunterBadge(scanners, hunter.id, "Sign in · worker")}
              </span>
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold tracking-tight">{hunter.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{launchFilter ? "Watch young Discovery markets with the New Launch Hunter engine. New Launch Filter is the market-page alias for this same engine. This is an agent, not the browser Watchlist and not Pool Watcher. It does not cover a bonding-curve venue." : hunter.description}</p>
            </div>
            <span className="mt-auto inline-flex h-8 w-fit items-center rounded-lg bg-white hover:bg-[#E7E9ED] px-2.5 text-sm text-[#07090D]">
              Create agent
            </span>
          </Link>
          );
        })}
        <Link
          href="/agents/create?template=pool-watcher"
          data-hunter-card="pool-watcher"
          className="flex h-full flex-col gap-3 rounded-md border border-primary/25 bg-card p-4 transition-colors hover:border-primary/50"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="flex size-8 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
              <Radar className="size-4" aria-hidden />
            </span>
            <span className="rounded-md border border-primary/20 px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground" data-hunter-status="pool-watcher">
              {hunterBadge(scanners, "pool-watcher", "Sign in · worker")}
            </span>
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold tracking-tight">Pool Watcher</h3>
            <p className="mt-1 text-sm text-muted-foreground">Watch one Discovery market with the Momentum Scout engine. This is an agent, not the browser Watchlist. Saving requires sign-in. Scanning requires the agents worker.</p>
          </div>
          <span className="mt-auto inline-flex h-8 w-fit items-center rounded-lg bg-white hover:bg-[#E7E9ED] px-2.5 text-sm text-[#07090D]">
            Create Pool Watcher
          </span>
        </Link>
        <Link
          href="/agents/create?template=new-launch-filter"
          data-hunter-card="new-launch-filter"
          className="flex h-full flex-col gap-3 rounded-md border border-primary/25 bg-card p-4 transition-colors hover:border-primary/50"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="flex size-8 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary">
              <Radar className="size-4" aria-hidden />
            </span>
            <span className="rounded-md border border-primary/20 px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground" data-hunter-status="new-launch-hunter">
              {hunterBadge(scanners, "new-launch-hunter", "Sign in · worker")}
            </span>
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold tracking-tight">New Launch Filter</h3>
            <p className="mt-1 text-sm text-muted-foreground">Watch young Discovery markets with the New Launch Hunter engine. This is an agent, not the browser Watchlist and not Pool Watcher. It does not cover a bonding-curve venue.</p>
          </div>
          <span className="mt-auto inline-flex h-8 w-fit items-center rounded-lg bg-white hover:bg-[#E7E9ED] px-2.5 text-sm text-[#07090D]">
            Create New Launch Filter
          </span>
        </Link>
        <Link
          href="/agents/create?template=custom"
          data-hunter-card="custom"
          className="flex h-full flex-col gap-3 rounded-md border border-white/10 bg-card p-4 transition-colors hover:border-primary/40"
        >
          <div className="flex items-start justify-between gap-3">
            <span className="flex size-8 items-center justify-center rounded-md border border-white/10 bg-white/5 text-[#F8FAFC]">
              <Sparkles className="size-4" aria-hidden />
            </span>
            <span className="rounded-md border border-white/10 px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
              Custom
            </span>
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold tracking-tight">Custom Agent</h3>
            <p className="mt-1 text-sm text-muted-foreground">Start from your own instructions and filters.</p>
          </div>
          <span className="mt-auto inline-flex h-8 w-fit items-center rounded-lg border px-2.5 text-sm">Create custom</span>
        </Link>
      </div>
    </section>
  );
}

function AgentProgression() {
  return (
    <nav aria-label="DEXOMO agent progression" className="rounded-lg border bg-card px-4 py-4">
      <p className="kicker">Progression</p>
      <ol className="mt-3 flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
        {AGENT_PROGRESSION.map((step, index) => {
          const agent = getAgent(step.slug);
          if (!agent) return null;
          return (
            <li key={step.slug} className="flex items-center gap-2" data-progression-step={step.slug}>
              <Link
                href={agentHref(agent.slug)}
                className={cn(
                  "block rounded-md border px-3 py-2 text-left transition-colors hover:border-primary/40",
                  agent.section === "live" ? "border-primary/25 bg-background" : "border-white/10 bg-background/40",
                )}
              >
                <span className="block text-[10px] uppercase tracking-wider text-muted-foreground">{step.phase}</span>
                <span className="mt-0.5 block text-sm font-medium">{agent.name}</span>
              </Link>
              {index < AGENT_PROGRESSION.length - 1 ? (
                <ArrowRight className="hidden size-3.5 shrink-0 text-muted-foreground md:block" aria-hidden />
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function AgentCard({ agent }: { agent: Agent }) {
  const Icon = ICONS[agent.slug as keyof typeof ICONS] ?? Sparkles;
  const roadmap = agent.section === "roadmap";
  return (
    <Link
      href={agentHref(agent.slug)}
      data-agent-card={agent.slug}
      data-agent-roadmap={roadmap ? "true" : "false"}
      className={cn(
        "flex h-full flex-col gap-3 rounded-md border p-4 transition-colors",
        roadmap
          ? "border-white/15 bg-[#12151B] hover:border-white/25"
          : "border-primary/25 bg-card hover:border-primary/50",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <span
          className={cn(
            "flex size-8 items-center justify-center rounded-md border",
            roadmap ? "border-white/10 bg-white/5 text-[#F8FAFC]" : "border-primary/30 bg-primary/10 text-primary",
          )}
        >
          <Icon className="size-4" aria-hidden />
        </span>
        <AgentStatusBadge status={agent.status} label={agent.statusLabel} />
      </div>
      <div className="min-w-0">
        <h3 className="text-base font-semibold tracking-tight">{agent.name}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{agent.summary}</p>
      </div>
      <span
        className={cn(
          "mt-auto inline-flex h-8 w-fit items-center rounded-lg px-2.5 text-sm",
          roadmap
            ? "border border-white/15 bg-white/[0.06] text-[#F8FAFC]"
            : "bg-white hover:bg-[#E7E9ED] text-[#07090D]",
        )}
      >
        {roadmap ? agent.statusLabel : "Open Agent"}
      </span>
    </Link>
  );
}
