"use client";

import { TerminalAgents } from "@/components/terminal/terminal-agents";
import { TerminalBoard } from "@/components/terminal/terminal-board";

export function HomeView() {
  return (
    <div className="space-y-8">
      <TerminalBoard />
      <TerminalAgents />
    </div>
  );
}
