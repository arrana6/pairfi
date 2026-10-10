import type { RunStatus } from "@/lib/agents/definitions/types";

export type ScanCounts = {
  recorded: boolean;
  dataAvailable: boolean | null;
  assets: number | null;
  pools: number | null;
  signals: number | null;
  suggestions: number | null;
};

export type RunRead = {
  status: RunStatus | null;
  signals: number | null;
  suggestions: number | null;
  dataAvailable: boolean | null;
  coverageRecorded: boolean;
  suggestionTitle: string | null;
};

export function scanSummaryText(input: ScanCounts): string {
  if (!input.recorded) return "Scan coverage was not recorded";
  if (input.dataAvailable === false) return "No data available";
  const parts = [
    input.assets == null ? null : countPart(input.assets, "asset"),
    input.pools == null ? null : countPart(input.pools, "pool"),
  ].filter((part): part is string => part != null);
  const scanned = parts.length ? `Scanned ${parts.join(", ")}` : "Scanned observations";
  if ((input.signals ?? 0) > 0 && input.suggestions === 0) return `${scanned} — signals found, no suggestion qualified`;
  if (input.suggestions === 0) return `${scanned} — no opportunities matched`;
  return scanned;
}

export function walletMetricLabel(recorded: boolean, wallets: number | null): string {
  if (!recorded) return "Not recorded";
  if (wallets == null) return "Wallet data unavailable";
  return String(wallets);
}

export function describeAgentRun(input: RunRead): {
  activityLabel: "Idle" | "Running" | "Run requested";
  signalLabel: string;
  matchLabel: string;
  suggestionLabel: string;
} {
  if (!input.status) {
    return {
      activityLabel: "Idle",
      signalLabel: "No runs yet",
      matchLabel: "No runs yet",
      suggestionLabel: input.suggestionTitle ?? "No runs yet",
    };
  }
  const activityLabel = input.status === "running" ? "Running" : input.status === "requested" ? "Run requested" : "Idle";
  if (input.status === "running" || input.status === "requested") {
    return {
      activityLabel,
      signalLabel: "Run in progress",
      matchLabel: "Run in progress",
      suggestionLabel: input.suggestionTitle ?? "Run in progress",
    };
  }
  if (input.status === "failed") {
    return {
      activityLabel,
      signalLabel: "Run failed",
      matchLabel: "Run failed",
      suggestionLabel: input.suggestionTitle ?? "Run failed",
    };
  }
  if (!input.coverageRecorded) {
    return {
      activityLabel,
      signalLabel: "Scan coverage was not recorded",
      matchLabel: "Scan coverage was not recorded",
      suggestionLabel: input.suggestionTitle ?? "Scan coverage was not recorded",
    };
  }
  if (input.dataAvailable === false) {
    return {
      activityLabel,
      signalLabel: "No data available",
      matchLabel: "No data available",
      suggestionLabel: input.suggestionTitle ?? "No data available",
    };
  }
  const signals = input.signals ?? 0;
  const suggestions = input.suggestions ?? 0;
  if (signals > 0 && suggestions === 0) {
    return {
      activityLabel,
      signalLabel: "Signal detected",
      matchLabel: "Signals found, no suggestion qualified",
      suggestionLabel: input.suggestionTitle ?? "Signals found, no suggestion qualified",
    };
  }
  if (suggestions === 0) {
    return {
      activityLabel,
      signalLabel: "No current match",
      matchLabel: "No current match",
      suggestionLabel: input.suggestionTitle ?? "No current match",
    };
  }
  return {
    activityLabel,
    signalLabel: signals > 0 ? "Signal detected" : "No current match",
    matchLabel: "Suggestion recorded",
    suggestionLabel: input.suggestionTitle ?? "Suggestion recorded",
  };
}

function countPart(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}
