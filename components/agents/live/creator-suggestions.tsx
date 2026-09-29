"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { dyorHref } from "@/lib/agents/live/dyor/context";
import type { AgentSuggestion } from "@/lib/agents/live/types";

type Feed = { available: boolean; reason: string | null; suggestions: AgentSuggestion[] };

export function CreatorSuggestions({ wallet }: { wallet: string }) {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancel = false;
    fetch(`/api/agents/suggestions?creator=${wallet}`)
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
  }, [wallet]);

  return (
    <section className="space-y-3" aria-label="PairFi AI Suggestions">
      <h2 className="text-lg font-semibold">PairFi AI Suggestions</h2>
      {failed || (feed && !feed.available) ? <p className="text-sm text-muted-foreground">Suggestions are unavailable. Your launches are unchanged.</p> : null}
      {!feed && !failed ? <p className="text-sm text-muted-foreground">Loading suggestions for your tokens…</p> : null}
      {feed?.available && feed.suggestions.length === 0 ? <p className="text-sm text-muted-foreground">No Pair Scout suggestion for your tokens right now.</p> : null}
      <div className="space-y-3">
        {feed?.available ? feed.suggestions.map((suggestion) => {
          const ready = suggestion.eligibility === "Eligible now" && suggestion.status !== "EXPIRED" && suggestion.status !== "NOT_ELIGIBLE";
          return (
            <article key={suggestion.id} className="rounded-md border bg-card p-4">
              <p className="font-semibold">{suggestion.baseSymbol} / {suggestion.quoteSymbol}</p>
              <p className="text-sm text-muted-foreground">Suggested by Pair Scout</p>
              <p className="mt-2 text-sm">Primary: {suggestion.eligibility === "Eligible now" ? "Graduated" : "Not graduated"}</p>
              <p className="text-sm">Eligibility: {ready ? "Ready" : suggestion.eligibilityReason ?? "Waiting for primary graduation"}</p>
              <div className="mt-3 flex flex-wrap gap-3 text-sm">
                <Link className="text-primary hover:underline" href={dyorHref({ baseToken: suggestion.baseToken, quoteAsset: suggestion.quoteAsset, pairId: suggestion.pairId })}>Run DYOR</Link>
                <Link className="text-primary hover:underline" href={`/agents/pair-builder?suggestion=${encodeURIComponent(suggestion.id)}`}>Review Pair</Link>
                {ready ? null : <span className="text-muted-foreground">Waiting for primary graduation</span>}
              </div>
            </article>
          );
        }) : null}
      </div>
    </section>
  );
}
