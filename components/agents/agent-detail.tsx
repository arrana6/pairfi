import Link from "next/link";
import { AgentStatusBadge } from "@/components/agents/agent-status";
import { DyorAgentPanel } from "@/components/agents/live/dyor-panel";
import { PairBuilderPanel } from "@/components/agents/live/pair-builder-panel";
import { PairScoutPanel } from "@/components/agents/live/pair-scout-panel";
import type { Agent, AutonomousTraderAgent, LiveAgent, TradeCopilotAgent } from "@/lib/agents/catalog";
import { PaperWorkspace } from "@/components/agents/paper/paper-workspace";
import { dyorContextFromQuery } from "@/lib/agents/live/dyor/context";

export function AgentDetail({
  agent,
  query = {},
}: {
  agent: Agent;
  query?: Record<string, string | string[] | undefined>;
}) {
  return (
    <article className="mx-auto w-full max-w-3xl space-y-6" data-agent-detail={agent.slug}>
      <p className="text-sm">
        <Link href="/agents" className="text-muted-foreground hover:text-foreground">
          All agents
        </Link>
      </p>
      <header className="space-y-3">
        <AgentStatusBadge status={agent.status} label={agent.statusLabel} />
        <h1 className="text-3xl font-semibold tracking-tight">{agent.name}</h1>
        <p className="text-sm text-muted-foreground md:text-base">
          {agent.status === "live" ? agent.summary : agent.description}
        </p>
      </header>
      {agent.status === "live" ? <LiveDetail agent={agent} query={query} /> : null}
      {agent.status === "coming-soon" ? <TradeCopilotDetail agent={agent} /> : null}
      {agent.status === "coming-later" ? <AutonomousTraderDetail agent={agent} /> : null}
    </article>
  );
}

function LiveDetail({ agent, query }: { agent: LiveAgent; query: Record<string, string | string[] | undefined> }) {
  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-foreground/90">{agent.explanation}</p>
      <ul className="space-y-2 text-sm text-muted-foreground">
        {agent.points.map((point) => (
          <li key={point} className="rounded-md border bg-card px-3 py-2">
            {point}
          </li>
        ))}
      </ul>
      {agent.slug === "pair-scout" ? <PairScoutPanel /> : null}
      {agent.slug === "dyor" ? <DyorAgentPanel context={dyorContextFromQuery(query)} /> : null}
      {agent.slug === "pair-builder" ? <PairBuilderPanel suggestionId={textQuery(query.suggestion)} proposalId={textQuery(query.proposal)} /> : null}
      <Link
        href={agent.continueTo.href}
        className="inline-flex h-8 items-center rounded-lg bg-white hover:bg-[#E7E9ED] px-3 text-sm text-[#07090D]"
      >
        {agent.continueTo.label}
      </Link>
    </div>
  );
}

function textQuery(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim() ? raw.trim() : null;
}

function TradeCopilotDetail({ agent }: { agent: TradeCopilotAgent }) {
  return (
    <div className="space-y-5">
      <p className="text-sm leading-relaxed text-foreground/90">{agent.explanation}</p>
      <p className="rounded-md border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-[#F8FAFC]">{agent.approvalStatement}</p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <InfoList title="What it will do" items={agent.willDo} />
        <InfoList title="What stays in your control" items={agent.staysInControl} />
      </div>
      <Flow title="Intended future model" steps={agent.futureFlow} />
      <PreviewPanel agent={agent} />
      <p className="text-sm text-muted-foreground">{agent.preview.futureControlsNote}</p>
      <RoadmapCta label={agent.statusLabel} />
      <PaperWorkspace mode="copilot" />
      <p className="text-xs text-muted-foreground">This page does not collect funds or request wallet permissions. The paper panel is a fixture and cannot sign.</p>
    </div>
  );
}

function AutonomousTraderDetail({ agent }: { agent: AutonomousTraderAgent }) {
  return (
    <div className="space-y-5">
      <p className="rounded-md border border-white/15 bg-white/5 px-3 py-2 text-sm">{agent.notEnabledStatement}</p>
      <p className="text-sm leading-relaxed text-foreground/90">{agent.explanation}</p>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">What it is designed for</h2>
        <p className="text-sm text-muted-foreground">{agent.designedFor}</p>
        <p className="text-sm text-foreground/90">{agent.permissionStatement}</p>
        <p className="text-sm text-muted-foreground">{agent.accessStatement}</p>
      </section>
      <InfoList title="Potential future safeguards" items={agent.safeguards} />
      <Flow title="Conceptual future flow" steps={agent.futureFlow} />
      <p className="text-sm text-muted-foreground">
        You will be able to pause or revoke access at any time, including an emergency kill switch. None of those controls are active in V1.
      </p>
      <RoadmapCta label={agent.statusLabel} />
      <PaperWorkspace mode="autopilot" />
      <p className="text-xs text-muted-foreground">This page does not collect funds, create wallet permissions, or request a key. The paper panel is a fixture and cannot sign.</p>
    </div>
  );
}

function InfoList({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <section className="rounded-md border bg-card p-4">
      <h2 className="text-sm font-medium">{title}</h2>
      <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function Flow({ title, steps }: { title: string; steps: readonly string[] }) {
  return (
    <section className="rounded-md border bg-card p-4" aria-label={title}>
      <h2 className="text-sm font-medium">{title}</h2>
      <ol className="mt-3 flex flex-col gap-2">
        {steps.map((step, index) => (
          <li key={step} className="flex items-start gap-2 text-sm">
            <span className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">{index + 1}</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function PreviewPanel({ agent }: { agent: TradeCopilotAgent }) {
  const preview = agent.preview;
  return (
    <section className="rounded-md border border-dashed border-white/15 bg-card p-4" aria-label="Example preview" data-preview="example">
      <p className="kicker text-primary">{preview.label} · Example</p>
      <p className="mt-2 text-xs text-muted-foreground">{preview.disclaimer}</p>
      <p className="mt-4 text-sm font-medium">{preview.title}</p>
      <p className="mt-3 text-[10px] uppercase tracking-wider text-muted-foreground">{preview.suggestionLabel}</p>
      <p className="text-base font-semibold" data-preview-suggestion>
        {preview.suggestion}
      </p>
      <p className="mt-3 text-[10px] uppercase tracking-wider text-muted-foreground">Why</p>
      <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
        {preview.why.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      <dl className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {preview.fields.map(([label, value]) => (
          <div key={label} className="rounded-md border border-white/10 px-3 py-2">
            <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-sm">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function RoadmapCta({ label }: { label: "Coming Soon" | "Coming Later" }) {
  return (
    <button
      type="button"
      disabled
      data-agent-cta={label === "Coming Soon" ? "coming-soon" : "coming-later"}
      className="inline-flex h-9 cursor-not-allowed items-center rounded-lg border border-white/15 bg-white/[0.04] px-3 text-sm text-[#A0A6AF]"
    >
      {label}
    </button>
  );
}
