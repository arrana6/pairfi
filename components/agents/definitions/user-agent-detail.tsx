import Link from "next/link";
import type { ReactNode } from "react";
import type { MyAgentDetail } from "@/lib/agents/definitions/service";

export function UserAgentDetail({ detail, controls }: { detail: MyAgentDetail; controls?: ReactNode }) {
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
        </dl>
        <p className="text-sm text-muted-foreground">Supported signals: {detail.signalLabels.join(", ")}</p>
        {detail.marketHref ? (
          <Link href={detail.marketHref} className="text-sm text-primary">
            Open market
          </Link>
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

      <Section id="discoveries" title="Discoveries">
        <RelatedList items={detail.discoveriesList} empty="No discoveries yet." />
      </Section>
      <Section id="suggestions" title="Suggestions">
        <RelatedList items={detail.suggestionsList} empty="No suggestions yet." />
      </Section>
      <Section id="pair-proposals" title="Pair Proposals">
        <RelatedList items={detail.proposalsList} empty="No pair proposals yet." />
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
