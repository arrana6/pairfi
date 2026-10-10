/**
 * Presents rows from the agent notification service.
 * Read state, score, and copy come from those rows. Nothing is stored in the browser.
 */

export type NotificationAgent = {
  id: string;
  name: string;
  marketHref?: string | null;
};

export type TerminalNotification = {
  id: string;
  agentName: string;
  agentHref: string;
  marketLabel: string;
  marketHref: string | null;
  scoreLabel: string;
  summary: string;
  createdLabel: string;
  deepLink: string;
  read: boolean;
};

/** The worker can deliver email only when a provider is supplied. None is configured here. */
export const EMAIL_PROVIDER_CONFIGURED = false;

export function readBackendNotifications(
  records: readonly unknown[],
  agents: readonly NotificationAgent[] = [],
): TerminalNotification[] {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  return records.flatMap((record) => {
    const view = readOne(record, byId);
    return view ? [view] : [];
  });
}

function readOne(record: unknown, agents: ReadonlyMap<string, NotificationAgent>): TerminalNotification | null {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const row = record as Record<string, unknown>;
  const id = text(row.id);
  const agentId = text(row.agentId);
  if (!id || !agentId) return null;
  const agent = agents.get(agentId);
  const agentHref = agentPath(agentId);
  return {
    id,
    agentName: agent?.name?.trim() || "Agent unavailable",
    agentHref,
    marketLabel: text(row.market) ?? "Market unavailable",
    marketHref: safePath(agent?.marketHref),
    scoreLabel: scoreLabel(row.score),
    summary: text(row.summary) ?? "Why Now unavailable",
    createdLabel: createdLabel(row.createdAt),
    deepLink: safePath(row.deepLink) ?? agentHref,
    read: row.readAt != null && row.readAt !== "",
  };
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
