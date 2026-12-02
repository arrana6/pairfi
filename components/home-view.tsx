"use client";

import { TerminalAgents } from "@/components/terminal/terminal-agents";
import { TerminalBoard } from "@/components/terminal/terminal-board";
import { BRAND_HEADLINE, BRAND_TAGLINE } from "@/lib/brand";

export function HomeView() {
  return (
    <div className="-mt-2 space-y-4 pb-16 lg:pb-0">
      <header className="px-0.5">
        <h1 className="text-base font-semibold leading-tight tracking-tight sm:text-lg">{BRAND_HEADLINE}</h1>
        <p className="mt-0.5 max-w-3xl text-xs leading-snug text-muted-foreground">{BRAND_TAGLINE}</p>
      </header>
      <TerminalBoard />
      <TerminalAgents />
    </div>
  );
}
