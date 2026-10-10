"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import type { MyAgentCard } from "@/lib/agents/definitions/service";
import { EMAIL_ALERTS_AVAILABLE, terminalNotifications } from "@/lib/terminal/notifications";

const STORAGE_KEY = "pairfi-notification-read";
const EMPTY_READ: Record<string, boolean> = {};
const listeners = new Set<() => void>();
const readCache: { raw: string | null; value: Record<string, boolean> } = { raw: null, value: EMPTY_READ };

function readStored(): Record<string, boolean> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return EMPTY_READ;
  }
  if (raw === readCache.raw) return readCache.value;
  readCache.raw = raw;
  readCache.value = parseRead(raw);
  return readCache.value;
}

function parseRead(raw: string | null): Record<string, boolean> {
  if (!raw) return EMPTY_READ;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return EMPTY_READ;
    const next: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value === true) next[key] = true;
    }
    return next;
  } catch {
    return EMPTY_READ;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function storeRead(next: Record<string, boolean>) {
  const raw = JSON.stringify(next);
  localStorage.setItem(STORAGE_KEY, raw);
  readCache.raw = raw;
  readCache.value = next;
  for (const listener of listeners) listener();
}

export function NotificationsInbox({ agents }: { agents: readonly MyAgentCard[] }) {
  const items = terminalNotifications(agents);
  const read = useSyncExternalStore(subscribe, readStored, () => EMPTY_READ);

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl space-y-8 pb-24 lg:pb-0" data-notifications="true">
      <header className="space-y-2">
        <p className="kicker text-primary">Notifications</p>
        <h1 className="text-3xl font-semibold tracking-tight">In-app notifications</h1>
        <p className="text-sm text-muted-foreground">
          A row appears when an agent records a signal or a suggestion. Read state stays on this device. Score is shown only when the agent service records one.
        </p>
      </header>
      {items.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-6 text-sm text-muted-foreground" data-notifications-empty="true">
          No notifications. PairFi will not invent an alert when no signal or suggestion was recorded.
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => {
            const seen = read[item.id] === true;
            return (
              <li key={item.id} className="space-y-2 rounded-md border bg-card p-4" data-notification={item.id} data-read={seen ? "true" : "false"}>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">{seen ? "Read" : "Unread"}</p>
                    <h2 className="truncate text-base font-semibold">{item.agentName}</h2>
                  </div>
                  <button type="button" className="inline-flex h-10 w-full items-center justify-center rounded-lg border px-3 text-sm sm:w-auto" onClick={() => storeRead({ ...read, [item.id]: true })} disabled={seen}>
                    {seen ? "Read" : "Mark read"}
                  </button>
                </div>
                <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                  <Field label="Agent" value={item.agentName} />
                  <Field label="Market" value={item.marketLabel} />
                  <Field label="Score" value={item.scoreLabel} />
                  <Field label="Signal" value={item.signalLabel} />
                  <div className="sm:col-span-2">
                    <Field label="Why now" value={item.summary} />
                  </div>
                </dl>
                <div className="flex flex-col gap-2 text-sm sm:flex-row">
                  <Link className="text-primary" href={item.agentHref}>Open agent</Link>
                  {item.marketHref ? <Link className="text-primary" href={item.marketHref}>Open market</Link> : <span className="text-muted-foreground">Not attached to one market</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <section className="space-y-3" aria-labelledby="email-preferences">
        <h2 id="email-preferences" className="text-sm font-semibold">Email</h2>
        <p className="text-sm text-muted-foreground">
          {EMAIL_ALERTS_AVAILABLE ? "Email alerts can be chosen per agent." : "Email alerts are not available. PairFi does not send agent email from this app."}
        </p>
        {agents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No agents are saved in this browser, so there is no email preference to set.</p>
        ) : (
          <ul className="space-y-2">
            {agents.map((agent) => (
              <li key={agent.id} className="rounded-md border px-3 py-2 text-sm" data-email-preference={agent.id}>
                <p className="font-medium">{agent.name}</p>
                <p className="text-muted-foreground">Email alerts are not available for this agent.</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
