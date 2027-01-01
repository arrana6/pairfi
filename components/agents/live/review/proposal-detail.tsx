"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProposalDetail } from "@/lib/agents/live/review/service";
import { unreadPairSymbol } from "@/lib/agents/live/types";

export const REJECTION_CODES = ["INSUFFICIENT_EVIDENCE", "MARKET_NOT_SUITABLE", "POLICY", "DUPLICATE", "UNSUPPORTED_CREATION_GATEWAY", "LEGACY_RECORD", "OTHER"] as const;

function decisionLabel(detail: ProposalDetail) {
  if (detail.decision === "APPROVED") return detail.lifecycle === "CREATED" ? "Approved · creation verified" : "Approved for creator review (not signed, not executed)";
  if (detail.decision === "REJECTED") return "Rejected";
  return "Pending human review";
}

/** Pure detail rendering: exact identity, evidence, decision, history. Agent text is rendered as inert text. */
export function ProposalDetailView({
  detail,
  busy = false,
  message = null,
  onRefresh,
  onApprove,
  onOpenReject,
}: {
  detail: ProposalDetail;
  busy?: boolean;
  message?: string | null;
  onRefresh?: () => void;
  onApprove?: () => void;
  onOpenReject?: () => void;
}) {
  const a = detail.action;
  const v = detail.latestValidation;
  return (
    <article aria-labelledby="proposal-title" className="space-y-4">
      <h1 id="proposal-title" className="text-xl font-semibold">{unreadPairSymbol(detail.labels.baseSymbol)}/{unreadPairSymbol(detail.labels.quoteSymbol)} · revision {detail.revision}</h1>
      {detail.superseded ? <p role="alert">This revision was superseded. <Link href={detail.successorHref ?? "#"}>Open the current revision</Link>.</p> : null}
      {detail.capabilityLabel ? <p role="note"><strong>{detail.capabilityLabel}</strong>: DEXOMO cannot currently create this market. {detail.capabilityReason}</p> : null}
      {detail.migrationNotice ? <p role="note">{detail.migrationNotice}</p> : null}
      <p role="status" aria-live="polite">Decision: {decisionLabel(detail)} · State: {detail.state} · Readiness: {detail.readiness}{detail.readiness === "LOCKED" ? " (Trading is locked in this preview)" : ""}</p>
      {message ? <p role="status" aria-live="assertive">{message}</p> : null}
      <section aria-label="Action identity">
        <h2 className="font-medium">Proposed DEXOMO action</h2>
        <dl className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
          <div><dt>Action</dt><dd>{a.kind}{a.method ? ` · ${a.method}` : ""}</dd></div>
          <div><dt>Chain / deployment</dt><dd className="break-all">{a.chainId} · {a.deploymentId ?? "default"} · factory {a.factory ?? "unknown"}</dd></div>
          <div><dt>Base token</dt><dd className="break-all">{a.baseToken}</dd></div>
          <div><dt>Quote asset</dt><dd className="break-all">{a.quoteAsset}</dd></div>
          <div><dt>Token creator</dt><dd className="break-all">{a.creator ?? "unknown"}</dd></div>
          <div><dt>Proposed seed (raw)</dt><dd>{a.seedAmountRaw ?? "unknown"}{a.seedDecimals != null ? ` (${a.seedDecimals} decimals)` : ""}</dd></div>
          <div><dt>Fee asset / approved ceiling (raw)</dt><dd className="break-all">{a.feeAsset ?? "unknown"} · {a.feeCeilingRaw ?? "unknown"}</dd></div>
          {a.external ? <div><dt>External subject</dt><dd className="break-all">chain {a.external.chainId} · venue {a.external.venueId} · pool {a.external.poolId} · {a.external.assetSide} · {a.external.window}</dd></div> : null}
        </dl>
      </section>
      <section aria-label="Source">
        <h2 className="font-medium">Source</h2>
        <p className="text-sm">{detail.source.sourceType} · agent {detail.source.definitionId ?? "none"} {detail.source.definitionVersion ? `v${detail.source.definitionVersion}` : ""} · run {detail.source.runId ?? "none"} · suggestion {detail.source.suggestionId ?? "none"}</p>
        <p className="text-sm">Score {detail.evidence.score ?? "unknown"} · confidence {detail.evidence.confidence ?? "unknown"} ({detail.evidence.confidenceLabel ?? "unknown"}). A high score does not establish eligibility.</p>
        <ul className="text-sm">{(detail.evidence.rationale ?? []).map((line, i) => <li key={i}>{line}</li>)}</ul>
        {detail.evidence.notes.length ? <ul aria-label="Agent notes (unverified text)" className="text-sm">{detail.evidence.notes.map((n, i) => <li key={i}>{n}</li>)}</ul> : null}
        {detail.evidence.missingData?.length ? <p className="text-sm">Missing data: {detail.evidence.missingData.join("; ")}</p> : null}
      </section>
      <section aria-label="Evidence and checks">
        <h2 className="font-medium">Evidence and current checks</h2>
        <p className="text-xs">Evidence digest {detail.evidenceDigest} · policy {detail.policyVersion}</p>
        <ul className="text-sm">{(detail.evidence.sources ?? []).map((s, i) => <li key={i}>{s.name}: {s.ref} {s.block ? `@${s.block}` : ""} {s.observedAt ?? ""}</li>)}</ul>
        {v ? (
          <>
            <p className="text-xs">Validated {v.checkedAt} (valid until {v.validUntil}) · block {v.blockNumber ?? "unknown"} {v.blockHash ?? ""}</p>
            <ul className="text-sm">{[...v.structural, ...v.creator].map((c) => <li key={c.id}>{c.label}: <strong>{c.state}</strong> — {c.detail}</li>)}</ul>
          </>
        ) : <p className="text-sm">Checks have not run for this revision.</p>}
      </section>
      <section aria-label="Decision">
        <h2 className="font-medium">Decision</h2>
        <p className="text-sm">Created {detail.createdAt} · submitted {detail.submittedAt ?? "not submitted"} · expires {detail.expiresAt} (server time {detail.serverTime})</p>
        {detail.decisionRecord ? <p className="text-sm">{detail.decisionRecord.decision} by {detail.decisionRecord.reviewer} at {detail.decisionRecord.decidedAt}{detail.decisionRecord.reason ? ` — ${detail.decisionRecord.reasonCode}: ${detail.decisionRecord.reason}` : ""}</p> : <p className="text-sm">No reviewer decision yet.</p>}
      </section>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Proposal actions">
        <button type="button" onClick={onRefresh} disabled={busy || !detail.allowedActions.refresh.allowed} aria-describedby="refresh-reason">Refresh checks</button>
        {detail.viewer.includes("REVIEWER") ? (
          <>
            <button type="button" onClick={onApprove} disabled={busy || !detail.allowedActions.approve.allowed} aria-describedby="approve-reason">Approve proposal</button>
            <button type="button" onClick={onOpenReject} disabled={busy || !detail.allowedActions.reject.allowed} aria-describedby="reject-reason">Reject proposal</button>
          </>
        ) : null}
        {detail.viewer.includes("CREATOR") && detail.links.handoff ? <Link href={detail.links.handoff}>Open DEXOMO action</Link> : null}
      </div>
      <p id="refresh-reason" className="text-xs">{detail.allowedActions.refresh.reason ?? ""}</p>
      {detail.viewer.includes("REVIEWER") ? <p id="approve-reason" className="text-xs">{detail.allowedActions.approve.reason ?? detail.confirmation}</p> : null}
      {detail.viewer.includes("REVIEWER") ? <p id="reject-reason" className="text-xs">{detail.allowedActions.reject.reason ?? ""}</p> : null}
      <section aria-label="History">
        <h2 className="font-medium">History</h2>
        <ol className="text-sm">{detail.timeline.map((e) => <li key={e.id}>#{e.sequence} {e.at} {e.action}{e.actor ? ` by ${e.actor}` : ""}{e.reason ? ` — ${e.reason}` : ""}</li>)}</ol>
        <ul className="text-sm">{detail.notifications.map((n) => <li key={n.id}>{n.eventType} · {n.channel} · {n.state === "CONTACT_PENDING" ? "Creator contact pending" : n.state}</li>)}</ul>
      </section>
    </article>
  );
}

/** Keyboard-accessible rejection dialog. The draft reason survives failures. */
export function RejectDialog({ open, code, text, onCode, onText, onSubmit, onClose, error }: { open: boolean; code: string; text: string; onCode: (v: string) => void; onText: (v: string) => void; onSubmit: () => void; onClose: () => void; error: string | null }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const root = dialogRef.current;
    const focusable = () => [...(root?.querySelectorAll<HTMLElement>("button:not([disabled]), select, textarea, input, [href]") ?? [])];
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !root) return;
      const nodes = focusable();
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!open) return null;
  const length = [...text].length;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <button type="button" tabIndex={-1} className="absolute inset-0" aria-label="Cancel rejection" onClick={onClose} />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="reject-title" className="relative z-10 w-full max-w-md space-y-3 rounded-md border bg-card p-4" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        <h2 id="reject-title">Reject proposal</h2>
        <label htmlFor="reject-code">Reason code</label>
        <select id="reject-code" value={code} onChange={(e) => onCode(e.target.value)} autoFocus>
          <option value="">Select a reason</option>
          {REJECTION_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <label htmlFor="reject-text">Explanation (1–280 characters)</label>
        <textarea id="reject-text" value={text} maxLength={280} onChange={(e) => onText(e.target.value)} aria-describedby="reject-count" />
        <p id="reject-count" aria-live="polite">{length}/280</p>
        {error ? <p role="alert">{error}</p> : null}
        <button type="button" onClick={onSubmit} disabled={!code || !text.trim() || length > 280}>Reject proposal</button>
        <button type="button" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

/** Owner, creator and reviewer detail page. Decisions are never shown optimistically. */
type DetailState = "loading" | "ready" | "not-found" | "sign-in" | "unavailable" | "revision-required";
type DetailResult = { key: string; state: DetailState; detail: ProposalDetail | null };

async function fetchProposalDetail(proposalId: string, revision: number | null, key: string): Promise<DetailResult> {
  const suffix = revision != null ? `?revision=${revision}` : "";
  try {
    const response = await fetch(`/api/agents/proposals/${encodeURIComponent(proposalId)}${suffix}`, { cache: "no-store" });
    const body = await response.json();
    if (response.status === 404) return { key, state: "not-found", detail: null };
    if (response.status === 401) return { key, state: "sign-in", detail: null };
    if (!response.ok) return { key, state: "unavailable", detail: null };
    if (body.requiresRevision) return { key, state: "revision-required", detail: null };
    return { key, state: "ready", detail: body as ProposalDetail };
  } catch {
    return { key, state: "unavailable", detail: null };
  }
}

/** Owner, creator and reviewer detail page. Decisions are never shown optimistically. */
export function ProposalDetailClient({ proposalId, revision }: { proposalId: string; revision: number | null }) {
  // Results are keyed by proposal and revision: a result for another proposal is never rendered.
  const key = `${proposalId}#${revision ?? ""}`;
  const [loaded, setLoaded] = useState<DetailResult | null>(null);
  const current = loaded?.key === key ? loaded : null;
  const state: DetailState = current?.state ?? "loading";
  const detail = current?.detail ?? null;
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [code, setCode] = useState("");
  const [text, setText] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);
  const keys = useRef<{ approve: string | null; reject: string | null }>({ approve: null, reject: null });
  const rejectButton = useRef<HTMLElement | null>(null);
  const activeKey = useRef(key);

  const load = useCallback(async () => {
    const result = await fetchProposalDetail(proposalId, revision, key);
    if (activeKey.current === result.key) setLoaded(result);
  }, [proposalId, revision, key]);

  useEffect(() => {
    activeKey.current = key;
    fetchProposalDetail(proposalId, revision, key).then((result) => {
      if (activeKey.current === result.key) setLoaded(result);
    });
  }, [proposalId, revision, key]);

  async function post(path: string, payload: Record<string, unknown>) {
    setBusy(true);
    try {
      const response = await fetch(`/api/agents/proposals/${encodeURIComponent(proposalId)}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json().catch(() => ({}));
      return { ok: response.ok, status: response.status, body: body as Record<string, unknown> };
    } catch {
      return { ok: false, status: 0, body: {} as Record<string, unknown> };
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") return <p role="status">Loading proposal…</p>;
  if (state === "not-found") return <p role="alert">Proposal not found.</p>;
  if (state === "sign-in") return <p role="alert"><Link href={`/agents?next=${encodeURIComponent(`/agents/proposals/${proposalId}${revision != null ? `?revision=${revision}` : ""}`)}`}>Sign in</Link> to view this proposal.</p>;
  if (state === "revision-required") return <p role="alert">This link has no revision. Open the proposal&apos;s current revision to inspect it; nothing is authorized by this link.</p>;
  if (state === "unavailable" || !detail) return <p role="alert">Proposal is unavailable right now. Actions are disabled.</p>;

  const refresh = async () => {
    const result = await post("revalidate", { revision: detail.revision });
    setMessage(result.ok ? "Checks refreshed." : String(result.body.error ?? "Checks are unavailable."));
    await load();
  };
  const approve = async () => {
    if (!window.confirm(`${detail.confirmation}\n\n${detail.action.baseToken} / ${detail.action.quoteAsset} on chain ${detail.action.chainId}, revision ${detail.revision}.`)) return;
    keys.current.approve ??= newKey();
    const result = await post("approve", { revision: detail.revision, expectedVersion: detail.stateVersion, evidenceDigest: detail.evidenceDigest, validationId: detail.latestValidation?.id, idempotencyKey: keys.current.approve });
    if (result.status === 0) { setMessage("Decision status unknown—checking"); await load(); return; }
    setMessage(result.ok ? "Proposal approved for creator review. Nothing was signed." : String(result.body.error ?? "Approval failed."));
    if (result.ok || result.status === 409) keys.current.approve = null;
    await load();
  };
  const reject = async () => {
    keys.current.reject ??= newKey();
    const result = await post("reject", { revision: detail.revision, expectedVersion: detail.stateVersion, idempotencyKey: keys.current.reject, reasonCode: code, reason: text });
    if (result.status === 0) { setRejectError("Decision status unknown—checking"); await load(); return; }
    if (!result.ok) { setRejectError(String(result.body.error ?? "Rejection failed.")); return; }
    keys.current.reject = null;
    setRejectOpen(false);
    setMessage("Proposal rejected.");
    rejectButton.current?.focus();
    await load();
  };

  return (
    <>
      <ProposalDetailView detail={detail} busy={busy} message={message} onRefresh={() => void refresh()} onApprove={() => void approve()} onOpenReject={() => { rejectButton.current = document.activeElement as HTMLElement | null; setRejectOpen(true); }} />
      <RejectDialog open={rejectOpen} code={code} text={text} onCode={setCode} onText={setText} onSubmit={() => void reject()} onClose={() => { setRejectOpen(false); rejectButton.current?.focus(); }} error={rejectError} />
    </>
  );
}
