import Link from "next/link";
import type { ReactNode } from "react";
import { AttachedMarketSnapshotPanel } from "@/components/agents/attached-market-snapshot";
import { SuggestionFeedback } from "@/components/agents/definitions/suggestion-feedback";
import type { AttachedMarketSnapshot } from "@/lib/agents/attached-market-read";
import { resultsFromRuns, type PrivateProposalView, type PrivateResultsPage, type PrivateSuggestionView } from "@/lib/agents/definitions/private-results";
import { emptyOwnerFeedback, knownLogicVersion, type OwnerFeedback } from "@/lib/agents/feedback-model";
import type { MyAgentDetail } from "@/lib/agents/definitions/service";

export function AgentResultsLoading() {
  return <p className="text-sm text-muted-foreground" data-results-status="loading">Loading results…</p>;
}

export function UserAgentDetail({
  detail,
  controls,
  marketSnapshot = null,
}: {
  detail: MyAgentDetail;
  controls?: ReactNode;
  marketSnapshot?: AttachedMarketSnapshot | null;
}) {
  const feedback = detail.ownerFeedback ?? emptyOwnerFeedback();
  const results = detail.results ?? resultsFromRuns({
    agentId: detail.id,
    runs: [],
    discoveries: detail.discoveriesList,
    suggestions: detail.suggestionsList,
    proposals: detail.proposalsList,
  });
  const next = nextResultsHref(detail.id, results);
  return (
    <article className="mx-auto w-full min-w-0 max-w-3xl space-y-8 pb-24 lg:pb-0" data-user-agent={detail.id}>
      <p className="text-sm">
        <Link href="/agents" className="text-muted-foreground hover:text-foreground">
          All agents
        </Link>
      </p>
      <header className="space-y-3">
        <p className="kicker text-primary">My Agents</p>
        <h1 className="text-3xl font-semibold tracking-tight">{detail.name}</h1>
        <p className="text-sm text-muted-foreground">{detail.templateDescription}</p>
        {controls}
      </header>

      <Section id="overview" title="Overview">
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <Fact label="Template" value={detail.templateTitle} />
          <Fact label="Market" value={detail.scopeLabel ?? "Market scope not recorded"} />
          <Fact label="State" value={detail.enabled ? "Enabled" : "Paused"} />
          <Fact label="Activity" value={detail.activityLabel ?? (detail.running ? "Running" : "Idle")} />
          <Fact label="Schedule" value={detail.scheduleLabel} />
          <Fact label="Last run" value={detail.lastRunLabel} />
          <Fact label="Next run" value={detail.nextRunLabel} />
          <Fact label="Signal" value={detail.signalLabel ?? "Not recorded"} />
          <Fact label="Match" value={detail.matchLabel ?? "Not recorded"} />
          <Fact label="Latest suggestion" value={detail.latestSuggestionLabel ?? "Not recorded"} />
          <Fact label="Latest result" value={detail.latestResult} />
          <Fact label="Discoveries" value={String(detail.discoveries)} />
          <Fact label="Suggestions" value={String(detail.suggestions)} />
          <div className="sm:col-span-2">
            <Fact label="Latest scan" value={detail.scanSummary} />
          </div>
          {detail.latestResult === "Requested" ? (
            <div className="sm:col-span-2">
              <Fact label="Scan" value="Waiting for the agents worker. This request has not scanned yet." />
            </div>
          ) : null}
        </dl>
        <p className="text-sm text-muted-foreground">Supported signals: {detail.signalLabels.join(", ")}</p>
        {detail.marketHref ? (
          <Link href={detail.marketHref} className="text-sm text-primary">
            Open market
          </Link>
        ) : null}
        {detail.marketHref ? (
          marketSnapshot ? (
            <AttachedMarketSnapshotPanel snapshot={marketSnapshot} />
          ) : (
            <p className="text-sm text-muted-foreground" data-attached-market-snapshot="unloaded">
              Attached market metrics were not loaded. No figures are invented.
            </p>
          )
        ) : null}
        <p className="text-sm text-muted-foreground">Email delivery is prepared. No email provider is configured, so this agent does not send email.</p>
      </Section>

      <Section id="instructions" title="Instructions">
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" data-instructions>
          {detail.instructions}
        </p>
      </Section>

      <Section id="strategy" title="Strategy">
        <dl className="space-y-2 text-sm">
          {detail.strategy.map((row) => (
            <div key={row.label} className="flex flex-col gap-1 border-b py-2 sm:flex-row sm:justify-between">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="min-w-0 break-words sm:text-right">{row.value}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="schedule" title="Schedule">
        <p className="text-sm">{detail.scheduleLabel}</p>
        <p className="text-sm text-muted-foreground">This agent uses a preset schedule.</p>
      </Section>

      <Section id="recent-runs" title="Recent Runs">
        <p className="text-sm text-muted-foreground">History is the runs and activity recorded for this agent.</p>
        {detail.runs.length === 0 ? (
          <Empty>No runs yet.</Empty>
        ) : (
          <ul className="space-y-2">
            {detail.runs.map((run) => (
              <li key={run.id} data-run={run.id} className="space-y-2 rounded-md border p-3 text-sm">
                <p className="font-medium">{run.statusLabel}</p>
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Fact label="Started" value={run.startedLabel} />
                  <Fact label="Completed" value={run.completedLabel} />
                  <div className="sm:col-span-2">
                    <Fact label="Scan" value={run.scanSummary} />
                  </div>
                  <Fact label="Assets" value={run.scannedAssetsLabel} />
                  <Fact label="Pools" value={run.scannedPoolsLabel} />
                  <Fact label="Wallets" value={run.scannedWalletsLabel} />
                  <Fact label="Transfers" value={run.transfersLabel} />
                  <Fact label="Signals" value={String(run.signalsGenerated)} />
                  <Fact label="Suggestions" value={String(run.suggestionsCreated)} />
                  <Fact label="Error" value={run.errorSummary ?? "—"} />
                </dl>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="results" title="Results">
        <ResultsStatus results={results} />
        {results.selection === "unavailable" ? <p data-suggestion-selection="unavailable">That result is not on this agent.</p> : null}
        {results.selectedSuggestion ? <SelectedSuggestion item={results.selectedSuggestion} feedback={feedback} /> : null}
        {results.selectedProposal ? <SelectedProposal item={results.selectedProposal} /> : null}
        {next ? (
          <Link href={next} className="text-sm text-primary">
            Next results
          </Link>
        ) : null}
      </Section>

      <Section id="signals" title="Signals">
        {results.signals.length === 0 ? (
          <Empty>No signals yet.</Empty>
        ) : (
          <ul className="space-y-2">
            {results.signals.map((signal) => (
              <li key={signal.id} data-signal={signal.id} data-run-id={signal.runId} data-agent-id={signal.agentId} className="space-y-1 rounded-md border px-3 py-2 text-sm">
                <p className="break-words">{signal.title}</p>
                {signal.explanation ? <p data-explanation={signal.id}>{signal.explanation}</p> : null}
                <p data-evidence={signal.id} className="text-muted-foreground">{signal.evidenceLabel}</p>
                <p className="text-muted-foreground">Run {signal.runId}</p>
                <time dateTime={signal.createdAt}>{signal.createdAtLabel}</time>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="explanations" title="Explanations">
        {results.explanations.length === 0 ? (
          <Empty>No explanations yet.</Empty>
        ) : (
          <ul className="space-y-2">
            {results.explanations.map((row) => (
              <li key={row.id} data-explanation-row={row.id} data-run-id={row.runId ?? ""} data-agent-id={row.agentId} className="rounded-md border px-3 py-2 text-sm">
                <p className="whitespace-pre-wrap break-words">{row.text}</p>
                <time dateTime={row.createdAt} className="text-muted-foreground">{row.createdAtLabel}</time>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="discoveries" title="Discoveries">
        <RelatedList items={detail.discoveriesList} empty="No discoveries yet." />
      </Section>
      <Section id="suggestions" title="Suggestions">
        {results.suggestions.length === 0 ? (
          <Empty>No suggestions yet.</Empty>
        ) : (
          <ul className="space-y-2">
            {results.suggestions.map((item) => (
              <li key={item.id} data-suggestion={item.id} data-selected={results.selectedSuggestion?.id === item.id ? "true" : "false"} className="space-y-1 rounded-md border px-3 py-2 text-sm">
                <ResultBody item={item} feedback={feedback} />
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section id="pair-proposals" title="Pair Proposals">
        {results.proposals.length === 0 ? (
          <Empty>No pair proposals yet.</Empty>
        ) : (
          <ul className="space-y-2">
            {results.proposals.map((item) => (
              <li key={item.id} data-proposal={item.id} data-selected={results.selectedProposal?.id === item.id ? "true" : "false"} className="space-y-1 rounded-md border px-3 py-2 text-sm">
                <ResultBody item={item} />
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section id="activity" title="Activity">
        {detail.activity.length === 0 ? (
          <Empty>No activity yet.</Empty>
        ) : (
          <ul className="space-y-2">
            {detail.activity.map((event) => (
              <li key={event.id} data-activity={event.kind} className="flex flex-col gap-1 rounded-md border px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                <span>{event.label}</span>
                <time dateTime={event.createdAt} className="text-muted-foreground">
                  {event.createdAtLabel}
                </time>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </article>
  );
}

function ResultsStatus({ results }: { results: PrivateResultsPage }) {
  if (results.status === "pending") return <p data-results-status="pending">This run is still in progress.</p>;
  if (results.status === "error") return <p data-results-status="error">{results.errorSummary ?? "This run failed."}</p>;
  if (results.status === "empty") return <p data-results-status="empty">No results yet.</p>;
  return <p data-results-status="completed">Completed with results.</p>;
}

function SelectedSuggestion({ item, feedback }: { item: PrivateSuggestionView; feedback: OwnerFeedback }) {
  return (
    <article data-suggestion-selection="selected" data-selected-suggestion={item.id} className="space-y-2 rounded-md border p-3 text-sm">
      <h3 className="font-medium">Selected result</h3>
      <ResultBody item={item} feedback={feedback} />
    </article>
  );
}

function SelectedProposal({ item }: { item: PrivateProposalView }) {
  return (
    <article data-suggestion-selection="selected" data-selected-proposal={item.id} className="space-y-2 rounded-md border p-3 text-sm">
      <h3 className="font-medium">Selected result</h3>
      <ResultBody item={item} />
    </article>
  );
}

function ResultBody({ item, feedback }: { item: PrivateSuggestionView | PrivateProposalView; feedback?: OwnerFeedback }) {
  return (
    <>
      <p className="break-words">{item.title}</p>
      {"explanation" in item && item.explanation ? <p className="whitespace-pre-wrap break-words">{item.explanation}</p> : null}
      <p data-result-status={item.status}>Status {item.status}</p>
      <p data-evidence={item.id}>{item.evidenceLabel}</p>
      <p className="text-muted-foreground">Run {item.runId ?? "not recorded"} · Agent {item.agentId}</p>
      <time dateTime={item.createdAt}>{item.createdAtLabel}</time>
      <Handoff item={item} />
      {"explanation" in item && feedback ? (
        <SuggestionFeedback
          agentId={item.agentId}
          suggestionId={item.id}
          logicVersion={knownLogicVersion(item.evidence)}
          feedback={feedback}
        />
      ) : null}
      <p>
        <Link href={item.resultHref}>Open this result</Link>
      </p>
    </>
  );
}

function Handoff({ item }: { item: PrivateSuggestionView | PrivateProposalView }) {
  return (
    <p className="flex flex-wrap gap-3">
      {item.dyorHref ? <Link data-dyor-href={item.dyorHref} href={item.dyorHref}>Open DYOR</Link> : null}
      {item.pairBuilderHref ? <Link data-pair-builder-href={item.pairBuilderHref} href={item.pairBuilderHref}>Open Pair Builder</Link> : null}
      {item.marketHref ? <Link data-market-href={item.marketHref} href={item.marketHref}>Open market</Link> : null}
    </p>
  );
}

function nextResultsHref(agentId: string, results: PrivateResultsPage): string | null {
  if (!results.nextCursor) return null;
  const params = new URLSearchParams({ cursor: results.nextCursor });
  const selected = results.selectedSuggestion?.id ?? results.selectedProposal?.id;
  if (selected) params.set("suggestion", selected);
  return `/agents/my/${encodeURIComponent(agentId)}?${params.toString()}`;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="space-y-3" data-section={id} aria-labelledby={`agent-${id}`}>
      <h2 id={`agent-${id}`} className="text-sm font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}

function Empty({ children }: { children: string }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function RelatedList({ items, empty }: { items: MyAgentDetail["discoveriesList"]; empty: string }) {
  if (items.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.id} className="rounded-md border px-3 py-2 text-sm">
          <p className="break-words">{item.title}</p>
          <p className="text-muted-foreground">{item.createdAtLabel}</p>
        </li>
      ))}
    </ul>
  );
}
