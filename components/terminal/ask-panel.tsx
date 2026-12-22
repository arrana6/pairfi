"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { INTEL_WINDOWS } from "@/lib/intel/constants";
import type { IntelWindowId } from "@/lib/intel/constants";
import { ASK_MAX_QUESTION_LENGTH, reportClaims } from "@/lib/intel/report-contract";
import { askMarketKey, chainLabel, fetchResearch, safeEvidenceUrl, uiFailure, venueLabel, watchFromAsk, type AskMarket, type AskUiError, type ResearchResult } from "@/lib/terminal/ask";
import type { MarketScope } from "@/lib/terminal/market-scope";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";

const button = "inline-flex min-h-10 items-center justify-center rounded-lg border border-[#282D35] px-3 py-2 text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 motion-reduce:transition-none";
const secondary = `${button} bg-[#20242B] text-[#F8FAFC] hover:bg-[#1B1F26]`;
const input = "mt-1 w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-primary md:text-sm";

export function AskPanel({ market, onCreateWatch, surface = "host" }: { market: AskMarket; onCreateWatch: (scope: MarketScope) => void; surface?: "host" | "terminal" }) {
  // Remount before rendering a different market: an old response cannot acquire a new header.
  return <MarketResearch key={askMarketKey(market)} market={market} onCreateWatch={onCreateWatch} surface={surface} />;
}

function MarketResearch({ market, onCreateWatch, surface }: { market: AskMarket; onCreateWatch: (scope: MarketScope) => void; surface: "host" | "terminal" }) {
  const [side, setSide] = useState(market.assetSide);
  const [window, setWindow] = useState<IntelWindowId>("24h");
  const selected = { ...market, assetSide: side, asset: side === "base" ? market.baseToken : market.quoteToken };
  return (
    <section id="ask-pairfi" className={surface === "terminal" ? "min-w-0 scroll-mt-6 space-y-3 border border-pf-line bg-pf-ink-1 p-3 [overflow-wrap:anywhere]" : "min-w-0 scroll-mt-6 space-y-4 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]"} aria-labelledby="ask-title">
      <header>
        <p className={surface === "terminal" ? "pf-t-micro uppercase tracking-wider text-pf-fg-3" : "text-xs uppercase tracking-wider text-muted-foreground"}>Market intelligence</p>
        <h2 id="ask-title" className={surface === "terminal" ? "pf-t-lg m-0 mt-1 font-semibold text-pf-fg-1" : "mt-1 text-lg font-semibold"}>Ask DEXOMO</h2>
        <p className={surface === "terminal" ? "pf-t-sm m-0 mt-1 text-pf-fg-3" : "mt-1 text-sm text-muted-foreground"}>Investigate this market with cited observations. Public research · no sign-in needed.</p>
      </header>
      <div className={surface === "terminal" ? "border border-pf-line bg-pf-ink-0/40 p-3" : "rounded-lg border bg-muted/30 p-3"}>
        <p className={surface === "terminal" ? "pf-t-sm m-0 font-medium text-pf-fg-1" : "text-sm font-medium"}>{market.pairLabel} · {venueLabel(market.venueId)}</p>
        <p className={surface === "terminal" ? "pf-t-xs m-0 mt-1 text-pf-fg-3" : "mt-1 text-xs text-muted-foreground"}>{chainLabel(market.chainId)} · Pool {short(market.poolId)}</p>
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-primary">Inspect exact market identity</summary>
          <dl className="mt-2 grid min-w-0 gap-2 sm:grid-cols-[auto_1fr]">
            {Object.entries({ Chain: market.chainId, Venue: market.venueId, Pool: market.poolId, "Market key": market.marketKey, "Base asset": market.baseToken, "Quote asset": market.quoteToken, "Selected asset": selected.asset, "Asset side": side, Window: window }).map(([label, value]) => <div className="contents" key={label}><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 break-all font-mono">{value}</dd></div>)}
          </dl>
        </details>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm">Analyze asset side
          <select className={input} value={side} onChange={event => setSide(event.target.value as "base" | "quote")}>
            <option value="base">Base · {short(market.baseToken)}</option>
            <option value="quote">Quote · {short(market.quoteToken)}</option>
          </select>
        </label>
        <label className="min-w-0 text-sm">Research window
          <select className={input} value={window} onChange={event => setWindow(event.target.value as IntelWindowId)}>
            {INTEL_WINDOWS.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">Ask supports 1h, 6h, 24h and 7d. A 5m or 15m question cannot be answered in another window. Changing market, side or window clears the previous research.</p>
      <ResearchSession key={`${askMarketKey(selected)}:${window}`} market={selected} window={window} onCreateWatch={onCreateWatch} />
    </section>
  );
}

type State = { kind: "idle" } | { kind: "loading"; mode: "ask" | "dyor" } | { kind: "error"; error: AskUiError } | { kind: "ready"; result: ResearchResult };
function ResearchSession({ market, window, onCreateWatch }: { market: AskMarket; window: IntelWindowId; onCreateWatch: (scope: MarketScope) => void }) {
  const [question, setQuestion] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [lastRequest, setLastRequest] = useState<{ question?: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => { if (state.kind === "ready" || state.kind === "error") outcome.current?.focus(); }, [state]);

  async function submit(raw?: string) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setLastRequest({ question: raw });
    setState({ kind: "loading", mode: raw === undefined ? "dyor" : "ask" });
    try {
      const result = await fetchResearch(market, window, raw, controller.signal);
      if (!controller.signal.aborted && active.current === controller) setState({ kind: "ready", result });
    } catch (error) {
      if (!controller.signal.aborted && active.current === controller) setState({ kind: "error", error: uiFailure(error) });
    }
  }
  const examples = ["Why is this moving?", `What changed in ${window}?`, "Is volume accelerating?", "What risks are visible?", "What evidence contradicts the trend?", "Are there unusual wallet movements?", "What data is unavailable?", "Why Now?"];
  const loading = state.kind === "loading";
  return (
    <div className="min-w-0 space-y-4">
      <form onSubmit={event => { event.preventDefault(); void submit(question); }} className="space-y-3">
        <label className="block text-sm" htmlFor="ask-question">Question about this market</label>
        <textarea id="ask-question" ref={field} className={`${input} min-h-24`} value={question} maxLength={ASK_MAX_QUESTION_LENGTH} required aria-describedby="ask-input-hint" placeholder="What does the available evidence show?" onChange={event => setQuestion(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (question.trim() && !loading) void submit(question); }
        }} />
        <p id="ask-input-hint" className="text-xs text-muted-foreground">Enter to ask · Shift+Enter for a new line. Examples fill the question; they do not submit it.</p>
        <div className="flex flex-wrap gap-2" aria-label="Example questions">
          {examples.map(example => <button type="button" key={example} className="min-h-9 rounded-md border px-2 py-1 text-left text-xs text-primary focus-visible:outline-2 focus-visible:outline-primary" onClick={() => { setQuestion(example); field.current?.focus(); }}>{example}</button>)}
        </div>
        <button type="submit" disabled={loading || !question.trim()} className={`${button} w-full border-transparent bg-white text-[#07090D] hover:bg-[#E7E9ED] active:bg-[#D8DCE2] sm:w-auto`}>{loading ? "Loading evidence…" : "Ask DEXOMO"}</button>
      </form>
      {loading ? <p role="status" className="text-sm" aria-live="polite">{state.mode === "dyor" ? "Loading DYOR" : "Checking evidence"} for {market.pairLabel} · {market.assetSide} · {window}…</p> : null}
      <div ref={outcome} tabIndex={-1} className="min-w-0 rounded-md focus-visible:outline-2 focus-visible:outline-primary" aria-busy={loading}>
        {state.kind === "error" ? <div role="alert" className="space-y-2 rounded-lg border border-amber-500/50 p-3" data-ask-error={state.error.code}>
          <h3 className="font-medium">{state.error.title}{state.error.status ? ` (${state.error.status})` : ""}</h3>
          <p className="text-sm">{state.error.message}</p>
          {state.error.status === 409 || state.error.status === 404 ? <Link href={TERMINAL_HOME_HREF} className={secondary}>Select a market in Terminal</Link> : null}
        </div> : null}
        {state.kind === "ready" ? <ResearchAnswer result={state.result} /> : null}
      </div>
      <nav className="flex flex-col gap-2 sm:flex-row sm:flex-wrap" aria-label="Research next actions">
        {lastRequest && !loading ? <button type="button" className={secondary} onClick={() => void submit(lastRequest.question)}>Retry {lastRequest.question === undefined ? "DYOR" : "question"}</button> : null}
        <button type="button" className={secondary} disabled={loading} onClick={() => void submit()}>Open DYOR</button>
        <a className={secondary} href={market.marketHref}>View market</a>
        <button type="button" className={secondary} onClick={() => { try { onCreateWatch(watchFromAsk(market, window)); } catch (error) { setState({ kind: "error", error: uiFailure(error) }); } }}>Create Watch</button>
      </nav>
      <p className="text-xs text-muted-foreground">Create Watch opens the existing rule review. Nothing is saved until you choose Save. Research windows do not change the Watch engine’s supported rules.</p>
    </div>
  );
}

export function ResearchAnswer({ result }: { result: ResearchResult }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer); }, []);
  const meta = result.kind === "ask" ? result.body.context.reportMetadata : result.body;
  const evidence = result.kind === "ask" ? result.body.context.evidence : result.body.evidence;
  const observations = result.kind === "ask" ? result.body.draft.observations : reportClaims(result.body).map(claim => ({ ...claim, text: claim.text }));
  const unknowns = result.kind === "ask" ? [...new Set([...result.body.context.unknowns, ...result.body.draft.unknowns])] : Object.entries(meta.dataAvailability).filter(([, state]) => state !== "available").map(([name, state]) => `${name}: ${state}`);
  const stale = meta.sources.some(source => source.sourceTimestamp && now - Date.parse(source.sourceTimestamp) > 900_000) || (result.kind === "dyor" && result.body.metrics.some(row => row.metric.freshness.status === "stale"));
  const undated = meta.sources.some(source => ["available", "partial"].includes(source.status) && !source.sourceTimestamp);
  return <article className="min-w-0 space-y-4 rounded-lg border p-3 text-sm" data-ask-result={meta.status}>
    <header className="space-y-1">
      <h3 className="font-semibold">{result.kind === "ask" ? "Evidence-grounded answer" : "DYOR · exact market"}</h3>
      {result.kind === "ask" ? <p className="text-xs text-muted-foreground">Question: {result.body.context.question}</p> : null}
      <p className="text-xs text-muted-foreground">Generated <time dateTime={meta.generatedAt}>{meta.generatedAt}</time> · {meta.requestedWindow} · {meta.completeness} coverage</p>
      <p className="text-xs text-muted-foreground">Window: {meta.effectiveWindow.start} → {meta.effectiveWindow.end}</p>
    </header>
    {meta.status !== "available" || meta.completeness !== "complete" || meta.effectiveWindow.completeness !== "complete" || meta.truncated ? <p role="status" className="rounded-md border border-amber-500/50 p-2">{meta.status === "unavailable" ? "Evidence unavailable" : "Partial evidence"} · status={meta.status}. Missing coverage limits this answer.{meta.truncated ? " Results are truncated." : ""}</p> : null}
    {stale ? <p role="status" className="rounded-md border border-amber-500/50 p-2">Stale evidence: source timestamps are older than 15 minutes or metrics are marked stale. Historical observations do not establish the current state.</p> : null}
    {undated ? <p role="status">Some evidence has no source timestamp. Its freshness is unknown.</p> : null}
    {result.kind === "ask" ? <p className="whitespace-pre-wrap">{result.body.draft.summary}</p> : null}
    <section><h4 className="font-medium">Supporting observations</h4>
      {observations.length === 0 ? <p>No supported observations are available.</p> : null}
      <ul className="mt-2 space-y-3">{observations.map((observation, i) => <li key={i} className="space-y-1">
        <p>{observation.text}</p>
        <p className="text-xs text-muted-foreground">Evidence quality: {observation.evidenceQuality}. {observation.qualityReasons?.join(" ")}</p>
        <div className="flex flex-wrap gap-2">{observation.evidenceIds.map(id => <a className="text-xs text-primary underline" href={`#ask-evidence-${encodeURIComponent(id)}`} key={id}>Evidence {id}</a>)}</div>
      </li>)}</ul>
      <p className="mt-2 text-xs text-muted-foreground">Quality describes evidence completeness, not a probability of profit.</p>
    </section>
    <Lines title="Contradictions" lines={meta.contradictions} empty="No contradictions supplied. This does not establish that none exist." />
    <Lines title="Limitations" lines={meta.limitations} empty="No additional limitations supplied." />
    <Lines title="Unknowns" lines={unknowns} empty="No additional unknowns supplied; cause is not established by correlation." />
    <Lines title="Coverage gaps" lines={[...new Set([...meta.gaps, ...meta.effectiveWindow.gaps])]} />
    <Lines title="Evidence coverage by area" lines={Object.entries(meta.dataAvailability).map(([name, availability]) => `${name}: ${availability}`)} />
    <section><h4 className="font-medium">Source availability</h4><ul className="mt-2 space-y-3">
      {meta.sources.map(source => <li key={source.id} className="rounded-md border p-2 text-xs">
        <p>{source.id} · {source.status} · completeness: {source.completeness}{source.truncated ? " · truncated" : ""}</p>
        <p>Source time: {source.sourceTimestamp ?? "unknown"} · Retrieved: {source.retrievedAt}</p>
        {source.reason ? <p>{source.reason}</p> : null}
        {source.gaps.map(gap => <p key={gap}>{gap}</p>)}
        {source.watermarks.map((mark, i) => <p key={i}>{mark.name} · Block {mark.blockNumber ?? "unknown"} · {mark.timestamp ?? "time unknown"}{mark.blockHash ? ` · ${mark.blockHash}` : ""}</p>)}
      </li>)}
    </ul></section>
    <section><h4 className="font-medium">Evidence</h4><ul className="mt-2 space-y-3">
      {evidence.map(record => { const href = safeEvidenceUrl(record.url); return <li id={`ask-evidence-${encodeURIComponent(record.id)}`} key={record.id} className="min-w-0 scroll-mt-6 rounded-md border p-2 text-xs">
        <p className="font-medium">{record.sourceName} · {record.id}</p><p className="mt-1">{record.rawFact}</p>
        <p className="mt-1 text-muted-foreground">Source time: {record.timestamp ?? "unknown"} · Retrieved: {record.retrievedAt} · {record.completeness ?? "unknown"} · Quality {record.evidenceQuality ?? "unknown"}</p>
        {record.txHash ? <p className="break-all">Transaction: {record.txHash}</p> : null}
        {record.blockNumber ? <p>Block: {record.blockNumber}</p> : null}
        {href ? <a className="mt-1 inline-block break-all text-primary underline" href={href} target="_blank" rel="noreferrer">Open source · {href}</a> : null}
        <details className="mt-2"><summary className="cursor-pointer">Inspect provenance and operands</summary><pre className="mt-1 whitespace-pre-wrap break-all">{JSON.stringify(record.structuredFact, null, 2)}</pre></details>
      </li>; })}
    </ul></section>
    {result.kind === "dyor" ? <section><h4 className="font-medium">Reported metrics</h4><ul className="mt-2 space-y-2">{result.body.metrics.map((row, i) => <li key={i} className="text-xs">{row.name}: {row.metric.value ?? "unavailable"} {row.metric.value !== null ? row.metric.unit : ""} · {row.metric.availability} · {row.metric.freshness.status}{row.metric.reason ? ` · ${row.metric.reason}` : ""}</li>)}</ul></section> : null}
  </article>;
}
function Lines({ title, lines, empty }: { title: string; lines: string[]; empty?: string }) {
  if (!lines.length && !empty) return null;
  return <section><h4 className="font-medium">{title}</h4>{lines.length ? <ul className="mt-1 list-inside list-disc space-y-1">{lines.map((line, i) => <li key={i}>{line}</li>)}</ul> : <p className="text-muted-foreground">{empty}</p>}</section>;
}
function short(value: string) { return value.length > 20 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value; }
