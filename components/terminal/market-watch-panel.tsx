"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createAgentAction } from "@/lib/agents/definitions/actions";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { previewInstruction, supportedPhraseHint, type InstructionPreview } from "@/lib/terminal/instruction-preview";
import type { MarketScope } from "@/lib/terminal/market-scope";
import { customDraft, presetDraft, WATCH_PRESETS, type WatchId, type AgentDraftBody } from "@/lib/terminal/watches";

const EXAMPLES = [
  "Alert me if 15m volume doubles while liquidity stays stable.",
  "Tell me if whales start selling while price rises.",
  "Notify me if liquidity drops more than 10%.",
] as const;

export function MarketWatchPanel({ scope, createHref = null, surface = "host" }: { scope: MarketScope | null; createHref?: string | null; surface?: "host" | "terminal" }) {
  const terminalSurface = surface === "terminal";
  return (
    <section id="market-watch" tabIndex={-1} className={terminalSurface ? "min-w-0 space-y-3 border border-pf-line bg-pf-ink-1 p-3" : "min-w-0 space-y-4 rounded-xl border bg-card p-4"} aria-labelledby="market-watch-title" data-market-watch="true" data-pool-watcher="true">
      <div>
        <h2 id="market-watch-title" className={terminalSurface ? "pf-t-sm m-0 font-semibold text-pf-fg-1" : "text-sm font-semibold tracking-tight"}>Pool Watcher</h2>
        <p className={terminalSurface ? "pf-t-sm m-0 mt-1 text-pf-fg-3" : "mt-1 text-sm text-muted-foreground"}>
          {scope
            ? `Attached to ${scope.pairLabel}. Saving creates an agent in pairfi_agents. This is not the browser Watchlist.`
            : "No specific market is selected on this page, so Pool Watcher cannot attach one. The browser Watchlist is separate."}
        </p>
        {createHref ? <Link href={createHref} className="mt-3 inline-flex h-9 items-center rounded-lg border px-3 text-sm text-primary" data-pool-watcher-create="true">Create Pool Watcher</Link> : null}
      </div>
      {scope?.research ? <div className="min-w-0 space-y-1 rounded-md border p-3 text-xs [overflow-wrap:anywhere]" data-watch-handoff="true">
        <p>Review Watch for chain {scope.chainId} · {scope.venueId} · {scope.research.assetSide} asset</p>
        <p>Market: {scope.research.marketKey}</p><p>Asset: {scope.asset}</p>
        <p>Base: {scope.research.baseToken} · Quote: {scope.research.quoteToken}</p>
        <p>Research window: {scope.research.window}. This is research context; the existing Watch rule and cadence are reviewed separately below.</p>
      </div> : null}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {WATCH_PRESETS.filter((preset) => preset.id !== "custom").map((preset) => (
          <li key={preset.id} className="min-w-0 rounded-md border p-3" data-watch={preset.id} data-watch-supported={preset.supported ? "true" : "false"}>
            <p className="text-sm font-medium">{preset.label}</p>
            <p className="mt-1 text-xs text-muted-foreground">{preset.detail}</p>
          </li>
        ))}
      </ul>
      <PersonalAccess
        title="Save a watch"
        body="Sign in to watch this market or save a written instruction. Pair Scout, DYOR, and public market pages stay open without an account."
      >
        <SignedInWatch scope={scope} />
      </PersonalAccess>
    </section>
  );
}

function SignedInWatch({ scope }: { scope: MarketScope | null }) {
  const [review, setReview] = useState<{ id: WatchId; draft: AgentDraftBody } | null>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (review) reviewRef.current?.focus(); }, [review]);
  const [message, setMessage] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<WatchId | null>(null);
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState("");
  const [anywhere, setAnywhere] = useState(scope == null);
  const activeScope = scope && !anywhere ? scope : null;
  const preview = useMemo(() => (text.trim() ? previewInstruction(text, activeScope) : null), [text, activeScope]);

  function savePreset(id: WatchId) {
    if (!scope) {
      setMessage("Choose a market before saving a one-click watch.");
      return;
    }
    const built = presetDraft(id, scope);
    if (!built.ok) {
      setMessage(built.reason);
      return;
    }
    setReview({ id, draft: built.draft });
  }

  function saveCustom() {
    if (!preview) {
      setMessage("Write an instruction first.");
      return;
    }
    const built = customDraft({ text, scope: activeScope, preview });
    if (!built.ok) {
      setMessage(built.reason);
      return;
    }
    setReview({ id: "custom", draft: built.draft });
  }

  function submit(id: WatchId, draft: unknown) {
    setMessage(null);
    setPendingId(id);
    startTransition(async () => {
      const result = await createAgentAction(draft);
      if (result?.ok === false) setMessage(result.error);
      setPendingId(null);
    });
  }

  return (
    <div className="space-y-4">
      {scope ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {WATCH_PRESETS.filter((preset) => preset.supported && preset.id !== "custom").map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="inline-flex h-10 w-full items-center justify-center rounded-lg border px-3 text-sm disabled:opacity-50 sm:w-auto"
              disabled={pending}
              onClick={() => savePreset(preset.id)}
            >
              {`Review ${preset.label}`}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">One-click watches need a specific market. A written watch can still search anywhere.</p>
      )}
      <p className="text-xs text-muted-foreground">Social stays listed above and cannot be saved. These buttons use the existing agent templates and filters.</p>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          saveCustom();
        }}
      >
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Custom watch</legend>
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name="watch-range" checked={scope != null && !anywhere} disabled={scope == null} onChange={() => { setAnywhere(false); setReview(null); }} />
            Attach this market to Pool Watcher
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name="watch-range" checked={anywhere} onChange={() => { setAnywhere(true); setReview(null); }} />
            Find this setup anywhere
          </label>
        </fieldset>
        <label className="block text-sm">
          Instruction
          <textarea
            className="mt-1 min-h-24 w-full rounded-lg border bg-transparent px-2.5 py-2 text-base md:text-sm"
            value={text}
            maxLength={2000}
            onChange={(event) => { setText(event.target.value); setReview(null); }}
            placeholder="Watch volume growth while liquidity stays healthy."
          />
        </label>
        <div className="flex flex-col gap-2">
          {EXAMPLES.map((example) => (
            <button key={example} type="button" className="text-left text-xs text-primary" onClick={() => { setText(example); setReview(null); }}>
              Try: {example}
            </button>
          ))}
        </div>
        {preview ? <Preview preview={preview} /> : <p className="text-xs text-muted-foreground">{supportedPhraseHint()}</p>}
        <button
          type="submit"
          className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-white hover:bg-[#E7E9ED] px-3 text-sm text-[#07090D] disabled:opacity-50 sm:w-auto"
          disabled={pending || !preview?.ok}
        >
          {pendingId === "custom" ? "Saving…" : "Review supported signals"}
        </button>
      </form>
      {review ? <div ref={reviewRef} tabIndex={-1} className="min-w-0 space-y-3 rounded-md border p-3 [overflow-wrap:anywhere]" data-watch-review="true">
        <h3 className="text-sm font-medium">Review before Save</h3>
        <p className="text-sm">{review.draft.name} · Cadence: {review.draft.schedulePreset}</p>
        <p className="whitespace-pre-wrap text-xs">{review.draft.instructions}</p>
        <details open><summary className="text-sm">Rule filters</summary><dl className="mt-2 space-y-1 text-xs">{Object.entries(review.draft.strategyConfig).map(([name, value]) => <div className="flex flex-wrap justify-between gap-2" key={name}><dt>{name}</dt><dd>{value == null ? "not set" : typeof value === "object" ? JSON.stringify(value) : String(value)}</dd></div>)}</dl></details>
        <p className="text-xs text-muted-foreground">These are the existing supported Watch signals and filters. Saving does not establish source readiness or live monitoring acceptance.</p>
        <div className="flex flex-wrap gap-2"><button type="button" className="rounded-lg border px-3 py-2 text-sm" disabled={pending} onClick={() => submit(review.id, review.draft)}>{pending ? "Saving…" : "Save Watch"}</button><button type="button" className="rounded-lg border px-3 py-2 text-sm" disabled={pending} onClick={() => setReview(null)}>Cancel review</button></div>
      </div> : null}
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  );
}

function Preview({ preview }: { preview: InstructionPreview }) {
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm" data-instruction-preview={preview.ok ? "ready" : "blocked"}>
      {preview.ok ? (
        <p>Supported signals: {preview.signalLabels.join(", ")}.</p>
      ) : (
        <p>{preview.reason ?? "This instruction did not match a supported signal."}</p>
      )}
      {preview.gaps.map((gap) => (
        <p key={gap} className="text-amber-200">{gap}</p>
      ))}
      {!preview.ok ? <p className="text-muted-foreground">{supportedPhraseHint()}</p> : null}
    </div>
  );
}
