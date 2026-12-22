"use client";

import { useState } from "react";
import Link from "next/link";
import { SuggestionFeedback } from "@/components/agents/definitions/suggestion-feedback";
import { FEEDBACK_PRIVACY_COPY, type OwnerFeedback } from "@/lib/agents/feedback-model";
import { EMAIL_PROVIDER_CONFIGURED, type TerminalNotification } from "@/lib/terminal/notifications";

export function NotificationsInbox({
  items,
  unavailable = false,
  feedbackByAgent,
}: {
  items: readonly TerminalNotification[];
  unavailable?: boolean;
  feedbackByAgent?: Readonly<Record<string, OwnerFeedback>>;
}) {
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(new Set());
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = items.map((item) => (readIds.has(item.id) ? { ...item, read: true } : item));

  async function markRead(id: string) {
    if (pendingId) return;
    setPendingId(id);
    setError(null);
    try {
      const response = await fetch(`/api/agents/notifications/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ read: true }),
      });
      if (!response.ok) {
        setError("This notification could not be marked read.");
        return;
      }
      setReadIds((current) => new Set(current).add(id));
    } catch {
      setError("This notification could not be marked read.");
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl space-y-8 pb-24 lg:pb-0" data-notifications={unavailable ? "unavailable" : "true"}>
      <header className="space-y-2">
        <p className="kicker text-primary">Notifications</p>
        <h1 className="text-3xl font-semibold tracking-tight">In-app notifications</h1>
        <p className="text-sm text-muted-foreground">
          Rows come from the agent notification service for this account. A missing score, market, or explanation stays unavailable.
        </p>
        <p className="text-sm text-muted-foreground" data-feedback-privacy="true">{FEEDBACK_PRIVACY_COPY}</p>
      </header>
      {unavailable ? (
        <p className="rounded-md border border-dashed px-4 py-6 text-sm text-muted-foreground" data-notifications-empty="unavailable">
          Notifications are unavailable. DEXOMO will not invent an alert.
        </p>
      ) : rows.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-6 text-sm text-muted-foreground" data-notifications-empty="true">
          No notifications. DEXOMO will not invent an alert when the notification service has none for this account.
        </p>
      ) : (
        <ul className="space-y-3">
          {rows.map((item) => (
            <li key={item.id} className="space-y-2 rounded-md border bg-card p-4" data-notification={item.id} data-read={item.read ? "true" : "false"}>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-wider text-muted-foreground">{item.read ? "Read" : "Unread"}</p>
                  <h2 className="truncate text-base font-semibold">{item.agentName}</h2>
                </div>
                <button
                  type="button"
                  className="inline-flex h-10 w-full items-center justify-center rounded-lg border px-3 text-sm disabled:opacity-50 sm:w-auto"
                  onClick={() => void markRead(item.id)}
                  disabled={item.read || pendingId === item.id}
                >
                  {item.read ? "Read" : pendingId === item.id ? "Saving…" : "Mark read"}
                </button>
              </div>
              <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                <Field label="Agent" value={item.agentName} />
                <Field label="Market" value={item.marketLabel} />
                <Field label="Score" value={item.scoreLabel} />
                <Field label="Created" value={item.createdLabel} />
                <div className="sm:col-span-2">
                  <Field label="Why now" value={item.summary} />
                </div>
              </dl>
              {item.suggestionId ? (
                <SuggestionFeedback
                  agentId={item.agentId}
                  suggestionId={item.suggestionId}
                  logicVersion={item.logicVersion}
                  feedback={feedbackByAgent?.[item.agentId]}
                  showPrivacy={false}
                />
              ) : null}
              <div className="flex flex-col gap-2 text-sm sm:flex-row">
                <Link className="text-primary" href={item.deepLink}>Open</Link>
                <Link className="text-primary" href={item.agentHref}>Open agent</Link>
                {item.marketHref ? <Link className="text-primary" href={item.marketHref}>Open market</Link> : <span className="text-muted-foreground">Market link unavailable</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <section className="space-y-3" aria-labelledby="email-preferences">
        <h2 id="email-preferences" className="text-sm font-semibold">Email</h2>
        <p className="text-sm text-muted-foreground">
          {EMAIL_PROVIDER_CONFIGURED
            ? "Email delivery is configured for qualifying notifications."
            : "Email delivery is prepared in the agent service. No email provider is configured, so DEXOMO does not send agent email."}
        </p>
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
