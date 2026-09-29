"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { dyorHref } from "@/lib/agents/live/dyor/context";
import type { AgentSuggestion } from "@/lib/agents/live/types";

type Feed = {
  available: boolean;
  reason: string | null;
  notes: string[];
  suggestions: AgentSuggestion[];
};

export function PairScoutPanel({ initial }: { initial?: Feed | null }) {
  const [feed, setFeed] = useState<Feed | null>(initial ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (initial) return;
    let cancel = false;
    fetch("/api/agents/suggestions")
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        return (await response.json()) as Feed;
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
  }, [initial]);

  if (failed) {
    return <Notice>Pair Scout is unavailable. PairFi markets stay usable.</Notice>;
  }
  if (!feed) return <Notice>Loading Pair Scout suggestions…</Notice>;
  if (!feed.available) return <Notice>{feed.reason ?? "Pair Scout is unavailable."}</Notice>;

  return (
    <section className="space-y-3" aria-label="Pair Scout suggestions" data-agent-live="pair-scout">
      <p className="text-sm text-muted-foreground">
        Suggestions come from indexed PairFi activity. Pair Scout does not create pairs or sign transactions.
      </p>
      {feed.notes.map((note) => (
        <p key={note} className="text-xs text-amber-200">{note}</p>
      ))}
      {feed.suggestions.length === 0 ? <Notice>No suggestion. Pair Scout will not invent a pair without indexed activity and a healthy quote.</Notice> : null}
      <div className="space-y-3">
        {feed.suggestions.map((suggestion) => (
          <SuggestionCard key={suggestion.id} suggestion={suggestion} />
        ))}
      </div>
    </section>
  );
}

export function SuggestionCard({ suggestion, compact = false }: { suggestion: AgentSuggestion; compact?: boolean }) {
  const eligible = suggestion.eligibility === "Eligible now" && suggestion.status !== "EXPIRED" && suggestion.status !== "NOT_ELIGIBLE";
  return (
    <article className="rounded-md border bg-card p-4" data-suggestion-id={suggestion.id} data-suggestion-status={suggestion.status}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Suggested pair</p>
          <h3 className="text-lg font-semibold">{suggestion.baseSymbol}/{suggestion.quoteSymbol}</h3>
        </div>
        <p className="text-sm">{suggestion.confidenceLabel} · {suggestion.confidence}</p>
      </div>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <Field label="Base token" value={suggestion.baseSymbol} />
        <Field label="Quote" value={suggestion.quoteSymbol} />
        <Field label="Eligibility" value={suggestion.eligibility} />
        <Field label="Status" value={suggestion.status} />
        {!compact ? <Field label="Updated" value={suggestion.createdAt} /> : null}
        {!compact ? <Field label="Expiry" value={suggestion.expiresAt} /> : null}
      </dl>
      <div className="mt-3">
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Why this pair</p>
        <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
          {suggestion.rationale.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </div>
      {suggestion.eligibilityReason ? <p className="mt-2 text-sm text-amber-200">{suggestion.eligibilityReason}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Link className="text-sm text-primary hover:underline" href={dyorHref({ baseToken: suggestion.baseToken, quoteAsset: suggestion.quoteAsset, pairId: suggestion.pairId })}>Run DYOR</Link>
        <Link className="text-sm text-primary hover:underline" href={`/agents/pair-builder?suggestion=${encodeURIComponent(suggestion.id)}`}>Review in Pair Builder</Link>
        {eligible ? (
          <Link className="text-sm text-primary hover:underline" href={`/create-pair?base=${suggestion.baseToken}&quote=${suggestion.quoteAsset}`}>Create Pair</Link>
        ) : (
          <span className="text-sm text-muted-foreground" data-create-pair="disabled">Create Pair unavailable</span>
        )}
      </div>
    </article>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="break-all">{value}</dd>
    </div>
  );
}

function Notice({ children }: { children: string }) {
  return <p className="rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">{children}</p>;
}
