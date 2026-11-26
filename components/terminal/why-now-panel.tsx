"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { dyorHref } from "@/lib/agents/live/dyor/context";
import type { DiscoveryFreshness, DiscoveryTerminalWindows } from "@/lib/discovery/terminal-metrics";
import { describeTerminalWhyNow, intelligenceQuery, readWhyNow, type WhyNowModel } from "@/lib/terminal/why-now";

export function WhyNowPanel({
  chainId,
  asset,
  quoteAsset,
  pairId,
  researchHref,
  walletsHref,
  venueId = null,
  poolId = null,
  windows,
  freshness,
  groundInTerminalWindows = false,
  launchHref = "#hunter-panels-title",
}: {
  chainId: number;
  asset: string;
  quoteAsset: string | null;
  pairId: string | null;
  researchHref: string;
  walletsHref: string;
  venueId?: string | null;
  poolId?: string | null;
  windows?: DiscoveryTerminalWindows;
  freshness?: DiscoveryFreshness;
  /** Discovery market pages pass this so a missing report cannot fill in momentum. */
  groundInTerminalWindows?: boolean;
  /** Market-wide launch scanners live on Discovery, not on the token chart. */
  launchHref?: string;
}) {
  const [model, setModel] = useState<WhyNowModel | null>(null);
  const [failed, setFailed] = useState(false);
  const terminal = groundInTerminalWindows ? describeTerminalWhyNow(windows, freshness) : null;

  useEffect(() => {
    if (groundInTerminalWindows) return;
    const controller = new AbortController();
    const query = intelligenceQuery({ venueId, poolId });
    fetch(`/api/intelligence/${chainId}/${asset}${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        return response.json();
      })
      .then((body) => {
        if (!controller.signal.aborted) setModel(readWhyNow(body));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        setFailed(true);
      });
    return () => controller.abort();
  }, [chainId, asset, venueId, poolId, groundInTerminalWindows]);

  const view = terminal ?? (failed ? readWhyNow(null) : model);
  return (
    <section id="why-now" className="min-w-0 space-y-4 rounded-xl border bg-card p-4" aria-labelledby="why-now-title" data-why-now={view?.status ?? "loading"} data-why-now-source={groundInTerminalWindows ? "terminal" : "report"}>
      <div>
        <h2 id="why-now-title" className="text-sm font-semibold tracking-tight">Why Now</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {groundInTerminalWindows
            ? view?.status === "partial"
              ? "Window coverage only. Not a trade signal."
              : "Observations from the same terminal windows this page shows. This panel does not recommend a trade."
            : "Observations from the intelligence report. This panel does not recommend a trade."}
        </p>
      </div>
      {!view ? (
        <p className="text-sm text-muted-foreground">Loading the latest report…</p>
      ) : groundInTerminalWindows && view.status === "partial" ? (
        <p className="text-sm text-muted-foreground">{[...view.whatHappened, ...view.whyItMatters].join(" ")}</p>
      ) : (
        <WhyNowBody model={view} />
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap" aria-label="Actions">
        <a className={actionClass} href="#market-watch" title="Pool Watcher is an agent. It is not the browser Watchlist.">Pool Watcher</a>
        {venueId && poolId ? <Link className={actionClass} href="/discovery/watchlist">Watchlist</Link> : null}
        {venueId && poolId ? <a className={actionClass} href={launchHref} title="New Launch Filter is an agent. It is not Pool Watcher and not the browser Watchlist.">New Launch Filter</a> : null}
        <Link className={actionClass} href={researchHref}>Research</Link>
        <Link className={actionClass} href={venueId && poolId ? "#ask-pairfi" : dyorHref({ baseToken: asset, quoteAsset, pairId })}>{venueId && poolId ? "Ask / DYOR" : "Open DYOR"}</Link>
        {!walletsHref.includes("/graph") && !walletsHref.includes("/passport") ? <Link className={actionClass} href={walletsHref}>View Wallets</Link> : <span className="text-sm text-muted-foreground">Wallet graph unavailable until its data service is connected.</span>}
        <a className={actionClass} href="#why-now-social">View Social</a>
        <Link className={actionClass} href="/agents/pair-builder">Propose Pair</Link>
      </div>
    </section>
  );
}

function WhyNowBody({ model }: { model: WhyNowModel }) {
  return (
    <div className="space-y-4 text-sm">
      <Block title="What happened" lines={model.whatHappened} />
      <Block title="Why it matters" lines={model.whyItMatters} />
      <section>
        <h3 className="text-xs uppercase tracking-wider text-muted-foreground">Evidence</h3>
        {model.evidence.length === 0 ? <p className="mt-1 text-muted-foreground">{model.evidenceNote}</p> : null}
        <ul className="mt-1 space-y-2">
          {model.evidence.map((item) => (
            <li key={`${item.source}:${item.fact}`} className="break-words">
              <span className="text-muted-foreground">{item.source}. </span>
              {item.fact}
            </li>
          ))}
        </ul>
        {model.evidence.length > 0 && model.evidenceNote ? <p className="mt-1 text-muted-foreground">{model.evidenceNote}</p> : null}
      </section>
      <Block title="Confidence" lines={[model.confidence]} />
      <Block title="Risks" lines={model.risks} />
      <Block title="Invalidation" lines={model.invalidation} />
      <section id="why-now-wallets">
        <h3 className="text-xs uppercase tracking-wider text-muted-foreground">Wallets</h3>
        <p className="mt-1 break-words">{model.wallets}</p>
      </section>
      <section id="why-now-social">
        <h3 className="text-xs uppercase tracking-wider text-muted-foreground">Social</h3>
        <p className="mt-1 break-words">{model.social}</p>
      </section>
    </div>
  );
}

function Block({ title, lines }: { title: string; lines: string[] }) {
  return (
    <section>
      <h3 className="text-xs uppercase tracking-wider text-muted-foreground">{title}</h3>
      <ul className="mt-1 space-y-1">
        {lines.map((line) => (
          <li key={line} className="break-words">{line}</li>
        ))}
      </ul>
    </section>
  );
}

const actionClass = "inline-flex h-10 w-full items-center justify-center rounded-lg border px-3 text-sm sm:w-auto";
