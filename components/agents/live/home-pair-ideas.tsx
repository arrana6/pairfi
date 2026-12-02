"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { dyorHref } from "@/lib/agents/live/dyor/context";
import type { AgentSuggestion } from "@/lib/agents/live/types";

type Feed = { available: boolean; reason: string | null; suggestions: AgentSuggestion[] };

export function HomePairIdeas() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancel = false;
    fetch("/api/agents/suggestions?limit=3")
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
  }, []);

  return (
    <section className="space-y-3" aria-label="AI Pair Ideas">
      <div>
        <h2 className="text-lg font-semibold">AI Pair Ideas</h2>
        <p className="text-sm text-muted-foreground">A few Pair Scout ideas from indexed DEXOMO activity.</p>
      </div>
      {failed || (feed && !feed.available) ? <p className="text-sm text-muted-foreground">Pair ideas are unavailable. Markets are unchanged.</p> : null}
      {!feed && !failed ? <p className="text-sm text-muted-foreground">Loading pair ideas…</p> : null}
      <div className="grid gap-3 md:grid-cols-3">
        {feed?.available ? feed.suggestions.slice(0, 3).map((suggestion) => (
          <article key={suggestion.id} className="rounded-md border bg-card p-4">
            <p className="font-semibold">{suggestion.baseSymbol}/{suggestion.quoteSymbol}</p>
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
