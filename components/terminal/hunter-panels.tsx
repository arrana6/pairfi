"use client";

import Link from "next/link";
import type { DiscoveryFreshness, DiscoveryTerminalWindows } from "@/lib/discovery/terminal-metrics";
import { AGENT_TEMPLATES } from "@/lib/agents/definitions/templates";
import type { TemplateId } from "@/lib/agents/definitions/types";
import { newLaunchFilterCreateHref } from "@/lib/agents/new-launch-filter";
import { poolWatcherCreateHref } from "@/lib/agents/pool-watcher";
import { discoveryMarketHref, type MarketRef } from "@/lib/terminal/market-ref";

const HUNTER_IDS = [
  "new-launch-hunter",
  "whale-watcher",
  "momentum-scout",
  "rwa-scout",
  "pair-hunter",
] as const satisfies readonly TemplateId[];

const HUNTER_HINT: Record<(typeof HUNTER_IDS)[number], string> = {
  "new-launch-hunter": "New Launch Filter uses the New Launch Hunter filters on this pool. It is not the browser Watchlist and not Pool Watcher. It does not cover a bonding-curve venue.",
  "whale-watcher": "Attach a watch for unusual wallet flow around this market’s base asset.",
  "momentum-scout": "Pool Watcher uses the Momentum Scout engine on this market. It is not the browser Watchlist.",
  "rwa-scout": "Classify and monitor RWA/tokenized-stock signals for this Discovery market.",
  "pair-hunter": "Check whether this asset still needs a DEXOMO-native market (propose only — execute locked).",
};

function windowLine(windows: DiscoveryTerminalWindows | undefined): string {
  if (!windows) return "Terminal windows unavailable for this market.";
  const m5 = windows.m5?.coverage ?? "unavailable";
  const h1 = windows.h1?.coverage ?? "unavailable";
  return `5m coverage: ${m5}. 1h coverage: ${h1}.`;
}

function freshnessLine(freshness: DiscoveryFreshness | undefined): string {
  if (!freshness) return "Freshness unavailable.";
  if (freshness.lastSwapAt) return `Last indexed swap: ${freshness.lastSwapAt}.`;
  if (freshness.metricsAsOf) return `Metrics as of: ${freshness.metricsAsOf}.`;
  return "Freshness present but no swap/metrics anchor.";
}

/** Template deep-link that carries Discovery market context without inventing a scope attachment. */
function hunterCreateHref(input: {
  templateId: string;
  marketKey: string;
  asset?: string | null;
  quote?: string | null;
  pairLabel?: string | null;
}): string {
  const params = new URLSearchParams({ marketKey: input.marketKey });
  if (input.asset) params.set("asset", input.asset);
  if (input.quote) params.set("quote", input.quote);
  if (input.pairLabel) params.set("pair", input.pairLabel);
  const qs = params.toString();
  return `/agents/create?template=${encodeURIComponent(input.templateId)}${qs ? `&${qs}` : ""}`;
}

/**
 * Layer 2 hunter panels inside IntelligenceSlot.
 * Read-only CTAs: open create flow with template preselected; deep-link this Discovery market.
 * Does not open Discovery DB. Execute remains locked.
 */
export function HunterPanels({
  market,
  windows,
  freshness,
  poolWatcher,
  surface = "host",
}: {
  market: MarketRef;
  windows?: DiscoveryTerminalWindows;
  freshness?: DiscoveryFreshness;
  poolWatcher?: { asset: string; quoteAsset: string | null; pairLabel: string; window: string } | null;
  surface?: "host" | "terminal";
}) {
  const marketHref = discoveryMarketHref(market);
  const hunters = AGENT_TEMPLATES.filter((t) => (HUNTER_IDS as readonly string[]).includes(t.id));
  const poolWatcherHref = poolWatcherCreateHref({
    marketKey: market.marketKey,
    asset: poolWatcher?.asset,
    quote: poolWatcher?.quoteAsset,
    pairLabel: poolWatcher?.pairLabel,
    window: poolWatcher?.window,
  });
  const launchHref = newLaunchFilterCreateHref({
    marketKey: market.marketKey,
    asset: poolWatcher?.asset,
    quote: poolWatcher?.quoteAsset,
    pairLabel: poolWatcher?.pairLabel,
  });

  return (
    <section
      className={surface === "terminal" ? "min-w-0 space-y-3 border border-pf-line bg-pf-ink-1 p-3" : "min-w-0 space-y-3 rounded-xl border bg-card p-4"}
      aria-labelledby="hunter-panels-title"
      data-hunter-panels="true"
      data-market-key={market.marketKey}
    >
      <div>
        <h2 id="hunter-panels-title" className={surface === "terminal" ? "pf-t-sm m-0 font-semibold text-pf-fg-1" : "text-sm font-semibold tracking-tight"}>
          Market hunters
        </h2>
        <p className={surface === "terminal" ? "pf-t-sm m-0 mt-1 text-pf-fg-3" : "mt-1 text-sm text-muted-foreground"}>
          Attach a template agent to this Discovery market. Agents observe via APIs, show evidence, and never
          execute trades from this panel.
        </p>
        <p className={surface === "terminal" ? "pf-t-xs m-0 mt-2 text-pf-fg-3" : "mt-2 text-xs text-muted-foreground"} data-hunter-windows>
          {windowLine(windows)}
        </p>
        <p className={surface === "terminal" ? "pf-t-xs m-0 text-pf-fg-3" : "text-xs text-muted-foreground"} data-hunter-freshness>
          {freshnessLine(freshness)}
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {hunters.map((hunter) => {
          const poolWatcherCard = hunter.id === "momentum-scout";
          const launchCard = hunter.id === "new-launch-hunter";
          const createHref = poolWatcherCard
            ? poolWatcherHref
            : launchCard
              ? launchHref
              : hunterCreateHref({
                  templateId: hunter.id,
                  marketKey: market.marketKey,
                  asset: poolWatcher?.asset,
                  quote: poolWatcher?.quoteAsset,
                  pairLabel: poolWatcher?.pairLabel,
                });
          const title = poolWatcherCard ? "Pool Watcher" : launchCard ? "New Launch Filter" : hunter.title;
          return (
            <li
              key={hunter.id}
              className={surface === "terminal" ? "min-w-0 border border-pf-line p-3" : "min-w-0 rounded-md border p-3"}
              data-hunter-panel={hunter.id}
            >
              <p className={surface === "terminal" ? "pf-t-sm m-0 font-medium text-pf-fg-1" : "text-sm font-medium"}>{title}</p>
              <p className={surface === "terminal" ? "pf-t-xs m-0 mt-1 text-pf-fg-3" : "mt-1 text-xs text-muted-foreground"}>{HUNTER_HINT[hunter.id as (typeof HUNTER_IDS)[number]]}</p>
              <p className={surface === "terminal" ? "pf-t-xs m-0 mt-1 text-pf-fg-3" : "mt-1 text-xs text-muted-foreground"}>{hunter.description}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href={createHref}
                  className={surface === "terminal" ? "inline-flex h-11 items-center rounded-[var(--pf-radius)] border border-pf-line px-2.5 pf-t-xs font-medium text-pf-accent" : "inline-flex h-8 items-center rounded-lg border px-2.5 text-xs font-medium text-primary hover:border-primary/40"}
                  data-hunter-create={hunter.id}
                >
                  {poolWatcherCard ? "Create Pool Watcher" : launchCard ? "Create New Launch Filter" : `Create ${hunter.title}`}
                </Link>
                <Link
                  href={marketHref}
                  className={surface === "terminal" ? "inline-flex h-11 items-center rounded-[var(--pf-radius)] border border-pf-line px-2.5 pf-t-xs text-pf-fg-3" : "inline-flex h-8 items-center rounded-lg border px-2.5 text-xs text-muted-foreground hover:border-primary/30"}
                  data-hunter-market={hunter.id}
                >
                  This market
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
      <p className={surface === "terminal" ? "pf-t-xs m-0 text-pf-fg-3" : "text-xs text-muted-foreground"}>
        Fleet management lives in{" "}
        <Link href="/agents" className={surface === "terminal" ? "text-pf-accent underline-offset-2 hover:underline" : "text-primary underline-offset-2 hover:underline"}>
          Agentic Terminal
        </Link>
        . Pair Graph and Pair Passport stay unavailable until their data services connect.
      </p>
    </section>
  );
}
