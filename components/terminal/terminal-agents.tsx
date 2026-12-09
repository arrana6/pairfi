"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AgentCapabilities } from "@/components/home/agent-capabilities";
import { SuggestionCard } from "@/components/agents/live/pair-scout-panel";
import { PersonalAccess } from "@/components/terminal/personal-access";
import type { AgentSuggestion } from "@/lib/agents/live/types";

type SuggestionFeed = { available: boolean; reason: string | null; suggestions: AgentSuggestion[] };
type MyAgentCard = {
  id: string;
  name: string;
  stateLabel: string;
  lastRunLabel: string;
  latestResult: string;
  scanSummary: string;
};
type MyAgents = { ownerId: string | null; agents: MyAgentCard[] };

export function TerminalAgents() {
  const [suggestions, setSuggestions] = useState<SuggestionFeed | null>(null);
  const [suggestionsFailed, setSuggestionsFailed] = useState(false);
  const [mine, setMine] = useState<MyAgents | null>(null);
  const [mineFailed, setMineFailed] = useState(false);

  useEffect(() => {
    let cancel = false;
    fetch("/api/agents/suggestions?limit=3")
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        return (await response.json()) as SuggestionFeed;
      })
      .then((body) => {
        if (!cancel) setSuggestions(body);
      })
      .catch(() => {
        if (!cancel) setSuggestionsFailed(true);
      });
    fetch("/api/agents/my", { credentials: "include" })
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        return (await response.json()) as MyAgents;
      })
      .then((body) => {
        if (!cancel) setMine(body);
      })
      .catch(() => {
        if (!cancel) setMineFailed(true);
      });
    return () => {
      cancel = true;
    };
  }, []);

  return (
    <section id="agents" className="min-w-0 scroll-mt-20 space-y-2" aria-label="Terminal agents">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="text-base font-semibold tracking-tight text-[#F8FAFC]">Agents &amp; scanners</h2>
          <p className="truncate text-[11px] text-muted-foreground">Saved scans read Discovery and flag matches to your inbox only when the agents worker is enabled. Never sign or trade.</p>
        </div>
        <div className="flex items-center gap-1.5">
          <Link href="/agents" className="inline-flex min-h-9 items-center rounded-md border border-[#282D35] bg-[#20242B] px-2.5 text-xs text-[#F8FAFC] transition-colors duration-150 hover:bg-[#1B1F26] motion-reduce:transition-none">All agents</Link>
          <Link href="/agents/create" className="inline-flex min-h-9 items-center rounded-md bg-white px-2.5 text-xs font-medium text-[#07090D] transition-colors duration-150 hover:bg-[#E7E9ED] active:bg-[#D8DCE2] motion-reduce:transition-none">Create agent</Link>
        </div>
      </div>

      <div className="grid min-w-0 gap-3 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-1">
          <AgentCapabilities />
          <div className="mt-2 flex flex-col gap-1 text-sm">
            <Link href="/agents/trade-copilot" className="text-primary">Paper copilot</Link>
            <Link href="/agents/autonomous-trader" className="text-primary">Paper auto pilot</Link>
          </div>
        </div>
        <div className="min-w-0 space-y-2">
          <h3 className="text-xs font-medium text-[#A0A6AF]">Pair Scout · latest</h3>
          {suggestionsFailed || (suggestions && !suggestions.available) ? <p className="text-sm text-muted-foreground">No data available. Pair Scout is unavailable.</p> : null}
          {!suggestions && !suggestionsFailed ? <p className="text-sm text-muted-foreground">Loading Pair Scout suggestions…</p> : null}
          {suggestions?.available && suggestions.suggestions.length === 0 ? <p className="text-sm text-muted-foreground">Data scanned, no opportunity matched. Pair Scout will not invent a pair.</p> : null}
          {suggestions?.available ? suggestions.suggestions.slice(0, 3).map((suggestion) => (
            <SuggestionCard key={suggestion.id} suggestion={suggestion} compact />
          )) : null}
        </div>
        <div className="min-w-0 space-y-2">
          <h3 className="text-xs font-medium text-[#A0A6AF]">My agents</h3>
          <PersonalAccess title="My Agents" body="Sign in to see agents saved for your account.">
          {mineFailed ? <p className="text-sm text-muted-foreground">No data available. Your agents could not be loaded.</p> : null}
          {!mine && !mineFailed ? <p className="text-sm text-muted-foreground">Loading your agents…</p> : null}
          {mine && !mine.ownerId ? <p className="text-sm text-muted-foreground">Sign in to load agents for your account.</p> : null}
          {mine?.ownerId && mine.agents.length === 0 ? <p className="text-sm text-muted-foreground">No agents yet. <Link href="/agents/create" className="text-primary">Create agent</Link></p> : null}
          {mine?.agents.slice(0, 3).map((agent) => (
            <article key={agent.id} className="rounded-md border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">{agent.name}</p>
                <p className="text-xs text-muted-foreground">{agent.stateLabel}</p>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">Last run: {agent.lastRunLabel}</p>
              <p className="mt-1 text-sm">{agent.latestResult}</p>
              <p className="mt-1 text-xs text-muted-foreground">{agent.scanSummary}</p>
              <Link href={`/agents/my/${agent.id}`} className="mt-2 inline-block text-sm text-primary">Open activity</Link>
            </article>
          ))}
          </PersonalAccess>
        </div>
      </div>
    </section>
  );
}
