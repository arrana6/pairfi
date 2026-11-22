"use client";

import Link from "next/link";
import { TerminalAgents } from "@/components/terminal/terminal-agents";
import { NATIVE_HOME_HREF, TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";

/**
 * Product home: Terminal overview + agent feed.
 * Does not mix Discovery (4663) and Native Launchpad (46630) market rows on one board.
 * Live pool screener lives at TERMINAL_HOME_HREF (/discovery).
 */
export function HomeView() {
  return (
    <div className="mx-auto w-full max-w-[var(--pf-shell-max,1400px)] space-y-8 px-3 py-6 md:px-4">
      <section className="space-y-4" aria-label="Terminal overview">
        <div>
          <p className="kicker text-primary">PairFi Terminal</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">Agentic market intelligence</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Discover Robinhood Chain markets, run observe-only agents, and investigate evidence. The Native Launchpad
            (token creation, bonding curves, graduation) is a separate product experience on chain 46630.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link
            href={TERMINAL_HOME_HREF}
            className="inline-flex items-center rounded-md border border-primary/40 bg-white/5 px-3 py-2 text-sm font-medium hover:border-primary/60"
          >
            Open Discovery Terminal
          </Link>
          <Link
            href="/agents"
            className="inline-flex items-center rounded-md border px-3 py-2 text-sm hover:border-primary/40"
          >
            Open Agents
          </Link>
          <Link
            href={NATIVE_HOME_HREF}
            className="inline-flex items-center rounded-md border px-3 py-2 text-sm text-muted-foreground hover:border-primary/40 hover:text-foreground"
          >
            Native Launchpad
          </Link>
        </div>
        <p className="text-xs text-muted-foreground" role="note">
          Discovery (4663) and Native (46630) never share one market board. Use the market source switch in the header
          to move between them.
        </p>
      </section>
      <TerminalAgents />
    </div>
  );
}
