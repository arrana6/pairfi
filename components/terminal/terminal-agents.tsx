"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SuggestionCard } from "@/components/agents/live/pair-scout-panel";
import { useWalletSession } from "@/components/wallet/session";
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
  const session = useWalletSession();
  const ownerId = session?.authenticated ? session.ownerId : null;
  const [personal, setPersonal] = useState<{ ownerId: string; data: MyAgents | null; failed: boolean } | null>(null);
  const mine = personal?.ownerId === ownerId ? personal?.data : null;
  const mineFailed = personal?.ownerId === ownerId && personal?.failed;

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
    return () => { cancel = true; };
  }, []);

  useEffect(() => {
    if (!ownerId) return;
    let cancel = false;
    fetch("/api/agents/my", { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        return (await response.json()) as MyAgents;
      })
      .then((body) => {
        if (!cancel) setPersonal({ ownerId, data: body, failed: false });
      })
      .catch(() => {
        if (!cancel) setPersonal({ ownerId, data: null, failed: true });
      });
    return () => {
      cancel = true;
    };
  }, [ownerId]);

  return (
    <section className="space-y-4" aria-label="Terminal agents">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Agents</h2>
          <p className="text-sm text-muted-foreground">Pair Scout suggestions and your agent activity. No new strategy is created from this board.</p>
        </div>
        <Link href="/agents" className="text-sm text-primary">Open Agents</Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <h3 className="text-sm font-medium">Pair Scout</h3>
          {suggestionsFailed || (suggestions && !suggestions.available) ? <p className="text-sm text-muted-foreground">No data available. Pair Scout is unavailable.</p> : null}
          {!suggestions && !suggestionsFailed ? <p className="text-sm text-muted-foreground">Loading Pair Scout suggestions…</p> : null}
          {suggestions?.available && suggestions.suggestions.length === 0 ? <p className="text-sm text-muted-foreground">Data scanned, no opportunity matched. Pair Scout will not invent a pair.</p> : null}
          {suggestions?.available ? suggestions.suggestions.slice(0, 3).map((suggestion) => (
            <SuggestionCard key={suggestion.id} suggestion={suggestion} compact />
          )) : null}
        </div>
        <div className="space-y-3">
          <h3 className="text-sm font-medium">My Agents</h3>
          <PersonalAccess ownerId={mine?.ownerId ?? ownerId} title="My Agents" body="Sign in to see agents saved for your account.">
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
