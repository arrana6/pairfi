"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { dyorHref } from "@/lib/agents/live/dyor/context";
import { unreadPairSymbol, type AgentSuggestion } from "@/lib/agents/live/types";
import { readAgentErrorResponse } from "@/lib/agents/visible-error";

type Feed = { available: boolean; reason: string | null; suggestions: AgentSuggestion[] };

export function HomePairIdeas() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    fetch("/api/agents/suggestions?limit=3")
      .then(async (response) => {
        if (!response.ok) throw new Error(await readAgentErrorResponse(response, "Pair ideas are unavailable."));
        return (await response.json()) as Feed;
      })
      .then((body) => {
        if (!cancel) setFeed(body);
      })
      .catch((error: unknown) => {
        if (!cancel) setFailed(error instanceof Error ? error.message : "Pair ideas are unavailable.");
      });
    return () => {
      cancel = true;
    };
  }, []);

  const unavailable = failed ?? (feed && !feed.available ? (feed.reason ?? "Pair Scout is unavailable.") : null);

  return (
    <section className="space-y-3" aria-label="AI Pair Ideas">
      <div>
        <h2 className="text-lg font-semibold">AI Pair Ideas</h2>
        <p className="text-sm text-muted-foreground">A few Pair Scout ideas from indexed DEXOMO activity.</p>
      </div>
      {unavailable ? <p className="text-sm text-muted-foreground">{`No data available. ${unavailable} Markets are unchanged. No ideas are invented.`}</p> : null}
      {!feed && !failed ? <p className="text-sm text-muted-foreground">Loading pair ideas…</p> : null}
      {feed?.available && feed.suggestions.length === 0 ? (
        <p className="text-sm text-muted-foreground">Data scanned, no opportunity matched. Pair Scout will not invent a pair.</p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        {feed?.available ? feed.suggestions.slice(0, 3).map((suggestion) => (
          <article key={suggestion.id} className="rounded-md border bg-card p-4">
            <p className="font-semibold">{unreadPairSymbol(suggestion.baseSymbol)}/{unreadPairSymbol(suggestion.quoteSymbol)}</p>
            <p className="mt-1 text-xs uppercase tracking-wider text-muted-foreground">Potential secondary pair</p>
            <p className="mt-1 text-xs text-muted-foreground">{suggestion.confidenceLabel} confidence</p>
            <p className="mt-2 text-sm text-muted-foreground">{suggestion.rationale[0] ?? suggestion.eligibility}</p>
            <div className="mt-3 flex gap-3 text-sm">
              <Link className="text-primary hover:underline" href={`/agents/pair-scout`}>View</Link>
              <Link className="text-primary hover:underline" href={dyorHref({ baseToken: suggestion.baseToken, quoteAsset: suggestion.quoteAsset, pairId: suggestion.pairId })}>Run DYOR</Link>
            </div>
          </article>
        )) : null}
      </div>
    </section>
  );
}
