import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { Bot, GitCompareArrows, LayoutPanelTop, Rocket, ScanSearch, Sparkles } from "lucide-react";
import { ClientTime } from "@/components/client-time";
import { StatePill, type BoardStatus, type DataState } from "@/components/home/data-state";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

type Capability = {
  href: string;
  label: string;
  detail: string;
  stateLabel: string;
  icon: ComponentType<{ className?: string }>;
};

const CAPABILITIES: readonly Capability[] = [
  { href: "#terminal", label: "Discover", detail: "Boards below", stateLabel: "Read-only", icon: ScanSearch },
  { href: "#terminal", label: "Analyze", detail: "Open any row for its workspace", stateLabel: "Workspace", icon: LayoutPanelTop },
  { href: "/agents/dyor", label: "DEXOMO AI", detail: "DYOR · Ask DEXOMO in a workspace", stateLabel: "No sign-in", icon: Sparkles },
  { href: "#agents", label: "Scanners", detail: "Saved scan setups · run when the agents worker is enabled", stateLabel: "Sign-in", icon: Bot },
  { href: "/compare", label: "Compare", detail: "Watchlists not available yet", stateLabel: "Compare only", icon: GitCompareArrows },
  { href: "/markets", label: "Launchpad", detail: `DEXOMO Markets · testnet ${ROBINHOOD_TESTNET_CHAIN_ID}`, stateLabel: "Testnet", icon: Rocket },
];

export function TerminalHeader({ status, search }: { status: BoardStatus; search: ReactNode }) {
  return (
    <div className="rounded-lg border bg-card/50">
      <div className="flex flex-col gap-2.5 p-2.5 xl:flex-row xl:items-center xl:gap-4">
        <div className="flex shrink-0 items-center justify-between gap-3 xl:block">
          <h1 className="text-sm font-semibold leading-tight tracking-tight">
            Robinhood Chain Discovery <span className="mono text-xs font-normal text-muted-foreground">· {ROBINHOOD_CHAIN_ID}</span>
          </h1>
          <p className="text-[11px] text-muted-foreground xl:mt-0.5">Uniswap pools, research and scanners. No trading here.</p>
        </div>
        <div className="min-w-0 w-full flex-1 xl:min-w-64">{search}</div>
        <IndexStatus status={status} />
      </div>
      <nav aria-label="DEXOMO capabilities" className="flex min-w-0 max-w-full flex-wrap gap-1 border-t px-1.5 py-1.5 lg:flex-nowrap lg:overflow-x-auto lg:[scrollbar-width:thin]">
        {CAPABILITIES.map(({ href, label, detail, stateLabel, icon: Icon }) => (
          <Link
            key={label}
            href={href}
            title={detail}
            className="group flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs text-foreground/90 transition-colors hover:bg-white/[0.04] lg:flex-1"
          >
            <Icon className="size-3.5 shrink-0 text-primary/80 group-hover:text-primary" aria-hidden />
            <span className="whitespace-nowrap font-medium">{label}</span>
            <span className="hidden truncate text-[11px] text-muted-foreground 2xl:inline">{detail}</span>
            <span className="ml-auto shrink-0 rounded border border-white/10 px-1 text-[10px] text-muted-foreground">{stateLabel}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

function IndexStatus({ status }: { status: BoardStatus }) {
  return (
    <dl className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-1.5 px-0.5 text-[11px] text-muted-foreground lg:w-auto" aria-label="Index status">
      <Stat label="Index" title={status.asOf ? undefined : "Last checkpoint not reported"}>
        <StatePill state={status.freshness} />
        {status.asOf ? <span className="tabular">As of <ClientTime date={status.asOf} /></span> : null}
      </Stat>
      {status.venues.map((venue) => (
        <Stat key={venue.venueId} label={venue.label.replace("Uniswap ", "")} title={`${venue.label}: ${venue.lastBlock ? `last indexed block ${venue.lastBlock}` : "block not reported"}`}>
          <span className={cn("tabular", stateText(venue.state))}>{venue.lastBlock ? `#${formatCount(venue.lastBlock)}` : "—"}</span>
        </Stat>
      ))}
      <Stat label="V3" title="Uniswap V3 is not in the live indexer">
        <span>Not indexed</span>
      </Stat>
      <Stat label="Trading" title="Discovery never signs or submits transactions">
        <span>Off</span>
      </Stat>
    </dl>
  );
}

function Stat({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-md border border-[#282D35] bg-[#0D1015] px-1.5 py-1" title={title}>
      <dt>{label}</dt>
      <dd className="flex items-center gap-1 text-foreground/85">{children}</dd>
    </div>
  );
}

function stateText(state: DataState) {
  if (state === "live") return "text-emerald-200";
  if (state === "stale") return "text-amber-200";
  if (state === "unavailable") return "text-rose-200";
  return "text-muted-foreground";
}
