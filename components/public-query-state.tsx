"use client";
import type { PublicView } from "@/lib/public-data/query-state";

export function QueryStatus({ view, label, retry, empty }: { view: PublicView; label: string; retry?: () => unknown; empty?: string }) {
  const loading = view.state === "LOADING";
  const unavailable = view.state === "UPSTREAM_UNAVAILABLE";
  const stale = view.state === "STALE";
  const canRetry = retry && view.retryable && (unavailable || stale || view.state === "PARTIAL");
  return <div role="status" aria-live="polite" aria-busy={loading || view.refreshing} data-query-state={view.state} className="min-w-0 space-y-2 break-words rounded-md border p-3 text-sm text-muted-foreground">
    {loading ? <p>Loading {label.toLowerCase()}…</p> : unavailable ? <p>{label} {/^(Pairs|DEXOMO markets|Quote options|Narrative options|Pair choices|Analytics totals)$/.test(label) ? "are" : "is"} {view.retryable ? "temporarily unavailable." : "unavailable. This capability cannot currently provide the requested data."}</p> : view.state === "NOT_FOUND" ? <p>{label} not found.</p> : <>
      {stale ? <p>Last updated {view.asOf ?? (view.receivedAt ? new Date(view.receivedAt).toISOString() : "unknown")} · refresh unavailable / out of date.</p> : null}
      {view.empty && empty ? <p>{stale ? `Last successful observation: ${empty}` : empty}</p> : null}
      {view.issues.length ? <p>{view.state === "PARTIAL" ? "Partial data. " : ""}{view.issues.join(" ")}</p> : null}
      <p className="text-xs">{view.source} · {view.scope} · {view.asOf ? `Observed ${view.asOf}` : `Received ${view.receivedAt ? new Date(view.receivedAt).toISOString() : "unknown"}`}{view.refreshing ? " · Refreshing…" : ""}</p>
    </>}
    {canRetry ? <button type="button" className="min-h-10 rounded border px-3 text-primary disabled:opacity-50" disabled={view.refreshing || !view.retryReady} onClick={() => retry()}>{view.refreshing ? "Retrying…" : !view.retryReady ? "Retry available shortly" : "Retry"}</button> : null}
  </div>;
}
