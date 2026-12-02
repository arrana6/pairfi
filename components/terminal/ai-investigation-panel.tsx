"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { explorerUrl } from "@/lib/chain/config";
import { shortAddress } from "@/lib/format";
import type { EvidenceRecord, IntelligenceReport } from "@/lib/intelligence/evidence/types";
import {
  evidenceTxReferences,
  isIntelligenceReport,
  needsProofResume,
  readApiError,
  reportFindings,
  type InvestigationWindowChoice,
} from "@/lib/terminal/ai-investigation";

const MAX_PROOF_REQUESTS = 6;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

type Phase =
  | { kind: "idle" }
  | { kind: "running"; label: string; report: IntelligenceReport | null }
  | { kind: "auth"; message: string }
  | { kind: "unsupported"; message: string }
  | { kind: "error"; message: string }
  | { kind: "report"; report: IntelligenceReport; evidence: EvidenceRecord[] | null; evidenceNote: string | null; source: "new" | "saved" };

function formatAge(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "unknown";
  const seconds = Math.round(ms / 1000);
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m`;
  return `${Math.round(minutes / 60)}h`;
}

function formatWhen(ms: number): string {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "unknown";
}

function formatSavedWhen(ms: number): string {
  if (!Number.isFinite(ms)) return "unknown time";
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

async function parseReport(response: Response): Promise<IntelligenceReport | { error: string; status: number }> {
  if (response.status === 401) return { error: await readApiError(response), status: 401 };
  if (!response.ok) return { error: await readApiError(response), status: response.status };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { error: "Investigation service returned an unreadable response.", status: response.status };
  }
  if (!isIntelligenceReport(body)) return { error: "Investigation service returned an unexpected response.", status: response.status };
  return body;
}

function useAiInvestigation({
  chainId,
  venueId,
  poolId,
  windowChoice,
  fetchImpl,
}: {
  chainId: number;
  venueId: string;
  poolId: string;
  windowChoice: InvestigationWindowChoice;
  fetchImpl: typeof fetch;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [saved, setSaved] = useState<IntelligenceReport[]>([]);
  const [savedState, setSavedState] = useState<"loading" | "ready" | "unavailable">("loading");
  const active = useRef<AbortController | null>(null);
  const fetchRef = useRef(fetchImpl);
  fetchRef.current = fetchImpl;

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetchRef.current("/api/intelligence/investigations?limit=20", { signal: controller.signal, credentials: "same-origin" });
        if (response.status === 401) {
          if (!controller.signal.aborted) setSavedState("ready");
          setPhase((current) => (current.kind === "idle" ? { kind: "auth", message: "Sign in required." } : current));
          return;
        }
        if (!response.ok) {
          if (!controller.signal.aborted) setSavedState("unavailable");
          return;
        }
        const body = (await response.json()) as { investigations?: unknown };
        if (!Array.isArray(body.investigations)) {
          if (!controller.signal.aborted) setSavedState("unavailable");
          return;
        }
        const reports = body.investigations.filter(isIntelligenceReport).filter((report) => {
          return report.market.venueId === venueId && report.market.poolId.toLowerCase() === poolId.toLowerCase();
        });
        if (!controller.signal.aborted) {
          setSaved(reports.slice(0, 5));
          setSavedState("ready");
        }
      } catch {
        if (!controller.signal.aborted) setSavedState("unavailable");
      }
    })();
    return () => controller.abort();
  }, [venueId, poolId]);

  useEffect(() => () => active.current?.abort(), []);

  async function loadEvidence(id: string, signal: AbortSignal): Promise<{ evidence: EvidenceRecord[] | null; note: string | null }> {
    const response = await fetchRef.current(`/api/intelligence/investigations/${encodeURIComponent(id)}/evidence`, { signal, credentials: "same-origin" });
    if (!response.ok) return { evidence: null, note: await readApiError(response) };
    const body = (await response.json()) as { evidence?: unknown };
    if (!Array.isArray(body.evidence) || body.evidence.some((record) => !isDisplayEvidence(record))) {
      return { evidence: null, note: "Stored evidence response was incomplete." };
    }
    return { evidence: body.evidence as EvidenceRecord[], note: null };
  }

  async function openSaved(id: string) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPhase({ kind: "running", label: "Opening saved report.", report: null });
    try {
      const response = await fetchRef.current(`/api/intelligence/investigations/${encodeURIComponent(id)}`, { signal: controller.signal, credentials: "same-origin" });
      const parsed = await parseReport(response);
      if (controller.signal.aborted) return;
      if ("error" in parsed) {
        setPhase(parsed.status === 401 ? { kind: "auth", message: parsed.error } : { kind: "error", message: parsed.error });
        return;
      }
      const evidence = await loadEvidence(parsed.id, controller.signal);
      if (controller.signal.aborted) return;
      setPhase({ kind: "report", report: parsed, evidence: evidence.evidence, evidenceNote: evidence.note, source: "saved" });
    } catch (error) {
      if (!controller.signal.aborted) setPhase({ kind: "error", message: error instanceof Error ? error.message : "Network error while opening the saved report." });
    }
  }

  async function analyze() {
    if (windowChoice.windowMs == null) {
      setPhase({ kind: "unsupported", message: windowChoice.reason });
      return;
    }
    if (chainId !== 4663 || (venueId !== "uniswap-v2" && venueId !== "uniswap-v4")) {
      setPhase({ kind: "unsupported", message: "Unsupported market" });
      return;
    }
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    // Server rejects keys longer than 80. A full pool address plus a UUID exceeds that.
    const idempotencyKey = `terminal-${windowChoice.windowMs}-${crypto.randomUUID()}`;
    setPhase({ kind: "running", label: "Request started.", report: null });
    try {
      let report: IntelligenceReport | null = null;
      for (let attempt = 0; attempt < MAX_PROOF_REQUESTS; attempt += 1) {
        const response = await fetchRef.current("/api/intelligence/investigations", {
          method: "POST",
          credentials: "same-origin",
          signal: controller.signal,
          headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
          body: JSON.stringify({ chainId, venueId, poolId, windowMs: windowChoice.windowMs }),
        });
        const parsed = await parseReport(response);
        if (controller.signal.aborted) return;
        if ("error" in parsed) {
          if (parsed.status === 401) setPhase({ kind: "auth", message: parsed.error });
          else if (parsed.status === 400) setPhase({ kind: "unsupported", message: parsed.error });
          else setPhase({ kind: "error", message: parsed.error });
          return;
        }
        report = parsed;
        const detail = [...parsed.stages].reverse().find((stage) => stage.detail)?.detail ?? parsed.status;
        setPhase({ kind: "running", label: detail, report: parsed });
        if (!needsProofResume(parsed)) break;
      }
      if (!report || controller.signal.aborted) return;
      const evidence = await loadEvidence(report.id, controller.signal);
      if (controller.signal.aborted) return;
      const finished = report;
      setPhase({ kind: "report", report: finished, evidence: evidence.evidence, evidenceNote: evidence.note, source: "new" });
      setSaved((current) => [finished, ...current.filter((item) => item.id !== finished.id)].slice(0, 5));
    } catch (error) {
      if (!controller.signal.aborted) setPhase({ kind: "error", message: error instanceof Error ? error.message : "Network error while requesting the investigation." });
    }
  }

  return { phase, saved, savedState, analyze, openSaved };
}

export function AiInvestigationPanel({
  chainId,
  venueId,
  poolId,
  pairLabel,
  windowChoice,
  fetchImpl = ((input, init) => globalThis.fetch(input, init)) as typeof fetch,
}: {
  chainId: number;
  venueId: string;
  poolId: string;
  pairLabel: string;
  windowChoice: InvestigationWindowChoice;
  fetchImpl?: typeof fetch;
}) {
  const investigation = useAiInvestigation({ chainId, venueId, poolId, windowChoice, fetchImpl });
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex justify-end">
        <AnalyzeButton running={investigation.phase.kind === "running"} onClick={() => void investigation.analyze()} />
      </div>
      <InvestigationBody
        pairLabel={pairLabel}
        chainId={chainId}
        venueId={venueId}
        windowChoice={windowChoice}
        phase={investigation.phase}
        saved={investigation.saved}
        savedState={investigation.savedState}
        onOpenSaved={(id) => void investigation.openSaved(id)}
      />
    </div>
  );
}

function AnalyzeButton({ running, onClick }: { running: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={running}
      className={cn(
        "shrink-0 rounded-[var(--pf-radius)] px-3 py-1.5 pf-t-xs font-medium",
        running ? "cursor-wait bg-pf-accent/10 text-pf-accent" : "bg-pf-accent/15 text-pf-accent hover:bg-pf-accent/25",
      )}
    >
      {running ? "Analyzing…" : "Analyze with DEXOMO AI"}
    </button>
  );
}

function InvestigationBody({
  pairLabel,
  chainId,
  venueId,
  windowChoice,
  phase,
  saved,
  savedState,
  onOpenSaved,
}: {
  pairLabel: string;
  chainId: number;
  venueId: string;
  windowChoice: InvestigationWindowChoice;
  phase: Phase;
  saved: IntelligenceReport[];
  savedState: "loading" | "ready" | "unavailable";
  onOpenSaved: (id: string) => void;
}) {
  const shown = phase.kind === "report" ? phase.report : phase.kind === "running" ? phase.report : null;
  return (
    <section className="min-w-0 border border-pf-line bg-pf-ink-1 p-3" aria-label="DEXOMO AI investigation" aria-busy={phase.kind === "running"}>
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-pf-line pb-2">
        <h3 className="pf-t-sm m-0 font-semibold uppercase tracking-[0.08em] text-pf-fg-1">DEXOMO AI</h3>
        <p className="pf-t-xs m-0 min-w-0 break-words text-pf-fg-3">
          {pairLabel} · chain {chainId} · {venueId} · {windowChoice.label}
        </p>
      </header>
      {phase.kind === "idle" ? (
        <p className="pf-t-sm m-0 mt-3 text-pf-fg-3">
          {savedState === "loading"
            ? "Checking saved reports for this market."
            : saved.length > 0
              ? "Saved reports for this market can be reopened below."
              : "No investigation yet. Analyze uses the signed-in evidence API for this chart window."}
        </p>
      ) : null}
      {savedState === "unavailable" && phase.kind !== "auth" ? (
        <p className="pf-t-sm m-0 mt-3 text-pf-fg-2" role="status">Saved reports could not be loaded.</p>
      ) : null}
      {phase.kind === "auth" ? <p className="pf-t-sm m-0 mt-3 text-pf-fg-2">{phase.message} Sign in to investigate this market.</p> : null}
      {phase.kind === "unsupported" ? <p className="pf-t-sm m-0 mt-3 text-pf-fg-2">{phase.message}</p> : null}
      {phase.kind === "error" ? (
        <p className="pf-t-sm m-0 mt-3 break-words text-pf-fg-2">{phase.message} Analyze with DEXOMO AI again to retry.</p>
      ) : null}
      {phase.kind === "running" ? <p className="pf-t-sm m-0 mt-3 break-words text-pf-fg-2">Running · {phase.label}</p> : null}
      {shown ? (
        <ReportBody
          report={shown}
          evidence={phase.kind === "report" ? phase.evidence : null}
          evidenceNote={phase.kind === "report" ? phase.evidenceNote : null}
          source={phase.kind === "report" ? phase.source : null}
        />
      ) : null}
      {saved.length > 0 ? (
        <div className="mt-3 flex min-w-0 flex-col gap-2">
          <h4 className="pf-t-xs m-0 uppercase tracking-wider text-pf-fg-3">Saved reports</h4>
          <div className="flex min-w-0 flex-col gap-1">
            {saved.map((report) => {
              const open = phase.kind === "report" && phase.report.id === report.id;
              return (
                <button
                  key={report.id}
                  type="button"
                  onClick={() => onOpenSaved(report.id)}
                  disabled={phase.kind === "running"}
                  title={report.id}
                  aria-current={open ? "true" : undefined}
                  className="pf-t-xs max-w-full text-left text-pf-accent underline-offset-2 hover:underline disabled:cursor-wait disabled:opacity-60"
                >
                  Reopen saved {report.status} · {formatSavedWhen(report.generatedAtMs)}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function coverageNotes(report: IntelligenceReport): string[] {
  const summary = report.summary.trim();
  const seen = new Set<string>();
  const notes: string[] = [];
  const add = (value: string) => {
    const text = value.trim();
    if (!text || text === summary || seen.has(text)) return;
    seen.add(text);
    notes.push(text);
  };
  const reasons = Array.isArray(report.health?.reasons) ? report.health.reasons : [];
  const qualityNotes = Array.isArray(report.dataQuality?.notes) ? report.dataQuality.notes : [];
  for (const reason of reasons) add(reason);
  for (const note of qualityNotes) add(note);
  return notes;
}

function evidenceCoverageIncomplete(report: IntelligenceReport): boolean {
  return (
    report.dataQuality.indexerStatus !== "HEALTHY" ||
    report.dataQuality.swapCoverage !== "complete" ||
    report.dataQuality.historyGap === true ||
    report.window.current.coverage !== "complete"
  );
}

function isDisplayEvidence(value: unknown): value is EvidenceRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as EvidenceRecord;
  return typeof record.id === "string" && typeof record.category === "string" && !!record.source && typeof record.source === "object";
}

function ReportBody({
  report,
  evidence,
  evidenceNote,
  source,
}: {
  report: IntelligenceReport;
  evidence: EvidenceRecord[] | null;
  evidenceNote: string | null;
  source: "new" | "saved" | null;
}) {
  const findings = reportFindings(report).filter((finding) => finding.kind !== "token-privilege");
  const verified = findings.filter((finding) => finding.status === "VERIFIED");
  const withheld = findings.filter((finding) => finding.status !== "VERIFIED");
  const confirmedTokenRisk = report.sections.tokenRisk.filter((finding) => finding.status === "VERIFIED");
  const unconfirmedTokenRisk = report.sections.tokenRisk.filter((finding) => finding.status !== "VERIFIED");
  const records = evidence ?? report.evidence;
  const refs = evidenceTxReferences(records);
  const notes = coverageNotes(report);
  const progress = report.proofProgress;
  const partial = Boolean(progress && progress.done === false);
  const coverageBlock = report.status === "BLOCKED" && confirmedTokenRisk.length === 0 && evidenceCoverageIncomplete(report);
  const providerFailure = report.status === "FAILED" && confirmedTokenRisk.length === 0;
  return (
    <div className="mt-3 flex min-w-0 flex-col gap-3 pf-t-sm text-pf-fg-2">
      <p className="m-0 break-words">
        <span className="font-medium text-pf-fg-1">{report.status}</span>
        {partial ? " · partial proofs" : ""}
        {source === "saved" ? " · saved report" : ""}
        {" · "}
        {report.persistence === "sql" ? "saved in the evidence database" : "process memory only"}
        {" · "}
        {formatWhen(report.generatedAtMs)}
      </p>
      {coverageBlock ? (
        <p className="m-0">This BLOCKED result is incomplete evidence coverage, not a confirmed token-risk finding.</p>
      ) : null}
      {providerFailure ? (
        <p className="m-0">This FAILED result is an evidence-provider failure, not a confirmed token-risk finding.</p>
      ) : null}
      <p className="m-0 break-words text-pf-fg-3">
        Window {formatWhen(report.window.current.startMs)} → {formatWhen(report.window.current.endMs)} · coverage {report.window.current.coverage}
      </p>
      <p className="m-0 break-words">
        Freshness {report.dataQuality.indexerStatus} · checkpoint {formatAge(report.dataQuality.checkpointAgeMs)} · lag{" "}
        {report.dataQuality.lagBlocks == null ? "unknown" : `${report.dataQuality.lagBlocks} blocks`} · swap coverage {report.dataQuality.swapCoverage} · history gap{" "}
        {report.dataQuality.historyGap ? "recorded" : "not recorded"}
      </p>
      {partial && progress ? (
        <p className="m-0">Verified {progress.verified} swap proofs. {progress.remaining} remain. Invalidated {progress.invalidated}. The window is not verified.</p>
      ) : null}
      <p className="m-0 break-words text-pf-fg-1">{report.summary}</p>
      {notes.length > 0 ? <FindingList title="Coverage notes" items={notes.map((note) => ({ id: note, text: note }))} /> : null}
      <p className="m-0">Confidence {report.confidence}</p>
      <FindingList title="Verified findings" empty="No verified finding." items={verified.map((finding) => ({ id: finding.id, text: finding.statement }))} />
      {withheld.length > 0 ? <FindingList title="Withheld or rejected" items={withheld.map((finding) => ({ id: finding.id, text: `${finding.status}: ${finding.statement}` }))} /> : null}
      <div>
        <h4 className="pf-t-xs m-0 uppercase tracking-wider text-pf-fg-3">Token risk</h4>
        {confirmedTokenRisk.length === 0 ? <p className="m-0 mt-1">No confirmed token-risk finding.</p> : (
          <ul className="m-0 mt-1 list-disc pl-4">
            {confirmedTokenRisk.map((finding) => <li key={finding.id} className="break-words">{finding.statement}</li>)}
          </ul>
        )}
        {unconfirmedTokenRisk.length > 0 ? (
          <ul className="m-0 mt-1 list-disc pl-4">
            {unconfirmedTokenRisk.map((finding) => <li key={finding.id} className="break-words">{finding.status}: {finding.statement}</li>)}
          </ul>
        ) : null}
      </div>
      {report.contradictions.length > 0 ? <FindingList title="Contradictions" items={report.contradictions.map((item) => ({ id: item.description, text: item.description }))} /> : null}
      <div className="min-w-0">
        <h4 className="pf-t-xs m-0 uppercase tracking-wider text-pf-fg-3">Evidence</h4>
        {evidenceNote ? <p className="m-0 mt-1 break-words">{evidenceNote}</p> : null}
        {records.length > 0 ? (
          <ul className="m-0 mt-1 list-disc pl-4">
            {records.filter(isDisplayEvidence).slice(0, 8).map((record) => {
              const rawTx = typeof record.source.txHash === "string" ? record.source.txHash : "";
              const txHash = TX_HASH.test(rawTx) ? rawTx : "";
              const href = txHash ? explorerUrl("tx", txHash, report.market.chainId) : null;
              return (
                <li key={record.id} className="break-words">
                  {record.category}
                  {record.description ? ` · ${record.description}` : ""}
                  {record.source.name ? ` · ${record.source.name}` : ""}
                  {typeof record.source.blockNumber === "number" ? ` · block ${record.source.blockNumber}` : ""}
                  {rawTx ? (
                    <>
                      {" · "}
                      {txHash && href ? <a href={href} className="text-pf-accent underline-offset-2 hover:underline">{shortAddress(txHash, 8)}</a> : rawTx}
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {records.length > 8 ? <p className="m-0 mt-1 text-pf-fg-3">{records.length - 8} more stored evidence records.</p> : null}
        {refs.length === 0 ? <p className="m-0 mt-1">No transaction reference in the stored evidence.</p> : null}
      </div>
      {report.stages.length > 0 ? (
        <div>
          <h4 className="pf-t-xs m-0 uppercase tracking-wider text-pf-fg-3">Stages</h4>
          <ol className="m-0 mt-1 list-decimal pl-4 text-pf-fg-3">
            {report.stages.map((stage, index) => <li key={`${stage.name}:${index}`} className="break-words">{stage.name} · {stage.status}{stage.detail ? ` · ${stage.detail}` : ""}</li>)}
          </ol>
        </div>
      ) : null}
      {report.limitations.length > 0 ? <FindingList title="Limitations" items={report.limitations.map((item) => ({ id: item, text: item }))} /> : null}
    </div>
  );
}

function FindingList({ title, items, empty }: { title: string; items: Array<{ id: string; text: string }>; empty?: string }) {
  return (
    <div>
      <h4 className="pf-t-xs m-0 uppercase tracking-wider text-pf-fg-3">{title}</h4>
      {items.length === 0 && empty ? <p className="m-0 mt-1">{empty}</p> : (
        <ul className="m-0 mt-1 list-disc pl-4">
          {items.map((item) => <li key={item.id} className="break-words">{item.text}</li>)}
        </ul>
      )}
    </div>
  );
}

/** Chart, interval controls, and the AI action stay on one row. The report sits under the chart. */
export function AiInvestigationChrome({
  chainId,
  venueId,
  poolId,
  pairLabel,
  windowChoice,
  fetchImpl = ((input, init) => globalThis.fetch(input, init)) as typeof fetch,
  children,
}: {
  chainId: number;
  venueId: string;
  poolId: string;
  pairLabel: string;
  windowChoice: InvestigationWindowChoice;
  fetchImpl?: typeof fetch;
  children: (parts: { button: ReactNode; panel: ReactNode }) => ReactNode;
}) {
  const investigation = useAiInvestigation({ chainId, venueId, poolId, windowChoice, fetchImpl });
  return children({
    button: <AnalyzeButton running={investigation.phase.kind === "running"} onClick={() => void investigation.analyze()} />,
    panel: (
      <InvestigationBody
        pairLabel={pairLabel}
        chainId={chainId}
        venueId={venueId}
        windowChoice={windowChoice}
        phase={investigation.phase}
        saved={investigation.saved}
        savedState={investigation.savedState}
        onOpenSaved={(id) => void investigation.openSaved(id)}
      />
    ),
  });
}
