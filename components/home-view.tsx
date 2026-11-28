"use client";

import { TerminalAgents } from "@/components/terminal/terminal-agents";
import { TerminalBoard } from "@/components/terminal/terminal-board";

export function HomeView() {
  return (
    <div className="-mt-3 space-y-6 pb-16 lg:pb-0">
      <TerminalBoard />
      <TerminalAgents />
    </div>
  );
}
