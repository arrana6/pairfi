"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { dyorHref } from "@/lib/agents/live/dyor/context";
import { unreadPairSymbol, type AgentSuggestion } from "@/lib/agents/live/types";
import { readAgentErrorResponse } from "@/lib/agents/visible-error";

type Feed = {
  available: boolean;
  reason: string | null;
  notes: string[];
  suggestions: AgentSuggestion[];
};

export function PairScoutPanel({ initial }: { initial?: Feed | null }) {
  const [feed, setFeed] = useState<Feed | null>(initial ?? null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (initial) return;
    let cancel = false;
    fetch("/api/agents/suggestions")
      .then(async (response) => {
        if (!response.ok) throw new Error(await readAgentErrorResponse(response, "Pair Scout is unavailable."));
        return (await response.json()) as Feed;
      })
      .then((body) => {
        if (!cancel) setFeed(body);
      })
      .catch((error: unknown) => {
        if (!cancel) setFailed(error instanceof Error ? error.message : "Pair Scout is unavailable.");
      });
    return () => {
      cancel = true;
    };
  }, [initial]);

  if (failed) {
    return <Notice>{`${failed} DEXOMO markets stay usable. No suggestions are invented.`}</Notice>;
  }
  if (!feed) return <Notice>Loading Pair Scout suggestions…</Notice>;
  if (!feed.available) return <Notice>{`No data available. ${feed.reason ?? "Pair Scout is unavailable."}`}</Notice>;

  return (
    <section className="space-y-3" aria-label="Pair Scout suggestions" data-agent-live="pair-scout">
      <p className="text-sm text-muted-foreground">
        Suggestions come from indexed DEXOMO activity. Pair Scout does not create pairs or sign transactions.
      </p>
      {feed.notes.map((note) => (
        <p key={note} className="text-xs text-amber-200">{note}</p>
      ))}
      {feed.suggestions.length === 0 ? <Notice>Data scanned, no opportunity matched. Pair Scout will not invent a pair without indexed activity and a healthy quote.</Notice> : null}
      <div className="space-y-3">
        {feed.suggestions.map((suggestion) => (
          <SuggestionCard key={suggestion.id} suggestion={suggestion} />
        ))}
      </div>
    </section>
  );
}

export function SuggestionCard({ suggestion, compact = false }: { suggestion: AgentSuggestion; compact?: boolean }) {
  return (
    <article className="rounded-md border bg-card p-4" data-suggestion-id={suggestion.id} data-suggestion-status={suggestion.status}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Potential secondary pair</p>
          <h3 className="text-lg font-semibold">{unreadPairSymbol(suggestion.baseSymbol)}/{unreadPairSymbol(suggestion.quoteSymbol)}</h3>
        </div>
        <p className="text-sm">{confidenceLabel(suggestion.confidenceLabel)} · {suggestion.confidence}</p>
      </div>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <Field label="Base token" value={unreadPairSymbol(suggestion.baseSymbol)} />
        <Field label="Quote" value={unreadPairSymbol(suggestion.quoteSymbol)} />
        <Field label="Eligibility" value={suggestion.eligibility} />
        <Field label="Status" value={suggestionStatusLabel(suggestion.status)} />
        {!compact ? <Field label="Updated" value={formatObservedAt(suggestion.createdAt)} /> : null}
        {!compact ? <Field label="Expiry" value={formatObservedAt(suggestion.expiresAt)} /> : null}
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

const SUGGESTION_STATUS_LABELS: Record<string, string> = {
  SUGGESTED: "Suggested",
  REVIEWING: "Reviewing",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  EXPIRED: "Expired",
  NOT_ELIGIBLE: "Not eligible",
  AWAITING_CREATOR: "Awaiting creator",
  CREATED: "Created",
};

function suggestionStatusLabel(status: string): string {
  return SUGGESTION_STATUS_LABELS[status] ?? status.replaceAll("_", " ").toLowerCase().replace(/^\w/, (char) => char.toUpperCase());
}

function confidenceLabel(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatObservedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date) + " UTC";
}
