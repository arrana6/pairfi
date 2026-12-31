import Link from "next/link";
import type { ReactNode } from "react";
import type { MyAgentCard } from "@/lib/agents/definitions/service";

export function MyAgentsSection({
  agents,
  renderControls,
  persistenceNotice = null,
}: {
  agents: readonly MyAgentCard[];
  renderControls?: (agent: MyAgentCard) => ReactNode;
  persistenceNotice?: string | null;
}) {
  return (
    <section className="space-y-3" aria-labelledby="my-agents" data-my-agents="true">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-3xl">
          <h2 id="my-agents" className="kicker">
            My Agents
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Agents you create are saved as application state. Creating one does not submit a transaction.
          </p>
          {persistenceNotice ? (
            <p className="mt-2 text-sm text-amber-200" data-agents-persistence="notice">
              {persistenceNotice}
            </p>
          ) : null}
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <Link
            href="/agents/notifications"
            className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-[#282D35] bg-[#20242B] px-3 text-sm text-[#F8FAFC] transition-colors duration-150 hover:bg-[#1B1F26] motion-reduce:transition-none sm:w-auto"
          >
            Notifications
          </Link>
          <Link
            href="/agents/create"
            className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-white px-3 text-sm text-[#07090D] transition-colors duration-150 hover:bg-[#E7E9ED] active:bg-[#D8DCE2] motion-reduce:transition-none sm:w-auto"
          >
            Create agent
          </Link>
        </div>
      </div>
      {agents.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-6 text-sm text-muted-foreground" data-my-agents-empty="true">
          No agents yet. Create one to watch Robinhood Chain with your own instructions.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {agents.map((agent) => (
            <article key={agent.id} data-my-agent={agent.id} data-agent-enabled={agent.enabled ? "true" : "false"} className="flex min-w-0 flex-col gap-3 rounded-md border bg-card p-4">
              <div className="min-w-0">
                <h3 className="truncate text-base font-semibold tracking-tight">{agent.name}</h3>
                <p className="mt-1 text-sm text-muted-foreground" data-template>
                  {agent.templateTitle}
                </p>
              </div>
              <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                <Fact label="Market" value={agent.scopeLabel ?? "Market scope not recorded"} wrap />
                <Fact label="State" value={agent.enabled ? "Enabled" : "Paused"} />
                <Fact label="Activity" value={activityText(agent)} />
                <Fact label="Schedule" value={agent.scheduleLabel} />
                <Fact label="Last run" value={agent.lastRunLabel} />
                <Fact label="Next run" value={agent.nextRunLabel} />
                <Fact label="Signal" value={agent.signalLabel ?? "Not recorded"} wrap />
                <Fact label="Match" value={agent.matchLabel ?? "Not recorded"} wrap />
                <Fact label="Discoveries" value={String(agent.discoveries)} />
                <Fact label="Suggestions" value={String(agent.suggestions)} />
                <div className="sm:col-span-2">
                  <Fact label="Latest suggestion" value={agent.latestSuggestionLabel ?? "Not recorded"} wrap />
                </div>
                <div className="sm:col-span-2">
                  <Fact label="Latest scan" value={agent.scanSummary} wrap />
                </div>
                <div className="sm:col-span-2">
                  <Fact label="Latest result" value={agent.latestResult} />
                </div>
                {agent.latestResult === "Requested" ? (
                  <div className="sm:col-span-2">
                    <Fact
                      label="Scan"
                      value="Waiting for the agents worker. This request has not scanned yet."
                      wrap
                    />
                  </div>
                ) : null}
              </dl>
              {agent.marketHref ? (
                <Link href={agent.marketHref} className="text-sm text-primary">
                  Open market
                </Link>
              ) : null}
              {renderControls ? (
                renderControls(agent)
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Link href={`/agents/my/${agent.id}`} className="text-sm text-primary">
                    Open
                  </Link>
                  <Link href={`/agents/my/${agent.id}/edit`} className="text-sm text-primary">
                    Edit
                  </Link>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function activityText(agent: MyAgentCard): string {
  if (agent.activityLabel) return agent.activityLabel;
  if (typeof agent.running === "boolean") return agent.running ? "Running" : "Idle";
  return "Not recorded";
}

function Fact({ label, value, wrap = false }: { label: string; value: string; wrap?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className={wrap ? "break-words" : "truncate"}>{value}</dd>
    </div>
  );
}
