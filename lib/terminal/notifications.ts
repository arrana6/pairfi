import type { MyAgentCard } from "@/lib/agents/definitions/service";

export type TerminalNotification = {
  id: string;
  agentName: string;
  agentHref: string;
  marketLabel: string;
  marketHref: string | null;
  scoreLabel: string;
  summary: string;
  signalLabel: string;
};

const QUIET = new Set([
  "No runs yet",
  "Run in progress",
  "Run failed",
  "No data available",
  "No current match",
  "Scan coverage was not recorded",
  "Not recorded",
]);

export function terminalNotifications(agents: readonly MyAgentCard[]): TerminalNotification[] {
  return agents.flatMap((agent) => {
    const signal = agent.signalLabel;
    const suggestion = agent.latestSuggestionLabel;
    const signalHit = signal === "Signal detected";
    const suggestionHit = typeof suggestion === "string" && suggestion.trim().length > 0 && !QUIET.has(suggestion);
    if (!signalHit && !suggestionHit) return [];
    return [
      {
        id: agent.id,
        agentName: agent.name,
        agentHref: `/agents/my/${agent.id}`,
        marketLabel: agent.scopeLabel ?? "Market scope not recorded",
        marketHref: agent.marketHref ?? null,
        scoreLabel: "Score not recorded",
        summary: agent.scanSummary || "No short explanation was recorded.",
        signalLabel: signal ?? "Not recorded",
      },
    ];
  });
}

export const EMAIL_ALERTS_AVAILABLE = false;
