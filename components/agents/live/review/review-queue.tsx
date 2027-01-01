"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { unreadPairSymbol } from "@/lib/agents/live/types";

export type QueueRowView = {
  proposalId: string;
  revision: number;
  baseSymbol: string;
  quoteSymbol: string;
  baseToken: string;
  quoteAsset: string;
  chainId: number;
  factory: string | null;
  actionKind: string;
  sourceType: string;
  definitionId: string | null;
  runId: string | null;
  creator: string | null;
  category: string;
  state: string;
  readiness: string;
  reasons: string[];
  submittedAt: string | null;
  expiresAt: string;
  lastValidatedAt: string | null;
  reviewerOutcome: { decision: string; reviewer: string | null; decidedAt: string | null } | null;
  legacyAutoApproval: boolean;
};

export type QueueResponse = { view: string; rows: QueueRowView[]; counts: Record<string, number>; countsAvailable: boolean; snapshotAt: string; serverTime: string; nextCursor: string | null };
export type QueueStatus = "loading" | "ready" | "unavailable" | "unauthorized" | "session-expired";

export const QUEUE_VIEW_LABELS: Record<string, string> = {
  needs_review: "Needs review",
  awaiting_creator: "Awaiting creator",
  needs_revalidation: "Needs revalidation",
  rejected: "Rejected",
  expired: "Expired",
  completed: "Completed",
  unsupported: "Unsupported opportunities",
  all: "All submitted history",
};

function countdown(expiresAt: string, serverTime: string) {
  const ms = Date.parse(expiresAt) - Date.parse(serverTime);
  if (ms <= 0) return "expired";
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return `${h}h ${m}m left`;
}

/** Pure queue rendering. Loading, empty, filter-empty, unavailable, unauthorized and session-expired are distinct. */
export function ReviewQueueView({ status, data, staleRows, filtersActive, error }: { status: QueueStatus; data: QueueResponse | null; staleRows?: QueueRowView[]; filtersActive: boolean; error?: string | null }) {
  if (status === "loading" && !data) return <p role="status" aria-live="polite">Loading review queue…</p>;
  if (status === "unauthorized") return <p role="alert">You need SUPER_ADMIN or ASSET_MANAGER on chain 46630 to review Agents proposals.</p>;
  if (status === "session-expired") return <p role="alert">Your admin session expired. <Link href="/admin?next=/agents/review">Sign in again</Link> to continue reviewing.</p>;
  const rows = status === "unavailable" ? staleRows ?? [] : data?.rows ?? [];
  return (
    <div>
      {status === "unavailable" ? (
        <p role="alert">Review queue is unavailable{error ? `: ${error}` : ""}. {rows.length ? "Showing last-known rows (stale). Actions are disabled." : "This is an outage, not an empty queue."}</p>
      ) : null}
      {data && status !== "unavailable" ? (
        <p className="text-xs text-muted-foreground">
          Snapshot {data.snapshotAt}. {data.countsAvailable ? Object.entries(data.counts).map(([view, n]) => `${QUEUE_VIEW_LABELS[view] ?? view}: ${n}`).join(" · ") : "Counts unavailable."}
        </p>
      ) : null}
      {status === "ready" && rows.length === 0 ? <p role="status">{filtersActive ? "No proposals match these filters." : "No proposals need review."}</p> : null}
      <ul aria-label="Agents review queue" className="mt-3 space-y-2">
        {rows.map((row) => (
          <li key={`${row.proposalId}#${row.revision}`} className="rounded-md border p-3" data-stale={status === "unavailable" ? "true" : undefined}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link className="font-medium underline" href={`/agents/review/${encodeURIComponent(row.proposalId)}?revision=${row.revision}`}>
                {unreadPairSymbol(row.baseSymbol)}/{unreadPairSymbol(row.quoteSymbol)} · {row.proposalId} r{row.revision}
              </Link>
              <span>State: {row.state} · Readiness: {row.readiness}</span>
            </div>
            <dl className="mt-1 grid grid-cols-1 gap-x-4 text-xs sm:grid-cols-2">
              <div><dt className="inline">Base </dt><dd className="inline break-all">{row.baseToken}</dd></div>
              <div><dt className="inline">Quote </dt><dd className="inline break-all">{row.quoteAsset}</dd></div>
              <div><dt className="inline">Chain/factory </dt><dd className="inline break-all">{row.chainId} · {row.factory ?? "unknown"}</dd></div>
              <div><dt className="inline">Action </dt><dd className="inline">{row.actionKind}</dd></div>
              <div><dt className="inline">Source </dt><dd className="inline">{row.sourceType}{row.definitionId ? ` · agent ${row.definitionId}` : ""}{row.runId ? ` · run ${row.runId}` : ""}</dd></div>
              <div><dt className="inline">Creator </dt><dd className="inline break-all">{row.creator ?? "unknown"}</dd></div>
              <div><dt className="inline">Category </dt><dd className="inline">{row.category}</dd></div>
              <div><dt className="inline">Submitted </dt><dd className="inline">{row.submittedAt ?? "not submitted"}</dd></div>
              <div><dt className="inline">Expires </dt><dd className="inline">{row.expiresAt} ({data ? countdown(row.expiresAt, data.serverTime) : "time unknown"})</dd></div>
              <div><dt className="inline">Last validation </dt><dd className="inline">{row.lastValidatedAt ?? "never"}</dd></div>
              <div><dt className="inline">Reviewer outcome </dt><dd className="inline">{row.reviewerOutcome ? `${row.reviewerOutcome.decision} by ${row.reviewerOutcome.reviewer} at ${row.reviewerOutcome.decidedAt}` : "none"}</dd></div>
            </dl>
            {row.legacyAutoApproval ? <p className="text-xs">Auto-approval is not a human review. A reviewer decision is required.</p> : null}
            {row.reasons.length ? <p className="text-xs">Reasons: {row.reasons.join("; ")}</p> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

type QueueOutcome =
  | { kind: "ok"; data: QueueResponse }
  | { kind: "status"; status: QueueStatus; error?: string | null };
type QueueResult = { key: string; status: QueueStatus; data: QueueResponse | null; rows: QueueRowView[]; error: string | null };

async function fetchQueue(view: string, search: string, cursor: string | null): Promise<QueueOutcome> {
  const params = new URLSearchParams({ view });
  if (search.trim()) params.set("q", search.trim());
  if (cursor) params.set("cursor", cursor);
  try {
    const response = await fetch(`/api/agents/review/proposals?${params.toString()}`, { cache: "no-store" });
    const body = await response.json();
    if (response.status === 401) return { kind: "status", status: body.code === "SESSION_EXPIRED" ? "session-expired" : "unauthorized" };
    if (response.status === 403) return { kind: "status", status: "unauthorized" };
    if (!response.ok) return { kind: "status", status: "unavailable", error: typeof body.error === "string" ? body.error : null };
    return { kind: "ok", data: body as QueueResponse };
  } catch {
    return { kind: "status", status: "unavailable", error: "network error" };
  }
}

/** Reviewer queue. No bulk approval, no approve-from-score shortcut, no optimistic decisions. */
export function ReviewQueueClient() {
  const [view, setView] = useState("needs_review");
  const [search, setSearch] = useState("");
  // Rows are keyed by the exact query: a response for an older view or search is never shown.
  const queryKey = `${view}\n${search.trim()}`;
  const [result, setResult] = useState<QueueResult | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const activeKey = useRef(queryKey);
  const current = result?.key === queryKey ? result : null;
  const status: QueueStatus = !current || pending === queryKey ? "loading" : current.status;
  const data = current?.data ?? null;
  const rows = current?.rows ?? [];
  const error = current?.error ?? null;

  const apply = useCallback((key: string, cursor: string | null, outcome: QueueOutcome) => {
    if (activeKey.current !== key) return;
    setResult((prev) => {
      const base = prev?.key === key ? prev : { key, status: "loading" as QueueStatus, data: null, rows: [], error: null };
      if (outcome.kind === "ok") return { key, status: "ready", data: outcome.data, rows: cursor ? [...base.rows, ...outcome.data.rows] : outcome.data.rows, error: base.error };
      return { ...base, status: outcome.status, error: outcome.error !== undefined ? outcome.error : base.error };
    });
    setPending((p) => (p === key ? null : p));
  }, []);

  const load = useCallback(async (cursor: string | null) => {
    const key = queryKey;
    setPending(key);
    apply(key, cursor, await fetchQueue(view, search, cursor));
  }, [view, search, queryKey, apply]);

  useEffect(() => {
    const key = queryKey;
    activeKey.current = key;
    fetchQueue(view, search, null).then((outcome) => apply(key, null, outcome));
  }, [view, search, queryKey, apply]);

  return (
    <section aria-labelledby="agents-review-title" className="space-y-3">
      <h1 id="agents-review-title" className="text-xl font-semibold">Agents review</h1>
      <p className="text-sm text-muted-foreground">Approving a proposal records a review decision only. It never signs, approves a token allowance, or submits a transaction.</p>
      <div className="flex flex-wrap gap-2">
        <label className="text-sm">View{" "}
          <select value={view} onChange={(e) => setView(e.target.value)} aria-label="Queue view">
            {Object.entries(QUEUE_VIEW_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm">Exact proposal or asset address{" "}
          <input value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search by exact proposal ID or asset address" />
        </label>
        <button type="button" onClick={() => void load(null)}>Refresh</button>
      </div>
      <ReviewQueueView status={status} data={data ? { ...data, rows } : null} staleRows={rows} filtersActive={Boolean(search.trim())} error={error} />
      {status === "ready" && data?.nextCursor ? <button type="button" onClick={() => void load(data.nextCursor)}>Load more</button> : null}
    </section>
  );
}
