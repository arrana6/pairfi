import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, Compass, Hammer, Search, Shield, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AGENT_PROGRESSION,
  LIVE_AGENT_LIST,
  ROADMAP_AGENTS,
  agentHref,
  getAgent,
  type Agent,
} from "@/lib/agents/catalog";
import { AgentStatusBadge } from "@/components/agents/agent-status";
import { MyAgentsSection } from "@/components/agents/definitions/my-agents";
import type { MyAgentCard } from "@/lib/agents/definitions/service";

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
}: {
  mine?: readonly MyAgentCard[];
  renderControls?: (agent: MyAgentCard) => ReactNode;
  personal?: ReactNode;
}) {
  return (
    <div className="space-y-8 pb-24 lg:pb-0">
      <header className="max-w-3xl">
        <p className="kicker text-primary">PairFi Agents</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight md:text-4xl">Build agents that watch Robinhood Chain for you.</h1>
        <p className="mt-3 text-sm text-muted-foreground md:text-base">
          Discover markets. Track wallets. Detect opportunities. Create strategies. Run them continuously.
        </p>
        <p className="mt-2 text-sm text-muted-foreground md:text-base">From chain intelligence to PairFi execution.</p>
        <p className="mt-3 text-sm text-muted-foreground md:text-base">
          Pair Scout, Pair Builder, and DYOR Agent are live. Trade Copilot and Autonomous Trader are roadmap previews.
          They cannot trade, sign, or move funds in V1.
        </p>
        <p className="mt-3 text-sm font-medium">Discover. Research. Create. Trade.</p>
      </header>

      {personal ?? <MyAgentsSection agents={mine} renderControls={renderControls} />}

      <AgentProgression />

      <section className="space-y-3" aria-labelledby="live-agents">
        <h2 id="live-agents" className="kicker">
          Live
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
            These agents are not available in PairFi V1. Open a card to read the planned model. No trade can be submitted from here.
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

function AgentProgression() {
  return (
    <nav aria-label="PairFi agent progression" className="rounded-lg border bg-card px-4 py-4">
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
          ? "border-white/10 bg-[oklch(0.15_0.025_250)] hover:border-sky-400/30"
          : "border-primary/25 bg-card hover:border-primary/50",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <span
          className={cn(
            "flex size-8 items-center justify-center rounded-md border",
            roadmap ? "border-white/10 bg-white/5 text-sky-100" : "border-primary/30 bg-primary/10 text-primary",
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
            ? "border border-sky-400/30 bg-sky-400/10 text-sky-100"
            : "bg-[linear-gradient(135deg,oklch(0.74_0.08_228),oklch(0.52_0.11_235))] text-primary-foreground",
        )}
      >
        {roadmap ? agent.statusLabel : "Open Agent"}
      </span>
    </Link>
  );
}
