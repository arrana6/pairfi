/**
 * Presents rows from the agent notification service.
 * Read state, score, and copy come from those rows. Nothing is stored in the browser.
 * logicVersion is set only for pool-watcher.v1 and new-launch-filter.v1.
 *
 * marketHref prefers finding evidence over the agent's attached scope: deepLink when it already
 * points at a market page, then an optional suggestion market map, then the agent scope.
 */

import { knownLogicVersion, type FeedbackLogicVersion } from "@/lib/agents/feedback-model";
import { isDiscoveryMarketHref, isNativeOnlyPath } from "@/lib/terminal/market-ref";

export type NotificationAgent = {
  id: string;
  name: string;
  marketHref?: string | null;
};

export type TerminalNotification = {
  id: string;
  agentId: string;
  suggestionId: string | null;
  agentName: string;
  agentHref: string;
  marketLabel: string;
  marketHref: string | null;
  scoreLabel: string;
  summary: string;
  createdLabel: string;
  deepLink: string;
  read: boolean;
  logicVersion: FeedbackLogicVersion | null;
};

/** The worker can deliver email only when a provider is supplied. None is configured here. */
export const EMAIL_PROVIDER_CONFIGURED = false;

export function readBackendNotifications(
  records: readonly unknown[],
  agents: readonly NotificationAgent[] = [],
  logicVersions?: ReadonlyMap<string, FeedbackLogicVersion | null>,
  marketHrefBySuggestion?: ReadonlyMap<string, string | null>,
): TerminalNotification[] {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  return records.flatMap((record) => {
    const view = readOne(record, byId, logicVersions, marketHrefBySuggestion);
    return view ? [view] : [];
  });
}

function readOne(
  record: unknown,
  agents: ReadonlyMap<string, NotificationAgent>,
  logicVersions?: ReadonlyMap<string, FeedbackLogicVersion | null>,
  marketHrefBySuggestion?: ReadonlyMap<string, string | null>,
): TerminalNotification | null {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const row = record as Record<string, unknown>;
  const id = text(row.id);
  const agentId = text(row.agentId);
  if (!id || !agentId) return null;
  const agent = agents.get(agentId);
  const agentHref = agentPath(agentId);
  const suggestionId = text(row.suggestionId);
  const deepLink = safePath(row.deepLink) ?? agentHref;
  return {
    id,
    agentId,
    suggestionId,
    agentName: agent?.name?.trim() || "Agent unavailable",
    agentHref,
    marketLabel: text(row.market) ?? "Market unavailable",
    marketHref: resolveMarketHref({
      deepLink,
      suggestionId,
      agentMarketHref: agent?.marketHref,
      marketHrefBySuggestion,
    }),
    scoreLabel: scoreLabel(row.score),
    summary: text(row.summary) ?? "Why Now unavailable",
    createdLabel: createdLabel(row.createdAt),
    deepLink,
    read: row.readAt != null && row.readAt !== "",
    logicVersion: logicVersionFor(row, suggestionId, logicVersions),
  };
}

/** Prefer finding evidence (deepLink / suggestion map) over the agent's attached market scope. */
function resolveMarketHref(input: {
  deepLink: string;
  suggestionId: string | null;
  agentMarketHref?: string | null;
  marketHrefBySuggestion?: ReadonlyMap<string, string | null>;
}): string | null {
  if (isMarketPagePath(input.deepLink)) return input.deepLink;
  if (input.suggestionId && input.marketHrefBySuggestion?.has(input.suggestionId)) {
    return safePath(input.marketHrefBySuggestion.get(input.suggestionId));
  }
  return safePath(input.agentMarketHref);
}

function isMarketPagePath(href: string): boolean {
  return isDiscoveryMarketHref(href) || (isNativeOnlyPath(href) && href.startsWith("/pairs/"));
}

function logicVersionFor(
  row: Record<string, unknown>,
  suggestionId: string | null,
  logicVersions?: ReadonlyMap<string, FeedbackLogicVersion | null>,
): FeedbackLogicVersion | null {
  if (logicVersions && suggestionId && logicVersions.has(suggestionId)) {
    return logicVersions.get(suggestionId) ?? null;
  }
  return knownLogicVersion(row) ?? knownLogicVersion(jsonRecord(row.signalData));
}

function jsonRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function scoreLabel(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "Score unavailable";
}

function createdLabel(value: unknown): string {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "Time unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date) + " UTC";
}

function agentPath(agentId: string): string {
  return `/agents/my/${encodeURIComponent(agentId)}`;
}

function safePath(value: unknown): string | null {
  const path = text(value);
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  return path;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
